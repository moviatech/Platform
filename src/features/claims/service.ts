import "server-only";
import { notifyPaymentReceipt } from "@/features/notifications/receipts";
import { chargeSavedCard, PaymentError } from "@/features/payments/service";
import { notifyOpsEmail } from "@/features/notifications/ops";
import { opsOrigin } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { damageAckText, onsiteConsentText } from "./consent";
import { sendClaimEmail } from "./link";

export type ClaimStatus = "PENDING_AMOUNT" | "PENDING_CONSENT" | "CONSENTED" | "DISPUTED" | "CHARGED" | "INSURANCE" | "CLOSED";

export type ClaimRow = {
  id: string;
  reservation_id: string;
  inspection_id: string | null;
  customer_id: string;
  amount_cents: number;
  description: string | null;
  status: ClaimStatus;
  consent_at: string | null;
  consent_text: string | null;
  dispute_note: string | null;
  payment_id: string | null;
  staff_note: string | null;
  consent_method: string | null;
  consent_name: string | null;
  consent_signature?: string | null;
  ack_at: string | null;
  ack_name: string | null;
  ack_signature?: string | null;
  link_sent_at: string | null;
  created_at: string;
};

export const signedOnsite = (claim: Pick<ClaimRow, "consent_method" | "status">) => claim.consent_method === "ONSITE" && (claim.status === "CONSENTED" || claim.status === "CHARGED");

export type OnsiteConsent = { name: string; signature: string; ip: string | null; userAgent: string | null };

const columns = "id, reservation_id, inspection_id, customer_id, amount_cents, description, status, consent_at, consent_text, dispute_note, payment_id, staff_note, consent_method, consent_name, ack_at, ack_name, link_sent_at, created_at";

async function audit(action: string, reservationId: string, actorUserId: string | null, actorType: "STAFF" | "CUSTOMER" | "SYSTEM", metadata: Record<string, unknown>) {
  await createAdminClient().from("audit_events").insert({ actor_user_id: actorUserId, actor_type: actorType, action, entity_type: "reservation", entity_id: reservationId, metadata });
}

const onsiteFields = (amountCents: number, description: string, consent: OnsiteConsent) => ({
  status: "CONSENTED",
  consent_at: new Date().toISOString(),
  consent_method: "ONSITE",
  consent_name: consent.name,
  consent_signature: consent.signature,
  consent_ip: consent.ip,
  consent_user_agent: consent.userAgent,
  consent_text: Object.values(onsiteConsentText(amountCents, description)).join("\n"),
});

export async function consentClaimOnsite(claim: ClaimRow, input: { amountCents: number; description: string; consent: OnsiteConsent; actor: { userId: string; displayName: string } }): Promise<ClaimRow | null> {
  const { data } = await createAdminClient()
    .from("damage_claims")
    .update({ ...onsiteFields(input.amountCents, input.description, input.consent), amount_cents: input.amountCents, description: input.description || null, updated_at: new Date().toISOString() })
    .eq("id", claim.id)
    .in("status", ["PENDING_AMOUNT", "PENDING_CONSENT"])
    .select(columns)
    .maybeSingle();
  const updated = data as ClaimRow | null;
  if (updated) await audit("damage_claim.consented", claim.reservation_id, input.actor.userId, "STAFF", { by: input.actor.displayName, claimId: claim.id, amountCents: input.amountCents, method: "onsite", signer: input.consent.name });
  return updated;
}

export async function onsiteDamage(reservationId: string) {
  const supabase = createAdminClient();
  const signed = (await listClaims(reservationId)).filter(signedOnsite);
  const paid = signed.filter((claim) => claim.status === "CHARGED" && claim.payment_id);
  const { data: payments } = paid.length ? await supabase.from("payments").select("id, kind").in("id", paid.map((claim) => claim.payment_id as string)) : { data: [] };
  const holds = new Set((payments ?? []).filter((payment) => payment.kind === "SECURITY_HOLD").map((payment) => payment.id as string));
  const sum = (rows: ClaimRow[]) => rows.reduce((total, claim) => total + claim.amount_cents, 0);
  return {
    consented: signed.length > 0,
    totalCents: sum(signed),
    chargedCents: sum(paid.filter((claim) => !holds.has(claim.payment_id as string))),
    capturedCents: sum(paid.filter((claim) => holds.has(claim.payment_id as string))),
    uncollectedCents: sum(signed.filter((claim) => claim.status === "CONSENTED")),
  };
}

