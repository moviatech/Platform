"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { consentClaimRemote, disputeClaim, getCustomerClaim } from "@/features/claims/service";
import { clientIpFrom } from "@/lib/auth/client-ip";
import { getVerifiedCustomer } from "@/lib/auth/customer";

export type DamageState = { ok?: boolean; error?: string; charged?: boolean };

const consentInput = z.object({ claimId: z.uuid(), number: z.string().regex(/^MV-[A-Z0-9]{6}$/), agree: z.literal("on") });
const disputeInput = z.object({ claimId: z.uuid(), number: z.string().regex(/^MV-[A-Z0-9]{6}$/), note: z.string().trim().min(1).max(2000) });

export async function consentDamage(_: DamageState, form: FormData): Promise<DamageState> {
  const session = await getVerifiedCustomer();
  if (!session) redirect("/login");
  const parsed = consentInput.safeParse({ claimId: form.get("claimId"), number: form.get("number"), agree: form.get("agree") });
  if (!parsed.success) return { error: "invalid" };
  const claim = await getCustomerClaim(parsed.data.claimId, session.customerId);
  if (!claim) return { error: "not_found" };
  if (claim.status !== "PENDING_CONSENT") return { error: "already_decided" };
  const head = await headers();
  const result = await consentClaimRemote(claim, {
    method: "PORTAL",
    text: `I authorize Movia to charge ${(claim.amount_cents / 100).toFixed(2)} USD for the vehicle damage described (${claim.description ?? ""}) to my card on file.`,
    name: null,
    ip: clientIpFrom(head),
    userAgent: head.get("user-agent")?.slice(0, 400) ?? null,
    actor: { userId: session.userId, displayName: session.fullName },
  });
  if (!result.ok) return { error: "already_decided" };
  revalidatePath(`/account/trips/${parsed.data.number}`);
  return { ok: true, charged: result.charged };
}

export async function disputeDamage(_: DamageState, form: FormData): Promise<DamageState> {
  const session = await getVerifiedCustomer();
  if (!session) redirect("/login");
  const parsed = disputeInput.safeParse({ claimId: form.get("claimId"), number: form.get("number"), note: String(form.get("note") ?? "").replace(/\r\n?/g, "\n") });
  if (!parsed.success) return { error: "invalid" };
  const claim = await getCustomerClaim(parsed.data.claimId, session.customerId);
  if (!claim) return { error: "not_found" };
  if (claim.status !== "PENDING_CONSENT") return { error: "already_decided" };
  if (!(await disputeClaim(claim, { note: parsed.data.note, number: parsed.data.number, actor: { userId: session.userId, displayName: session.fullName } }))) return { error: "already_decided" };
  revalidatePath(`/account/trips/${parsed.data.number}`);
  return { ok: true };
}
