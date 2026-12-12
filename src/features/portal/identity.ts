import "server-only";
import { audit } from "@/lib/audit";
import { portalOrigin } from "@/lib/env";
import { getStripe, stripeConfigured } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { identityProgress } from "./identity-progress";

type Holder = { identity_status: string; identity_session_id: string | null; identity_error: string | null };

async function lastCheck(sessionId: string | null | undefined) {
  if (!sessionId) return null;
  return getStripe()
    .identity.verificationSessions.retrieve(sessionId)
    .catch((cause) => {
      if (cause?.code === "resource_missing") return null;
      throw cause;
    });
}

export async function openIdentity(person: { customerId: string; userId: string; fullName: string }, back: string, trip?: { id: string; number: string }) {
  const supabase = createAdminClient();
  try {
    const { data: holder } = await supabase.from("customers").select("identity_status, identity_session_id").eq("id", person.customerId).single();
    const check = await lastCheck(holder?.identity_session_id);
    if (check?.status === "processing" || (check?.status === "verified" && holder?.identity_status !== "VERIFIED")) return back;
    if (check?.status === "requires_input" && !check.last_error && check.url) return check.url;
    const created = await getStripe().identity.verificationSessions.create({
      type: "document",
      client_reference_id: trip?.number,
      metadata: { customer_id: person.customerId, ...(trip && { reservation_id: trip.id }) },
      options: { document: { allowed_types: ["driving_license"], require_matching_selfie: true, require_live_capture: true } },
      return_url: `${portalOrigin}${back}`,
    });
    await supabase.from("customers").update({ identity_session_id: created.id }).eq("id", person.customerId);
    await audit({ actorUserId: person.userId, actorType: "CUSTOMER", action: "customer.identity_started", entityType: "customer", entityId: person.customerId, metadata: { sessionId: created.id, ...(trip ? { number: trip.number } : { by: person.fullName }) } });
    return created.url;
  } catch (cause) {
    console.error("[identity:create]", cause instanceof Error ? cause.message : cause);
    return null;
  }
}

export async function refreshIdentity(customerId: string, holder: Holder | null, returned: boolean) {
  const current = { status: holder?.identity_status ?? "PENDING", error: holder?.identity_error ?? null };
  if (!holder?.identity_session_id || !(returned || current.status === "SUBMITTED") || !stripeConfigured()) return current;
  try {
    const check = await lastCheck(holder.identity_session_id);
    const status = identityProgress(check);
    if (current.status === "VERIFIED") return check?.status === "processing" ? { status, error: null } : current;
    if (status === current.status) return current;
    const error = status === "REJECTED" ? (check?.last_error?.reason ?? null) : null;
    const supabase = createAdminClient();
    const { data: changed } = await supabase
      .from("customers")
      .update({ identity_status: status, identity_error: error })
      .eq("id", customerId)
      .eq("identity_status", current.status)
      .eq("identity_session_id", holder.identity_session_id)
      .select("id");
    if (changed?.length) await supabase.from("reservations").update({ verification_state: status }).eq("customer_id", customerId).in("status", ["REQUESTED", "PENDING_PAYMENT", "CONFIRMED"]).neq("verification_state", "VERIFIED");
    return { status, error };
  } catch (cause) {
    console.error("[identity:refresh]", cause instanceof Error ? cause.message : cause);
    return current;
  }
}