export async function createDamageClaim(input: { reservationId: string; inspectionId: string | null; customerId: string; amountCents: number; description: string; createdBy: string; createdByName: string; consent?: OnsiteConsent }): Promise<ClaimRow | null> {
  const supabase = createAdminClient();
  const agreed = input.consent ? onsiteFields(input.amountCents, input.description, input.consent) : {};
  const { data } = await supabase
    .from("damage_claims")
    .insert({ reservation_id: input.reservationId, inspection_id: input.inspectionId, customer_id: input.customerId, amount_cents: input.amountCents, description: input.description || null, created_by: input.createdBy, ...agreed })
    .select(columns)
    .single();
  const claim = data as ClaimRow | null;
  if (!claim) return null;
  await audit("damage_claim.created", input.reservationId, input.createdBy, "STAFF", { by: input.createdByName, claimId: claim.id, amountCents: input.amountCents });
  if (input.consent) {
    await audit("damage_claim.consented", input.reservationId, input.createdBy, "STAFF", { by: input.createdByName, claimId: claim.id, amountCents: input.amountCents, method: "onsite", signer: input.consent.name });
    return claim;
  }
  await sendClaimEmail(claim.id).catch(() => undefined);
  return claim;
}

export async function acknowledgeClaimOnsite(input: { reservationId: string; customerId: string; description: string; ack: OnsiteConsent; createdBy: string; createdByName: string }): Promise<ClaimRow | null> {
  const { data } = await createAdminClient()
    .from("damage_claims")
    .insert({
      reservation_id: input.reservationId,
      customer_id: input.customerId,
      amount_cents: 0,
      description: input.description,
      status: "PENDING_AMOUNT",
      created_by: input.createdBy,
      ack_at: new Date().toISOString(),
      ack_name: input.ack.name,
      ack_signature: input.ack.signature,
      ack_ip: input.ack.ip,
      ack_user_agent: input.ack.userAgent,
      ack_text: Object.values(damageAckText(input.description)).join("\n"),
    })
    .select(columns)
    .single();
  const claim = data as ClaimRow | null;
  if (claim) await audit("damage_claim.acknowledged", input.reservationId, input.createdBy, "STAFF", { by: input.createdByName, claimId: claim.id, signer: input.ack.name });
  return claim;
}

export async function priceClaim(claimId: string, amountCents: number, actor: { userId: string; displayName: string }): Promise<ClaimRow | null> {
  const { data } = await createAdminClient().from("damage_claims").update({ amount_cents: amountCents, status: "PENDING_CONSENT", updated_at: new Date().toISOString() }).eq("id", claimId).eq("status", "PENDING_AMOUNT").select(columns).maybeSingle();
  const claim = data as ClaimRow | null;
  if (claim) await audit("damage_claim.amount_set", claim.reservation_id, actor.userId, "STAFF", { by: actor.displayName, claimId, amountCents });
  return claim;
}

export async function consentClaimRemote(claim: ClaimRow, input: { method: "PORTAL" | "LINK"; text: string; name: string | null; ip: string | null; userAgent: string | null; actor: { userId: string | null; displayName: string } }) {
  const supabase = createAdminClient();
  const consentAt = new Date().toISOString();
  const { data } = await supabase
    .from("damage_claims")
    .update({ status: "CONSENTED", consent_at: consentAt, consent_ip: input.ip, consent_user_agent: input.userAgent, consent_text: input.text, consent_method: input.method, consent_name: input.name, updated_at: consentAt })
    .eq("id", claim.id)
    .eq("status", "PENDING_CONSENT")
    .select("id");
  if (!data?.length) return { ok: false as const };
  await supabase.from("audit_events").insert({
    actor_user_id: input.actor.userId,
    actor_type: "CUSTOMER",
    action: "damage_claim.consented",
    entity_type: "reservation",
    entity_id: claim.reservation_id,
    metadata: { by: input.actor.displayName, claimId: claim.id, amountCents: claim.amount_cents, method: input.method.toLowerCase() },
    ip_address: input.ip,
    user_agent: input.userAgent,
  });
  const result = await chargeClaim({ ...claim, status: "CONSENTED", consent_at: consentAt, consent_text: input.text }, { userId: input.actor.userId, displayName: input.actor.displayName, type: "CUSTOMER" });
  return { ok: true as const, charged: result.ok };
}

export async function disputeClaim(claim: ClaimRow, input: { note: string; number: string; actor: { userId: string | null; displayName: string } }) {
  const supabase = createAdminClient();
  const { data } = await supabase.from("damage_claims").update({ status: "DISPUTED", dispute_note: input.note, updated_at: new Date().toISOString() }).eq("id", claim.id).eq("status", "PENDING_CONSENT").select("id");
  if (!data?.length) return false;
  await audit("damage_claim.disputed", claim.reservation_id, input.actor.userId, "CUSTOMER", { by: input.actor.displayName, claimId: claim.id, note: input.note });
  await notifyOpsEmail(`车损异议 / Damage disputed · ${input.number}`, [`${input.number} · ${input.actor.displayName}`, input.note, `${opsOrigin}/reservations/${claim.reservation_id}`]);
  return true;
}

