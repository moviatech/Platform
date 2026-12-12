"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSetupIntentFor, finalizeCardSetup, PaymentError } from "@/features/payments/service";
import { audit } from "@/lib/audit";
import { requireScope } from "@/lib/auth/scope";
import { requirePermission } from "@/lib/auth/staff";
import { stripeConfigured } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";

export type StaffCardStart = { clientSecret?: string; publishableKey?: string; error?: string };

const uuid = z.uuid();
const openStatuses = ["REQUESTED", "PENDING_PAYMENT", "CONFIRMED", "ACTIVE"];

async function loadOrder(reservationId: string) {
  const { data } = await createAdminClient().from("reservations").select("number, status, customer_id").eq("id", reservationId).maybeSingle();
  return data && data.customer_id && openStatuses.includes(data.status) ? { number: data.number as string, customerId: data.customer_id as string } : null;
}

export async function startStaffCard(reservationId: string): Promise<StaffCardStart> {
  const session = await requirePermission("vehicle.inspect");
  if (!uuid.safeParse(reservationId).success) return { error: "invalid" };
  await requireScope(session, { reservation: reservationId });
  const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (!stripeConfigured() || !publishableKey) return { error: "stripe_not_configured" };
  const order = await loadOrder(reservationId);
  if (!order) return { error: "reservation_closed" };
  try {
    const intent = await createSetupIntentFor(order.customerId, { entered_by: session.userId, order_number: order.number });
    return { clientSecret: intent.clientSecret, publishableKey };
  } catch (cause) {
    return { error: cause instanceof PaymentError ? cause.code : "card_failed" };
  }
}

export async function finishStaffCard(reservationId: string, setupIntentId: string): Promise<{ ok?: boolean; error?: string }> {
  const session = await requirePermission("vehicle.inspect");
  if (!uuid.safeParse(reservationId).success || !/^seti_[A-Za-z0-9]+$/.test(setupIntentId)) return { error: "invalid" };
  await requireScope(session, { reservation: reservationId });
  const order = await loadOrder(reservationId);
  if (!order) return { error: "reservation_closed" };
  try {
    const paymentMethodId = await finalizeCardSetup(setupIntentId, order.customerId);
    await audit({ actorUserId: session.userId, actorType: "STAFF", action: "customer.card_saved", entityType: "customer", entityId: order.customerId, metadata: { by: session.displayName, paymentMethodId, via: "staff", reservation: order.number } });
  } catch {
    return { error: "card_failed" };
  }
  revalidatePath(`/ops/reservations/${reservationId}`, "layout");
  return { ok: true };
}
