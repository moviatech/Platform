import "server-only";
import type Stripe from "stripe";
import { opsOrigin, portalOrigin } from "@/lib/env";
import { getStripe, stripeConfigured } from "@/lib/stripe";
import { notifyStaff } from "@/features/notifications/center";
import { notifyReservation } from "@/features/notifications/emails";
import { notifyOpsEmail } from "@/features/notifications/ops";
import { notifyRefund } from "@/features/notifications/receipts";
import { formatDate, formatMoney } from "@/lib/utils/format";
import { checkoutCurrent, claimHeld, orderDues } from "./balance";
import { rentalKinds } from "./charge-line";
import type { OfflineMethod } from "./method";
import { applyPrepay, prepayPreview } from "./prepay";
import { afterOwnRefund, fromStripe, moveRefunded, outsideRefunds, ownRefunds, type ChargeReading, type RefundedNext } from "./refunded";
import { createAdminClient } from "@/lib/supabase/admin";

export class PaymentError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

type ReservationForPayment = {
  id: string;
  number: string;
  status: string;
  payment_state: string;
  rate_plan: "PAY_NOW" | "PAY_LATER";
  total_cents: number;
  security_hold_cents: number;
  quote_snapshot: { depositCents?: number } | null;
  currency: string;
  customer: { id: string; full_name: string; email: string | null; phone: string | null; preferred_language: string; stripe_customer_id: string | null; stripe_payment_method_id: string | null };
  vehicle_class: { name: string } | null;
};

async function loadReservation(reservationId: string): Promise<ReservationForPayment> {
  const { data } = await createAdminClient()
    .from("reservations")
    .select(
      "id, number, status, payment_state, rate_plan, total_cents, security_hold_cents, quote_snapshot, currency, customer:customers(id, full_name, email, phone, preferred_language, stripe_customer_id, stripe_payment_method_id), vehicle_class:vehicle_classes(name)",
    )
    .eq("id", reservationId)
    .maybeSingle();
  if (!data) throw new PaymentError("reservation_not_found");
  return data as unknown as ReservationForPayment;
}

async function ensureStripeCustomer(reservation: ReservationForPayment) {
  const { customer } = reservation;
  if (customer.stripe_customer_id) return customer.stripe_customer_id;
  const created = await getStripe().customers.create(
    {
      name: customer.full_name,
      email: customer.email ?? undefined,
      phone: customer.phone ?? undefined,
      preferred_locales: [customer.preferred_language === "zh" ? "zh" : "en"],
      metadata: { customer_id: customer.id },
    },
    { idempotencyKey: `customer:${customer.id}` },
  );
  await createAdminClient().from("customers").update({ stripe_customer_id: created.id }).eq("id", customer.id);
  return created.id;
}

const reusableIntentStatuses = ["requires_payment_method", "requires_confirmation", "requires_action"];
const closedStatuses = ["EXPIRED", "CANCELLED", "NO_SHOW"];

export const paymentReceived = (status: string) => ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(status);

export const settledStatus = (capturedCents: number, refundedCents: number) => (refundedCents <= 0 ? "SUCCEEDED" : refundedCents >= capturedCents ? "REFUNDED" : "PARTIALLY_REFUNDED");

export async function savePaymentMethod(customerId: string, paymentMethodId: string | null) {
  if (!paymentMethodId) return;
  const supabase = createAdminClient();
  let brand: string | null = null;
  let last4: string | null = null;
  let owner: string | null = null;
  try {
    const method = await getStripe().paymentMethods.retrieve(paymentMethodId);
    brand = method.card?.brand ?? null;
    last4 = method.card?.last4 ?? null;
    owner = typeof method.customer === "string" ? method.customer : (method.customer?.id ?? null);
  } catch {}
  if (owner) {
    const { data: customer } = await supabase.from("customers").select("stripe_customer_id").eq("id", customerId).maybeSingle();
    if (customer?.stripe_customer_id !== owner) return;
  }
  await supabase.from("customers").update({ stripe_payment_method_id: paymentMethodId, stripe_card_brand: brand, stripe_card_last4: last4 }).eq("id", customerId);
}

export async function cancelOpenPayments(reservationId: string) {
  const supabase = createAdminClient();
  const { data } = await supabase.from("payments").select("id, stripe_checkout_session_id, stripe_payment_intent_id").eq("reservation_id", reservationId).in("status", ["PENDING", "REQUIRES_ACTION"]);
  const rows = (data ?? []).filter((row) => row.stripe_checkout_session_id || row.stripe_payment_intent_id);
  if (!rows.length || !stripeConfigured()) return 0;
  const stripe = getStripe();
  let cancelled = 0;
  for (const row of rows) {
    if (row.stripe_checkout_session_id) {
      const session = await stripe.checkout.sessions.retrieve(row.stripe_checkout_session_id).catch(() => null);
      if (!session || session.status === "complete") continue;
      await supabase.from("payments").update({ status: "CANCELLED", checkout_url: null }).eq("id", row.id);
      if (session.status === "open") await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
    } else {
      const intent = await stripe.paymentIntents.retrieve(row.stripe_payment_intent_id).catch(() => null);
      if (!intent || (intent.status !== "canceled" && !reusableIntentStatuses.includes(intent.status))) continue;
      await supabase.from("payments").update({ status: "CANCELLED" }).eq("id", row.id);
      if (intent.status !== "canceled") await stripe.paymentIntents.cancel(intent.id).catch(() => undefined);
    }
    cancelled += 1;
  }
  if (cancelled) await supabase.rpc("sync_reservation_payment_state", { p_reservation_id: reservationId });
  return cancelled;
}

export async function closePaymentsOnClosedOrders(limit = 20) {
  if (!stripeConfigured()) return 0;
  const { data } = await createAdminClient()
    .from("payments")
    .select("reservation_id, reservation:reservations!inner(status)")
    .in("status", ["PENDING", "REQUIRES_ACTION"])
    .or("stripe_checkout_session_id.not.is.null,stripe_payment_intent_id.not.is.null")
    .in("reservation.status", closedStatuses)
    .gte("created_at", new Date(Date.now() - 7 * 86400000).toISOString())
    .order("created_at", { ascending: false })
    .limit(limit);
  let closed = 0;
  for (const id of new Set((data ?? []).map((row) => row.reservation_id as string))) closed += await cancelOpenPayments(id).catch(() => 0);
  return closed;
}