export async function settleClaimFromHold(claim: ClaimRow, holdPaymentId: string, capturedCents: number, actor: { userId: string; displayName: string }) {
  const supabase = createAdminClient();
  const taken = Math.min(capturedCents, claim.amount_cents);
  const done = { status: "CHARGED", payment_id: holdPaymentId, decided_by: actor.userId, updated_at: new Date().toISOString() };
  if (taken < claim.amount_cents) {
    const { data: consent } = await supabase.from("damage_claims").select("consent_at, consent_text, consent_method, consent_name, consent_signature, consent_ip, consent_user_agent, created_by").eq("id", claim.id).maybeSingle();
    await supabase.from("damage_claims").update({ ...done, amount_cents: taken }).eq("id", claim.id);
    await supabase.from("damage_claims").insert({ reservation_id: claim.reservation_id, inspection_id: claim.inspection_id, customer_id: claim.customer_id, amount_cents: claim.amount_cents - taken, description: claim.description, status: "CONSENTED", ...(consent ?? {}) });
  } else {
    await supabase.from("damage_claims").update(done).eq("id", claim.id);
  }
  await audit("damage_claim.charged", claim.reservation_id, actor.userId, "STAFF", { by: actor.displayName, claimId: claim.id, amountCents: taken, paymentId: holdPaymentId, via: "hold" });
}

export async function listClaims(reservationId: string, signatures = false): Promise<ClaimRow[]> {
  const { data } = await createAdminClient().from("damage_claims").select(signatures ? `${columns}, consent_signature, ack_signature` : columns).eq("reservation_id", reservationId).order("created_at");
  return (data ?? []) as unknown as ClaimRow[];
}

export async function getCustomerClaim(id: string, customerId: string): Promise<ClaimRow | null> {
  const { data } = await createAdminClient().from("damage_claims").select(columns).eq("id", id).eq("customer_id", customerId).maybeSingle();
  return (data as ClaimRow | null) ?? null;
}

export async function countClaimAttention() {
  const supabase = createAdminClient();
  const head = { count: "exact" as const, head: true };
  const [{ count: awaiting }, { count: disputed }, { count: consented }] = await Promise.all([
    supabase.from("damage_claims").select("id", head).eq("status", "PENDING_CONSENT"),
    supabase.from("damage_claims").select("id", head).eq("status", "DISPUTED"),
    supabase.from("damage_claims").select("id", head).eq("status", "CONSENTED"),
  ]);
  return { awaiting: awaiting ?? 0, disputed: disputed ?? 0, consented: consented ?? 0 };
}

export async function holdClaim(claimId: string, decidedBy: string | null) {
  const { data } = await createAdminClient().from("damage_claims").update({ status: "CHARGED", decided_by: decidedBy, updated_at: new Date().toISOString() }).eq("id", claimId).eq("status", "CONSENTED").select("id");
  return Boolean(data?.length);
}

export async function releaseClaim(claimId: string) {
  await createAdminClient().from("damage_claims").update({ status: "CONSENTED", decided_by: null, updated_at: new Date().toISOString() }).eq("id", claimId).eq("status", "CHARGED").is("payment_id", null);
}

export async function chargeClaim(claim: ClaimRow, actor: { userId: string | null; displayName: string; type: "STAFF" | "CUSTOMER" }): Promise<{ ok: true; paymentId: string } | { ok: false; error: string }> {
  const supabase = createAdminClient();
  const { data: reservation } = await supabase.from("reservations").select("number").eq("id", claim.reservation_id).maybeSingle();
  if (!(await holdClaim(claim.id, actor.type === "STAFF" ? actor.userId : null))) return { ok: false, error: "consent_required" };
  try {
    const charge = await chargeSavedCard(claim.reservation_id, { amountCents: claim.amount_cents, description: `Damage · ${reservation?.number ?? ""} · consented ${claim.consent_at ?? ""}`, kind: "ADDITIONAL", createdBy: actor.type === "STAFF" ? actor.userId : null });
    await supabase.from("damage_claims").update({ status: "CHARGED", payment_id: charge.paymentId, updated_at: new Date().toISOString() }).eq("id", claim.id);
    await audit("damage_claim.charged", claim.reservation_id, actor.userId, actor.type, { by: actor.displayName, claimId: claim.id, amountCents: claim.amount_cents, paymentId: charge.paymentId });
    await notifyPaymentReceipt(charge.paymentId, { reason: "damage", note: claim.description }).catch(() => undefined);
    return { ok: true, paymentId: charge.paymentId };
  } catch (cause) {
    await releaseClaim(claim.id);
    const error = cause instanceof PaymentError ? cause.code : "failed";
    await audit("damage_claim.charge_failed", claim.reservation_id, actor.userId, actor.type, { by: actor.displayName, claimId: claim.id, amountCents: claim.amount_cents, code: error });
    return { ok: false, error };
  }
}
