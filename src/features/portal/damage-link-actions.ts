"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { linkConsentText } from "@/features/claims/consent";
import { claimTokenPattern, resolveClaimLink } from "@/features/claims/link";
import { consentClaimRemote, disputeClaim, getCustomerClaim } from "@/features/claims/service";
import { clientIpFrom } from "@/lib/auth/client-ip";
import type { DamageState } from "./damage-actions";

const token = z.string().regex(claimTokenPattern);
const consentInput = z.object({
  token,
  name: z.string().trim().min(2).max(120).regex(/^\P{Cc}+$/u),
  amountCents: z.coerce.number().int().positive(),
  lang: z.enum(["zh", "en"]),
  agree: z.literal("on"),
});
const disputeInput = z.object({ token, note: z.string().trim().min(1).max(2000) });

async function open(value: string) {
  const link = await resolveClaimLink(value);
  if (!link) return { error: "not_found" } as const;
  if (link.state === "decided") return { error: "already_decided" } as const;
  if (link.state === "expired") return { error: "link_expired" } as const;
  const claim = await getCustomerClaim(link.claim.id, link.claim.customer_id);
  return claim ? ({ error: null, link, claim } as const) : ({ error: "not_found" } as const);
}

export async function consentDamageLink(_: DamageState, form: FormData): Promise<DamageState> {
  const parsed = consentInput.safeParse({ token: form.get("token"), name: form.get("name") ?? "", amountCents: form.get("amountCents"), lang: form.get("lang"), agree: form.get("agree") });
  if (!parsed.success) return { error: "invalid" };
  const found = await open(parsed.data.token);
  if (found.error !== null) return { error: found.error };
  const { claim } = found;
  if (claim.amount_cents !== parsed.data.amountCents) return { error: "amount_changed" };
  const head = await headers();
  const result = await consentClaimRemote(claim, {
    method: "LINK",
    text: linkConsentText(claim.amount_cents, claim.description)[parsed.data.lang],
    name: parsed.data.name,
    ip: clientIpFrom(head),
    userAgent: head.get("user-agent")?.slice(0, 400) ?? null,
    actor: { userId: null, displayName: parsed.data.name },
  });
  if (!result.ok) return { error: "already_decided" };
  revalidatePath(`/account/damage/${parsed.data.token}`);
  return { ok: true, charged: result.charged };
}

export async function disputeDamageLink(_: DamageState, form: FormData): Promise<DamageState> {
  const parsed = disputeInput.safeParse({ token: form.get("token"), note: String(form.get("note") ?? "").replace(/\r\n?/g, "\n") });
  if (!parsed.success) return { error: parsed.error.issues.some((issue) => issue.path[0] === "token") ? "not_found" : "note_required" };
  const found = await open(parsed.data.token);
  if (found.error !== null) return { error: found.error };
  const { claim, link } = found;
  if (!(await disputeClaim(claim, { note: parsed.data.note, number: link.number, actor: { userId: null, displayName: link.claim.customer?.full_name ?? "" } }))) return { error: "already_decided" };
  revalidatePath(`/account/damage/${parsed.data.token}`);
  return { ok: true };
}