export async function relabelStripeCustomer(stripeCustomerId: string, customer: { id: string; fullName: string; email: string | null; phone: string | null }) {
  if (!stripeConfigured()) return;
  await getStripe()
    .customers.update(stripeCustomerId, { name: customer.fullName, email: customer.email ?? "", phone: customer.phone ?? "", metadata: { customer_id: customer.id } })
    .catch(() => undefined);
}

export async function createSetupIntentFor(customerId: string, extra: Record<string, string> = {}) {
  const supabase = createAdminClient();
  const { data: customer } = await supabase.from("customers").select("id, full_name, email, phone, preferred_language, stripe_customer_id, stripe_payment_method_id").eq("id", customerId).maybeSingle();
  if (!customer) throw new PaymentError("customer_not_found");
  const stripeCustomerId = await ensureStripeCustomer({ customer } as ReservationForPayment);
  try {
    const intent = await getStripe().setupIntents.create({ customer: stripeCustomerId, usage: "off_session", payment_method_types: ["card"], metadata: { ...extra, customer_id: customer.id, purpose: "card_setup" } });
    if (!intent.client_secret) throw new PaymentError("setup_unavailable");
    return { id: intent.id, clientSecret: intent.client_secret };
  } catch (cause) {
    if (cause instanceof PaymentError) throw cause;
    throw new PaymentError(stripeFailure(cause).code);
  }
}

export async function finalizeCardSetup(setupIntentId: string, customerId: string) {
  const intent = await getStripe().setupIntents.retrieve(setupIntentId);
  if (intent.metadata?.customer_id !== customerId || intent.status !== "succeeded") throw new PaymentError("setup_incomplete");
  const paymentMethodId = typeof intent.payment_method === "string" ? intent.payment_method : (intent.payment_method?.id ?? null);
  await savePaymentMethod(customerId, paymentMethodId);
  return paymentMethodId;
}


export async function paidRentalCents(reservationId: string, kinds: string[] = ["RENTAL", "ADDITIONAL"]) {
  const { data } = await createAdminClient().from("payments").select("kind, status, amount_captured_cents, amount_refunded_cents").eq("reservation_id", reservationId);
  return (data ?? [])
    .filter((row) => kinds.includes(row.kind) && ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(row.status))
    .reduce((sum, row) => sum + row.amount_captured_cents - row.amount_refunded_cents, 0);
}

export async function loadOrderDues(reservationId: string) {
  const supabase = createAdminClient();
  const [{ data: reservation }, { data: lines }, { data: payments }, { data: claims }] = await Promise.all([
    supabase.from("reservations").select("total_cents").eq("id", reservationId).maybeSingle(),
    supabase.from("reservation_line_items").select("type, code, amount_cents").eq("reservation_id", reservationId),
    supabase.from("payments").select("id, kind, amount_captured_cents, amount_refunded_cents").eq("reservation_id", reservationId),
    supabase.from("damage_claims").select("payment_id, amount_cents").eq("reservation_id", reservationId).not("payment_id", "is", null),
  ]);
  if (!reservation) return null;
  return orderDues({ totalCents: reservation.total_cents, lines: lines ?? [], payments: payments ?? [], claimPaymentIds: (claims ?? []).map((claim) => claim.payment_id as string), claimHeldCents: claimHeld(payments ?? [], claims ?? []) });
}

export async function createRentalPaymentIntent(reservationId: string, options: { prepay?: boolean } = {}) {
  const reservation = await loadReservation(reservationId);
  if (!["REQUESTED", "PENDING_PAYMENT", "CONFIRMED"].includes(reservation.status)) throw new PaymentError("reservation_closed");
  const paid = await paidRentalCents(reservation.id, rentalKinds);
  let amountCents = reservation.total_cents - paid;
  let discountCents = 0;
  if (options.prepay) {
    if (reservation.rate_plan !== "PAY_LATER" || paid > 0) throw new PaymentError("invalid_amount");
    const preview = await prepayPreview(reservation.id);
    if (!preview) throw new PaymentError("invalid_amount");
    amountCents = preview.totalCents;
    discountCents = preview.discountCents;
  } else if (reservation.rate_plan !== "PAY_LATER" && amountCents <= 0) {
    throw new PaymentError("already_paid");
  } else if (reservation.rate_plan === "PAY_LATER") {
    throw new PaymentError("invalid_amount");
  }
  if (amountCents <= 0) throw new PaymentError("invalid_amount");
  const supabase = createAdminClient();
  const stripe = getStripe();
  const { data: open } = await supabase
    .from("payments")
    .select("id, stripe_payment_intent_id, amount_cents")
    .eq("reservation_id", reservation.id)
    .eq("kind", "RENTAL")
    .eq("status", "PENDING")
    .is("stripe_checkout_session_id", null)
    .not("stripe_payment_intent_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (open?.stripe_payment_intent_id) {
    let existing: Stripe.PaymentIntent | null = null;
    try {
      existing = await stripe.paymentIntents.retrieve(open.stripe_payment_intent_id);
    } catch {}
    if (existing && ["succeeded", "processing", "requires_capture"].includes(existing.status)) throw new PaymentError("processing");
    if (existing && open.amount_cents === amountCents && reusableIntentStatuses.includes(existing.status) && existing.client_secret && Boolean(existing.metadata?.prepay) === Boolean(options.prepay)) {
      return { paymentId: open.id as string, clientSecret: existing.client_secret, amountCents, discountCents, balance: paid > 0 };
    }
    await supabase.from("payments").update({ status: "CANCELLED" }).eq("id", open.id);
    if (existing && reusableIntentStatuses.includes(existing.status)) await stripe.paymentIntents.cancel(existing.id).catch(() => undefined);
  }
  const stripeCustomer = await ensureStripeCustomer(reservation);
  const { data: payment, error } = await supabase
    .from("payments")
    .insert({ reservation_id: reservation.id, customer_id: reservation.customer.id, kind: "RENTAL", amount_cents: amountCents, currency: reservation.currency, description: options.prepay ? "Rental payment (prepaid)" : paid > 0 ? "Balance payment" : "Rental payment", created_by: null })
    .select("id")
    .single();
  if (error || !payment) throw new PaymentError("payment_insert_failed");
  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount: amountCents,
        currency: reservation.currency,
        customer: stripeCustomer,
        setup_future_usage: "off_session",
        payment_method_types: ["card"],
        description: `Movia rental ${reservation.number}`,
        metadata: { reservation_id: reservation.id, reservation_number: reservation.number, payment_id: payment.id, kind: "RENTAL", ...(options.prepay ? { prepay: "1" } : {}) },
      },
      { idempotencyKey: `intent:${payment.id}` },
    );
    await supabase.from("payments").update({ stripe_payment_intent_id: intent.id }).eq("id", payment.id);
    if (!intent.client_secret) throw new PaymentError("checkout_unavailable");
    return { paymentId: payment.id as string, clientSecret: intent.client_secret, amountCents, discountCents, balance: paid > 0 };
  } catch (cause) {
    const failure = stripeFailure(cause);
    await supabase.from("payments").update({ status: "FAILED", failure_code: failure.code, failure_message: failure.message }).eq("id", payment.id);
    if (cause instanceof PaymentError) throw cause;
    throw new PaymentError(failure.code);
  }
}

export async function settleRentalIntent(paymentIntentId: string, expectedReservationId?: string) {
  const supabase = createAdminClient();
  const intent = await getStripe().paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge"] });
  const paymentId = intent.metadata?.payment_id;
  const query = supabase.from("payments").select("id, reservation_id, customer_id, kind, status");
  const { data: payment } = paymentId ? await query.eq("id", paymentId).maybeSingle() : await query.eq("stripe_payment_intent_id", intent.id).maybeSingle();
  if (!payment || (expectedReservationId && payment.reservation_id !== expectedReservationId)) throw new PaymentError("payment_not_found");
  await applyIntent(payment.id, intent);
  if (intent.status !== "succeeded" || payment.kind !== "RENTAL") return { paymentId: payment.id as string, status: intent.status, confirmed: false };
  const charge = typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null;
  const closed = await refundClosedOrderPayment(payment.id, { fresh: !paymentReceived(payment.status), paidAt: (charge?.created ?? intent.created) * 1000 });
  if (closed !== "open") return { paymentId: payment.id as string, status: "expired", confirmed: false };
  if (intent.metadata?.prepay === "1") await applyPrepay(payment.reservation_id);
  await savePaymentMethod(payment.customer_id, typeof intent.payment_method === "string" ? intent.payment_method : (intent.payment_method?.id ?? null));
  await notifyStaff({ kind: "payment.received", reservationId: payment.reservation_id, href: `/reservations/${payment.reservation_id}`, dedupeKey: `payment:${payment.id}`, params: { number: intent.metadata?.reservation_number ?? "", amount: formatMoney(intent.amount_received ?? intent.amount) } });
  const confirmed = await confirmReservationAfterPayment(payment.reservation_id, "payment");
  return { paymentId: payment.id as string, status: intent.status, confirmed };
}

async function queueForReview(reservationId: string) {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("reservations")
    .select("status, number, pickup_method, delivery_address, pickup_at, return_at, total_cents, customer:customers(full_name), vehicle_class:vehicle_classes(name)")
    .eq("id", reservationId)
    .maybeSingle();
  const row = data as unknown as { status: string; number: string; pickup_method: string; delivery_address: string | null; pickup_at: string; return_at: string; total_cents: number; customer: { full_name: string } | null; vehicle_class: { name: string } | null } | null;
  if (!row || !["REQUESTED", "PENDING_PAYMENT"].includes(row.status)) return false;
  await supabase.from("reservations").update({ expires_at: null }).eq("id", reservationId).in("status", ["REQUESTED", "PENDING_PAYMENT"]);
  const params = { number: row.number, name: row.customer?.full_name ?? "", vehicle: row.vehicle_class?.name ?? "", from: formatDate(row.pickup_at), to: formatDate(row.return_at), total: formatMoney(row.total_cents) };
  if (await notifyStaff({ kind: "reservation.requested", reservationId, href: `/reservations/${reservationId}`, dedupeKey: `new:${reservationId}`, params })) {
    await notifyStaff({ kind: "card.saved", reservationId, href: `/reservations/${reservationId}`, dedupeKey: `card:${reservationId}`, params: { number: row.number } });
    const delivery = row.pickup_method === "DELIVERY" || Boolean(row.delivery_address);
    await notifyOpsEmail(`${delivery ? "新订车请求（已绑卡，待报价）" : "新订车请求（已绑卡，待确认）"}/ New booking request, card on file · ${row.number}`, [`${row.number} · ${params.vehicle} · ${params.from} → ${params.to}`, `${params.name} · ${params.total}`, row.delivery_address ?? "", `${opsOrigin}/reservations/${reservationId}`]);
    await notifyReservation("requested", reservationId, { dedupeKey: `requested:${reservationId}` }).catch(() => undefined);
  }
  return true;
}

export async function confirmReservationAfterPayment(reservationId: string, via: "payment" | "card"): Promise<boolean | "review"> {
  if (via === "card") return (await queueForReview(reservationId)) ? "review" : false;
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("reservations")
    .select("status, number, booking_source, pickup_at, return_at, total_cents, customer:customers(full_name), vehicle_class:vehicle_classes(name)")
    .eq("id", reservationId)
    .maybeSingle();
  const reservation = data as unknown as { status: string; number: string; booking_source: string | null; pickup_at: string; return_at: string; total_cents: number; customer: { full_name: string } | null; vehicle_class: { name: string } | null } | null;
  if (!reservation || !["REQUESTED", "PENDING_PAYMENT"].includes(reservation.status)) return false;
  const { error: transition } = await supabase.rpc("set_reservation_status", { p_reservation_id: reservationId, p_status: "CONFIRMED", p_reason: null });
  if (transition) return false;
  await supabase.from("audit_events").insert({ actor_type: "SYSTEM", action: "reservation.status_changed", entity_type: "reservation", entity_id: reservationId, metadata: { from: reservation.status, to: "CONFIRMED", by: "Stripe", via, number: reservation.number } });
  if (reservation.status === "PENDING_PAYMENT") {
    const params = { number: reservation.number, name: reservation.customer?.full_name ?? "", vehicle: reservation.vehicle_class?.name ?? "", from: formatDate(reservation.pickup_at), to: formatDate(reservation.return_at), total: formatMoney(reservation.total_cents) };
    await notifyStaff({ kind: "reservation.requested", reservationId, href: `/reservations/${reservationId}`, dedupeKey: `new:${reservationId}`, params });
    await notifyOpsEmail(`新订单（已付款）/ New paid booking · ${reservation.number}`, [`${reservation.number} · ${params.vehicle} · ${params.from} → ${params.to}`, `${params.name} · ${params.total}`, `${opsOrigin}/reservations/${reservationId}`]);
  }
  await notifyReservation("confirmed", reservationId, { dedupeKey: `confirmed:${reservationId}` }).catch(() => undefined);
  return true;
}

function stripeFailure(cause: unknown) {
  const error = cause as Stripe.errors.StripeError;
  return { code: error?.code ?? error?.type ?? "stripe_error", message: (error?.message ?? "Stripe request failed").slice(0, 500) };
}

export async function createCheckout(reservationId: string, options: { createdBy?: string | null; holdMinutes?: number; minLeftMinutes?: number } = {}) {
  const reservation = await loadReservation(reservationId);
  if (!["REQUESTED", "PENDING_PAYMENT", "CONFIRMED", "ACTIVE", "COMPLETED"].includes(reservation.status)) throw new PaymentError("reservation_closed");

  const supabase = createAdminClient();
  const dueCents = reservation.rate_plan === "PAY_NOW" ? Math.max(0, reservation.total_cents - (await paidRentalCents(reservation.id, rentalKinds))) : 0;
  const payNow = dueCents > 0;
  const { data: open } = await supabase
    .from("payments")
    .select("id, checkout_url, checkout_expires_at, amount_cents, stripe_checkout_session_id")
    .eq("reservation_id", reservation.id)
    .eq("kind", "RENTAL")
    .eq("status", "PENDING")
    .not("checkout_url", "is", null)
    .gt("checkout_expires_at", new Date(Date.now() + 10 * 60000).toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (open?.checkout_url && open.checkout_expires_at) {
    const lasting = new Date(open.checkout_expires_at).getTime() > Date.now() + (options.minLeftMinutes ?? 0) * 60000;
    if (lasting && open.amount_cents === dueCents) return { paymentId: open.id as string, url: open.checkout_url as string, expiresAt: new Date(open.checkout_expires_at), amountCents: open.amount_cents as number };
    await supabase.from("payments").update({ status: "CANCELLED", checkout_url: null }).eq("id", open.id);
    if (open.stripe_checkout_session_id) await getStripe().checkout.sessions.expire(open.stripe_checkout_session_id).catch(() => undefined);
  }
  const stripeCustomer = await ensureStripeCustomer(reservation);
  const expiresAt = new Date(Date.now() + Math.max(31, options.holdMinutes ?? 60) * 60000);

  const { data: payment, error } = await supabase
    .from("payments")
    .insert({
      reservation_id: reservation.id,
      customer_id: reservation.customer.id,
      kind: "RENTAL",
      amount_cents: dueCents,
      currency: reservation.currency,
      description: payNow ? "Rental payment" : "Card on file",
      checkout_expires_at: expiresAt.toISOString(),
      created_by: options.createdBy ?? null,
    })
    .select("id")
    .single();
  if (error || !payment) throw new PaymentError("payment_insert_failed");

  const accountBase = portalOrigin;
  const metadata = { reservation_id: reservation.id, reservation_number: reservation.number, payment_id: payment.id, ...(!payNow && reservation.customer.stripe_payment_method_id ? { replace: "1" } : {}) };

  try {
    const session = await getStripe().checkout.sessions.create(
      {
        mode: payNow ? "payment" : "setup",
        customer: stripeCustomer,
        client_reference_id: reservation.number,
        locale: reservation.customer.preferred_language === "zh" ? "zh" : "en",
        expires_at: Math.floor(expiresAt.getTime() / 1000),
        success_url: `${accountBase}/checkout/success?r=${reservation.number}${payNow ? "" : "&m=card"}`,
        cancel_url: `${accountBase}/checkout/cancelled?r=${reservation.number}`,
        metadata,
        ...(payNow
          ? {
              line_items: [
                {
                  quantity: 1,
                  price_data: {
                    currency: reservation.currency,
                    unit_amount: dueCents,
                    product_data: { name: `Movia ${reservation.vehicle_class?.name ?? "rental"} · ${reservation.number}` },
                  },
                },
              ],
              payment_intent_data: { setup_future_usage: "off_session", metadata, description: `Movia rental ${reservation.number}` },
            }
          : { currency: reservation.currency, setup_intent_data: { metadata } }),
      },
      { idempotencyKey: `checkout:${payment.id}` },
    );

    await supabase.from("payments").update({ stripe_checkout_session_id: session.id, checkout_url: session.url }).eq("id", payment.id);
    return { paymentId: payment.id as string, url: session.url as string, expiresAt, amountCents: dueCents };
  } catch (cause) {
    const failure = stripeFailure(cause);
    await supabase.from("payments").update({ status: "FAILED", failure_code: failure.code, failure_message: failure.message }).eq("id", payment.id);
    throw new PaymentError(failure.code);
  }
}

async function offSessionIntent(
  reservation: ReservationForPayment,
  input: { kind: "RENTAL" | "SECURITY_HOLD" | "ADDITIONAL" | "CANCELLATION_FEE"; amountCents: number; description: string; manualCapture: boolean; createdBy?: string | null },
) {
  if (input.amountCents <= 0) throw new PaymentError("invalid_amount");
  const { customer } = reservation;
  if (!customer.stripe_customer_id || !customer.stripe_payment_method_id) throw new PaymentError("no_saved_card");

  const supabase = createAdminClient();
  const { data: payment, error } = await supabase
    .from("payments")
    .insert({
      reservation_id: reservation.id,
      customer_id: customer.id,
      kind: input.kind,
      amount_cents: input.amountCents,
      currency: reservation.currency,
      description: input.description,
      stripe_payment_method_id: customer.stripe_payment_method_id,
      created_by: input.createdBy ?? null,
    })
    .select("id")
    .single();
  if (error || !payment) throw new PaymentError("payment_insert_failed");

  try {
    const intent = await getStripe().paymentIntents.create(
      {
        amount: input.amountCents,
        currency: reservation.currency,
        customer: customer.stripe_customer_id,
        payment_method: customer.stripe_payment_method_id,
        off_session: true,
        confirm: true,
        capture_method: input.manualCapture ? "manual" : "automatic",
        ...(input.manualCapture ? { expand: ["latest_charge"], ...(process.env.STRIPE_EXTENDED_AUTH === "1" ? { payment_method_options: { card: { request_extended_authorization: "if_available" as const } } } : {}) } : {}),
        description: `${input.description} · ${reservation.number}`,
        metadata: { reservation_id: reservation.id, reservation_number: reservation.number, payment_id: payment.id, kind: input.kind },
      },
      { idempotencyKey: `intent:${payment.id}` },
    );
    await applyIntent(payment.id, intent);
    return { paymentId: payment.id as string, status: intent.status };
  } catch (cause) {
    const failure = stripeFailure(cause);
    const intentId = (cause as Stripe.errors.StripeError)?.payment_intent?.id ?? null;
    await supabase
      .from("payments")
      .update({ status: "FAILED", failure_code: failure.code, failure_message: failure.message, stripe_payment_intent_id: intentId })
      .eq("id", payment.id);
    await supabase.rpc("sync_reservation_payment_state", { p_reservation_id: reservation.id });
    throw new PaymentError(failure.code);
  }
}

async function checkoutLive(paymentId: string) {
  const { data } = await createAdminClient().from("payments").select("checkout_url, checkout_expires_at").eq("id", paymentId).maybeSingle();
  return Boolean(data?.checkout_url && data.checkout_expires_at && Date.parse(data.checkout_expires_at) > Date.now());
}

export async function closeStaleCheckouts(reservationId: string) {
  const supabase = createAdminClient();
  const { data: reservation } = await supabase.from("reservations").select("rate_plan, total_cents").eq("id", reservationId).maybeSingle();
  if (!reservation) return 0;
  const payNow = reservation.rate_plan === "PAY_NOW";
  const dueCents = payNow ? reservation.total_cents - (await paidRentalCents(reservationId, rentalKinds)) : 0;
  const { data } = await supabase.from("payments").select("id, amount_cents, stripe_checkout_session_id").eq("reservation_id", reservationId).eq("kind", "RENTAL").eq("status", "PENDING").not("checkout_url", "is", null);
  const stale = (data ?? []).filter((row) => !checkoutCurrent(row.amount_cents, payNow, dueCents));
  for (const row of stale) {
    await supabase.from("payments").update({ status: "CANCELLED", checkout_url: null }).eq("id", row.id);
    if (row.stripe_checkout_session_id && stripeConfigured()) await getStripe().checkout.sessions.expire(row.stripe_checkout_session_id).catch(() => undefined);
  }
  return stale.length;
}

export async function applyIntent(paymentId: string, intent: Stripe.PaymentIntent) {
  const supabase = createAdminClient();
  const { data: before } = await supabase.from("payments").select("amount_refunded_cents, authorization_expires_at").eq("id", paymentId).maybeSingle();
  const refunded = before?.amount_refunded_cents ?? 0;
  if (refunded > 0 && intent.status !== "succeeded") return;
  const retryable = intent.status === "requires_payment_method" && (await checkoutLive(paymentId));
  const status =
    intent.status === "succeeded"
      ? settledStatus(intent.amount_received ?? 0, refunded)
      : intent.status === "requires_capture"
        ? "AUTHORIZED"
        : intent.status === "canceled"
          ? "CANCELLED"
          : intent.status === "requires_action"
            ? "REQUIRES_ACTION"
            : intent.status === "requires_payment_method" && !retryable
              ? "FAILED"
              : "PENDING";

  const charge = typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null;
  const captureBefore = charge?.payment_method_details?.card?.capture_before;
  const known = status === "AUTHORIZED" && !captureBefore ? before?.authorization_expires_at : null;

  const { data: payment } = await supabase
    .from("payments")
    .update({
      status,
      stripe_payment_intent_id: intent.id,
      stripe_payment_method_id: typeof intent.payment_method === "string" ? intent.payment_method : (intent.payment_method?.id ?? null),
      amount_captured_cents: intent.amount_received ?? 0,
      authorization_expires_at: status === "AUTHORIZED" ? (captureBefore ? new Date(captureBefore * 1000).toISOString() : (known ?? new Date(Date.now() + 6 * 86400000).toISOString())) : null,
      failure_code: intent.last_payment_error?.code ?? null,
      failure_message: intent.last_payment_error?.message?.slice(0, 500) ?? null,
    })
    .eq("id", paymentId)
    .eq("amount_refunded_cents", refunded)
    .select("reservation_id")
    .maybeSingle();
  if (payment) await supabase.rpc("sync_reservation_payment_state", { p_reservation_id: payment.reservation_id });
}

export async function chargeSavedCard(reservationId: string, input: { amountCents: number; description: string; kind: "RENTAL" | "ADDITIONAL" | "CANCELLATION_FEE"; createdBy?: string | null }) {
  const reservation = await loadReservation(reservationId);
  if (input.kind === "RENTAL" && ["CANCELLED", "NO_SHOW", "EXPIRED"].includes(reservation.status)) throw new PaymentError("reservation_closed");
  return offSessionIntent(reservation, { ...input, manualCapture: false });
}

export async function placeSecurityHold(reservationId: string, createdBy?: string | null, options: { replacing?: string } = {}) {
  const reservation = await loadReservation(reservationId);
  const supabase = createAdminClient();
  let active = supabase.from("payments").select("id").eq("reservation_id", reservationId).eq("kind", "SECURITY_HOLD").eq("status", "AUTHORIZED");
  if (options.replacing) active = active.neq("id", options.replacing);
  const { data: existing } = await active.limit(1);
  if (existing?.length) throw new PaymentError("hold_already_active");
  const { data: running } = await supabase.from("payments").select("id").eq("reservation_id", reservationId).eq("kind", "SECURITY_HOLD").in("status", ["PENDING", "REQUIRES_ACTION"]).gte("created_at", new Date(Date.now() - 120000).toISOString()).limit(1);
  if (running?.length) throw new PaymentError("processing");
  const amountCents = reservation.security_hold_cents + (reservation.quote_snapshot?.depositCents ?? 0);
  return offSessionIntent(reservation, { kind: "SECURITY_HOLD", amountCents, description: "Security hold", manualCapture: true, createdBy });
}

async function loadPayment(paymentId: string) {
  const { data } = await createAdminClient()
    .from("payments")
    .select("id, reservation_id, kind, status, amount_cents, amount_captured_cents, amount_refunded_cents, stripe_payment_intent_id")
    .eq("id", paymentId)
    .maybeSingle();
  if (!data) throw new PaymentError("payment_not_found");
  return data;
}

export async function releaseHold(paymentId: string) {
  const payment = await loadPayment(paymentId);
  if (payment.kind !== "SECURITY_HOLD" || payment.status !== "AUTHORIZED" || !payment.stripe_payment_intent_id) throw new PaymentError("hold_not_active");
  try {
    const intent = await getStripe().paymentIntents.cancel(payment.stripe_payment_intent_id, { cancellation_reason: "requested_by_customer" }, { idempotencyKey: `release:${payment.id}` });
    await applyIntent(payment.id, intent);
  } catch (cause) {
    throw new PaymentError(stripeFailure(cause).code);
  }
}

export async function captureHold(paymentId: string, amountCents: number) {
  const payment = await loadPayment(paymentId);
  if (payment.kind !== "SECURITY_HOLD" || payment.status !== "AUTHORIZED" || !payment.stripe_payment_intent_id) throw new PaymentError("hold_not_active");
  if (amountCents <= 0 || amountCents > payment.amount_cents) throw new PaymentError("invalid_amount");
  try {
    const intent = await getStripe().paymentIntents.capture(payment.stripe_payment_intent_id, { amount_to_capture: amountCents }, { idempotencyKey: `capture:${payment.id}` });
    await applyIntent(payment.id, intent);
  } catch (cause) {
    throw new PaymentError(stripeFailure(cause).code);
  }
}

async function setRefunded(paymentId: string, next: RefundedNext) {
  const supabase = createAdminClient();
  const seen: { payment: { reservation_id: string } | null; failed: boolean } = { payment: null, failed: false };
  const move = await moveRefunded(
    {
      read: async () => {
        const { data, error } = await supabase.from("payments").select("reservation_id, amount_refunded_cents").eq("id", paymentId).maybeSingle();
        if (error) console.error("[payments:refunded]", paymentId, error.message);
        seen.failed = Boolean(error);
        seen.payment = data;
        return data ? data.amount_refunded_cents : null;
      },
      swap: async (from, to) => {
        const { data, error } = await supabase.rpc("payment_set_refunded", { p_payment_id: paymentId, p_from: from, p_to: to });
        if (error) console.error("[payments:refunded]", paymentId, from, to, error.message);
        return data === true;
      },
    },
    next,
  );
  return { payment: seen.payment, failed: seen.failed, move };
}

export async function readChargeRefunds(chargeId: string): Promise<ChargeReading> {
  const stripe = getStripe();
  const charge = await stripe.charges.retrieve(chargeId, { expand: ["refunds"] });
  const refunds = charge.refunds?.has_more ? await stripe.refunds.list({ charge: chargeId, limit: 100 }).autoPagingToArray({ limit: 1000 }) : (charge.refunds?.data ?? []);
  return { amount_refunded: charge.amount_refunded, captured: charge.captured, refunds };
}

export async function applyChargeRefunds(paymentId: string, readCharge: () => Promise<ChargeReading>) {
  const seen: { charge: ChargeReading | null } = { charge: null };
  const { payment, failed, move } = await setRefunded(paymentId, async () => {
    seen.charge = await readCharge();
    return fromStripe(seen.charge);
  });
  if (failed) throw new Error("refunded_read_failed");
  if (!payment) return;
  if (move.state === "contended") throw new Error("refunded_contended");
  const supabase = createAdminClient();
  await supabase.rpc("sync_reservation_payment_state", { p_reservation_id: payment.reservation_id });
  if (!seen.charge) return;
  for (const refund of outsideRefunds(seen.charge, Math.floor(Date.now() / 1000))) await notifyRefund(paymentId, refund.amount, refund.id).catch(() => undefined);
  const abandoned = new Date(Date.now() - 10 * 60000).toISOString();
  for (const { rowId, refund } of ownRefunds(seen.charge)) {
    const { data: adopted } = await supabase
      .from("refunds")
      .update({ stripe_refund_id: refund.id, status: (refund.status ?? "pending").toUpperCase() })
      .eq("id", rowId)
      .eq("payment_id", paymentId)
      .is("stripe_refund_id", null)
      .or(`status.eq.FAILED,and(status.eq.PENDING,created_at.lt."${abandoned}")`)
      .select("id");
    if (adopted?.length) await notifyRefund(paymentId, refund.amount, rowId).catch(() => undefined);
  }
}

export async function refundPayment(paymentId: string, amountCents: number, reason: string | null, createdBy?: string | null, options: { notify?: boolean } = {}) {
  const payment = await loadPayment(paymentId);
  const supabase = createAdminClient();
  const { data: inFlight } = await supabase.from("refunds").select("amount_cents").eq("payment_id", payment.id).eq("status", "PENDING");
  const pendingCents = (inFlight ?? []).reduce((sum, row) => sum + row.amount_cents, 0);
  const refundable = payment.amount_captured_cents - payment.amount_refunded_cents - pendingCents;
  if (!payment.stripe_payment_intent_id || !["SUCCEEDED", "PARTIALLY_REFUNDED"].includes(payment.status)) throw new PaymentError("not_refundable");
  if (amountCents <= 0 || amountCents > refundable) throw new PaymentError("invalid_amount");

  const { data: refund, error } = await supabase
    .from("refunds")
    .insert({ payment_id: payment.id, amount_cents: amountCents, reason, created_by: createdBy ?? null })
    .select("id")
    .single();
  if (error || !refund) throw new PaymentError("refund_insert_failed");

  try {
    const created = await getStripe().refunds.create(
      { payment_intent: payment.stripe_payment_intent_id, amount: amountCents, metadata: { payment_id: payment.id, refund_id: refund.id }, expand: ["charge"] },
      { idempotencyKey: `refund:${refund.id}` },
    );
    const total = created.charge && typeof created.charge === "object" ? created.charge.amount_refunded : null;
    if (created.status === "succeeded") await setRefunded(payment.id, afterOwnRefund(payment.amount_refunded_cents, amountCents, total));
    await supabase.from("refunds").update({ stripe_refund_id: created.id, status: (created.status ?? "pending").toUpperCase() }).eq("id", refund.id);
    if (created.status === "succeeded") await supabase.rpc("sync_reservation_payment_state", { p_reservation_id: payment.reservation_id });
    const notice = options.notify !== false && !["failed", "canceled"].includes(created.status ?? "") ? await notifyRefund(payment.id, amountCents, refund.id).catch(() => null) : null;
    return { refundId: refund.id as string, status: created.status ?? "pending", notified: Boolean(notice?.sent) };
  } catch (cause) {
    await supabase.from("refunds").update({ status: "FAILED" }).eq("id", refund.id);
    throw new PaymentError(stripeFailure(cause).code);
  }
}

export async function refundClosedOrderPayment(paymentId: string, input: { fresh: boolean; paidAt: number }): Promise<"open" | "kept" | "refunded" | "failed"> {
  const supabase = createAdminClient();
  const { data } = await supabase.from("payments").select("kind, reservation_id, reservation:reservations(number, status, cancelled_at)").eq("id", paymentId).maybeSingle();
  const row = data as unknown as { kind: string; reservation_id: string; reservation: { number: string; status: string; cancelled_at: string | null } | null } | null;
  if (!row?.reservation || row.kind !== "RENTAL" || !closedStatuses.includes(row.reservation.status)) return "open";
  if (row.reservation.status !== "EXPIRED") {
    const { data: settled } = await supabase
      .from("audit_events")
      .select("metadata")
      .eq("entity_type", "reservation")
      .eq("entity_id", row.reservation_id)
      .in("action", ["reservation.cancellation_settled", "reservation.no_show_settled"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const seen = (settled?.metadata as { paymentIds?: unknown } | null)?.paymentIds;
    const closedAt = row.reservation.cancelled_at ? Date.parse(row.reservation.cancelled_at) : 0;
    if (Array.isArray(seen) ? seen.includes(paymentId) : !input.fresh && closedAt > input.paidAt) return "kept";
  }

  const left = async () => {
    const [{ data: payment }, { data: pending }] = await Promise.all([
      supabase.from("payments").select("amount_captured_cents, amount_refunded_cents").eq("id", paymentId).maybeSingle(),
      supabase.from("refunds").select("amount_cents").eq("payment_id", paymentId).eq("status", "PENDING"),
    ]);
    return (payment?.amount_captured_cents ?? 0) - (payment?.amount_refunded_cents ?? 0) - (pending ?? []).reduce((sum, item) => sum + item.amount_cents, 0);
  };
  const amountCents = await left();
  if (amountCents <= 0) return "refunded";
  let error: string | null = null;
  let notified = false;
  try {
    notified = (await refundPayment(paymentId, amountCents, "reservation_closed", null)).notified;
  } catch (cause) {
    if ((await left()) <= 0) return "refunded";
    error = cause instanceof PaymentError ? cause.code : "failed";
  }

  const { number, status } = row.reservation;
  const amount = formatMoney(amountCents);
  await supabase.from("audit_events").insert({
    actor_type: "SYSTEM",
    action: error ? "payment.refund_failed" : "payment.refund_created",
    entity_type: "reservation",
    entity_id: row.reservation_id,
    metadata: { paymentId, amountCents, reason: "reservation_closed", orderStatus: status, error, number, by: "Stripe" },
  });
  await notifyStaff({ kind: error ? "payment.closed_failed" : "payment.closed_refunded", reservationId: row.reservation_id, href: `/reservations/${row.reservation_id}`, dedupeKey: `${error ? "closed-failed" : "closed"}:${paymentId}`, params: { number, amount } });
  await notifyOpsEmail(error ? `已关闭订单收到付款，自动退款失败 / Paid after closing, refund failed · ${number} · ${amount}` : `已关闭订单收到付款，已自动退款 / Paid after closing, refunded · ${number} · ${amount}`, [
    `${number} · ${status} · ${amount}`,
    error ? `退款失败（${error}），请到订单页手动退款并联系客户。 / The refund failed. Refund it from the order page and contact the customer.` : notified ? "钱已原路退回，已邮件通知客户。 / The money is on its way back and the customer has been emailed." : "钱已原路退回，请告知客户。 / The money is on its way back. Let the customer know.",
    `${opsOrigin}/reservations/${row.reservation_id}`,
  ]);
  return error ? "failed" : "refunded";
}

const offlineRefundErrors = ["payment_not_found", "not_refundable", "invalid_amount"];

export async function refundOfflinePayment(paymentId: string, amountCents: number, method: OfflineMethod, reason: string | null, createdBy?: string | null) {
  const payment = await loadPayment(paymentId);
  const { data, error } = await createAdminClient().rpc("refund_offline_payment", { p_payment_id: payment.id, p_amount_cents: amountCents, p_method: method, p_reason: reason ?? "", p_created_by: createdBy ?? null });
  if (error || !data) throw new PaymentError(offlineRefundErrors.find((code) => error?.message.includes(code)) ?? "refund_insert_failed");
  await notifyRefund(payment.id, amountCents, `${payment.id}:${payment.amount_refunded_cents + amountCents}`, method).catch(() => undefined);
  return { refundId: data as string, status: "succeeded" };
}

export async function createDraftIntent(amountCents: number, existingId?: string | null) {
  const stripe = getStripe();
  if (existingId) {
    try {
      const existing = await stripe.paymentIntents.retrieve(existingId);
      if (existing.metadata?.draft === "1" && existing.status === "requires_payment_method" && existing.client_secret) {
        const updated = existing.amount === amountCents ? existing : await stripe.paymentIntents.update(existingId, { amount: amountCents });
        if (updated.client_secret) return { id: updated.id, clientSecret: updated.client_secret, amountCents };
      }
    } catch {}
  }
  const intent = await stripe.paymentIntents.create({ amount: amountCents, currency: "usd", payment_method_types: ["card"], setup_future_usage: "off_session", metadata: { draft: "1" } });
  if (!intent.client_secret) throw new PaymentError("checkout_unavailable");
  return { id: intent.id, clientSecret: intent.client_secret, amountCents };
}

export async function attachDraftIntent(reservationId: string, paymentIntentId: string) {
  const reservation = await loadReservation(reservationId);
  const stripe = getStripe();
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
  if (intent.metadata?.draft !== "1" || intent.status !== "requires_payment_method") throw new PaymentError("invalid_intent");
  const stripeCustomer = await ensureStripeCustomer(reservation);
  const supabase = createAdminClient();
  const { data: payment, error } = await supabase
    .from("payments")
    .insert({ reservation_id: reservation.id, customer_id: reservation.customer.id, kind: "RENTAL", amount_cents: reservation.total_cents, currency: reservation.currency, description: "Rental payment", stripe_payment_intent_id: intent.id, created_by: null })
    .select("id")
    .single();
  if (error || !payment) throw new PaymentError("payment_insert_failed");
  const updated = await stripe.paymentIntents.update(intent.id, {
    amount: reservation.total_cents,
    customer: stripeCustomer,
    setup_future_usage: "off_session",
    description: `Movia rental ${reservation.number}`,
    metadata: { draft: "", reservation_id: reservation.id, reservation_number: reservation.number, payment_id: payment.id, kind: "RENTAL" },
  });
  if (!updated.client_secret) throw new PaymentError("checkout_unavailable");
  return { paymentId: payment.id as string, clientSecret: updated.client_secret, amountCents: reservation.total_cents };
}

export async function createDraftSetup(existingId?: string | null) {
  const stripe = getStripe();
  if (existingId) {
    try {
      const existing = await stripe.setupIntents.retrieve(existingId);
      if (existing.metadata?.draft === "1" && existing.status === "requires_payment_method" && existing.client_secret) return { id: existing.id, clientSecret: existing.client_secret };
    } catch {}
  }
  const intent = await stripe.setupIntents.create({ usage: "off_session", payment_method_types: ["card"], metadata: { draft: "1" } });
  if (!intent.client_secret) throw new PaymentError("setup_unavailable");
  return { id: intent.id, clientSecret: intent.client_secret };
}

export async function draftSetupUsable(setupIntentId: string) {
  try {
    const intent = await getStripe().setupIntents.retrieve(setupIntentId);
    return intent.metadata?.draft === "1" && intent.status === "requires_payment_method";
  } catch {
    return false;
  }
}

export async function attachDraftSetup(reservationId: string, setupIntentId: string) {
  const reservation = await loadReservation(reservationId);
  const stripe = getStripe();
  const intent = await stripe.setupIntents.retrieve(setupIntentId);
  if (intent.metadata?.draft !== "1" || intent.status !== "requires_payment_method") throw new PaymentError("invalid_intent");
  const stripeCustomer = await ensureStripeCustomer(reservation);
  const updated = await stripe.setupIntents.update(intent.id, {
    customer: stripeCustomer,
    description: `Movia card on file ${reservation.number}`,
    metadata: { draft: "", purpose: "card_setup", customer_id: reservation.customer.id, reservation_id: reservation.id, reservation_number: reservation.number },
  });
  if (!updated.client_secret) throw new PaymentError("setup_unavailable");
  return { id: updated.id, clientSecret: updated.client_secret };
}

export type CardBooking = "confirmed" | "review" | "closed";

export async function confirmCardBooking(reservationId: string, customerId: string): Promise<CardBooking> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("reservations")
    .select("status, rate_plan, customer_id, number, booking_source, pickup_method, delivery_address, pickup_at, return_at, total_cents, customer:customers(full_name), vehicle_class:vehicle_classes(name)")
    .eq("id", reservationId)
    .maybeSingle();
  const row = data as unknown as {
    status: string;
    rate_plan: string;
    customer_id: string;
    number: string;
    booking_source: string | null;
    pickup_method: string;
    delivery_address: string | null;
    pickup_at: string;
    return_at: string;
    total_cents: number;
    customer: { full_name: string } | null;
    vehicle_class: { name: string } | null;
  } | null;
  if (!row || row.customer_id !== customerId) return "closed";
  if (row.status === "CONFIRMED") return "confirmed";
  if (!["REQUESTED", "PENDING_PAYMENT"].includes(row.status) || row.rate_plan !== "PAY_LATER") return "closed";
  return (await queueForReview(reservationId)) ? "review" : "closed";
}

export async function settleCardSetup(setupIntentId: string, reservationId: string) {
  const intent = await getStripe().setupIntents.retrieve(setupIntentId);
  const customerId = intent.metadata?.purpose === "card_setup" && intent.metadata.reservation_id === reservationId ? intent.metadata.customer_id : null;
  if (!customerId) throw new PaymentError("payment_not_found");
  if (intent.status !== "succeeded") return { status: intent.status as string, confirmed: false };
  await savePaymentMethod(customerId, typeof intent.payment_method === "string" ? intent.payment_method : (intent.payment_method?.id ?? null));
  const outcome = await confirmCardBooking(reservationId, customerId);
  return { status: outcome === "closed" ? "expired" : "succeeded", confirmed: outcome === "confirmed", review: outcome === "review" };
}

export async function bookingSecured(reservationId: string) {
  const { data } = await createAdminClient().from("reservations").select("total_cents, customer:customers(stripe_payment_method_id)").eq("id", reservationId).maybeSingle();
  const row = data as unknown as { total_cents: number; customer: { stripe_payment_method_id: string | null } | null } | null;
  if (!row) return false;
  if (row.customer?.stripe_payment_method_id || row.total_cents <= 0) return true;
  return (await paidRentalCents(reservationId, rentalKinds)) >= row.total_cents;
}

export async function customerHasCard(email: string | null) {
  const supabase = createAdminClient();
  if (!email) return false;
  const { data } = await supabase.from("customers").select("stripe_payment_method_id").ilike("email", email.trim().replace(/[\\%_]/g, (char) => `\\${char}`)).limit(1);
  return Boolean(data?.[0]?.stripe_payment_method_id);
}
