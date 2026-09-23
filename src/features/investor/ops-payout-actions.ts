"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { zonedParts, zonedToUtc } from "@/features/booking/time";
import { requestPayoutApproval } from "@/features/finance/approvals";
import { audit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth/staff";
import { decryptSecret } from "@/lib/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatMoney } from "@/lib/utils/format";
import { getBankAccount, getWithdrawal } from "./banking";
import { loadBalances, postEntries } from "./ledger";
import { notifyInvestorEvent } from "./notify";
import { approveWithdrawal } from "./payouts";
import { loadInvestorSettings } from "./settings";
import { payoutMethods } from "./ui";

export type PayoutState = { ok?: boolean; error?: "invalid" | "status" | "failed" | "self" | "decrypt" | "negative" | "insufficient" | "company" | "approval"; reference?: string; awaiting?: boolean; routing?: string; account?: string };

const uuid = z.uuid();
const trimmed = (value: FormDataEntryValue | null) => String(value ?? "").trim();

function refresh(investorId: string) {
  revalidatePath("/ops/investors");
  revalidatePath(`/ops/investors/${investorId}`);
  revalidatePath("/ops/approvals");
}

export async function reviewWithdrawal(_: PayoutState, form: FormData): Promise<PayoutState> {
  const session = await requirePermission("investor.finance");
  const parsed = z.object({ id: uuid, decision: z.enum(["approve", "decline"]), note: z.string().trim().max(1000).optional() }).safeParse({ id: form.get("id"), decision: form.get("decision"), note: trimmed(form.get("note")) });
  if (!parsed.success) return { error: "invalid" };
  const withdrawal = await getWithdrawal(parsed.data.id);
  if (!withdrawal || withdrawal.status !== "REQUESTED") return { error: "status" };
  const admin = createAdminClient();
  if (parsed.data.decision === "decline") {
    const { data } = await admin.from("investor_withdrawals").update({ status: "DECLINED", reviewed_by: session.userId, reviewed_at: new Date().toISOString(), decision_note: parsed.data.note || null }).eq("id", withdrawal.id).eq("status", "REQUESTED").select("id");
    if (!data?.length) return { error: "status" };
    if (withdrawal.approval_id) await admin.from("approvals").update({ status: "DECLINED", decided_by: session.userId, decided_at: new Date().toISOString(), decision_note: parsed.data.note || null }).eq("id", withdrawal.approval_id).eq("status", "PENDING");
    await postEntries(withdrawal.investor_id, [{ type: "WITHHOLD_RELEASE", bucket: "AVAILABLE", amountCents: withdrawal.amount_cents, withdrawalId: withdrawal.id, memo: parsed.data.note || "declined", createdBy: session.userId }]);
    await audit({ actorUserId: session.userId, actorType: "STAFF", action: "investor.withdrawal_declined", entityType: "investor_withdrawal", entityId: withdrawal.id, metadata: { by: session.displayName, amountCents: withdrawal.amount_cents, note: parsed.data.note || null } });
    await notifyInvestorEvent(withdrawal.investor_id, "withdrawal_declined", { amount: formatMoney(withdrawal.amount_cents), note: parsed.data.note ?? "" }, "/funds", { dedupeKey: `withdrawal_declined:${withdrawal.id}`, to: withdrawal.member_id });
    refresh(withdrawal.investor_id);
    return { ok: true };
  }
  if (withdrawal.approval_id && withdrawal.approval?.status === "PENDING") return { error: "status" };
  const settings = await loadInvestorSettings();
  if (withdrawal.amount_cents > settings.withdrawalApprovalCents) {
    const approvalId = await requestPayoutApproval({ withdrawalId: withdrawal.id, amountCents: withdrawal.amount_cents, reason: parsed.data.note || `${withdrawal.investor?.legal_name ?? ""} ${withdrawal.investor?.investor_number ?? ""}`.trim(), requestedBy: session.userId, requesterName: session.displayName });
    if (!approvalId) return { error: "failed" };
    await admin.from("investor_withdrawals").update({ approval_id: approvalId, reviewed_by: session.userId, reviewed_at: new Date().toISOString(), decision_note: parsed.data.note || null }).eq("id", withdrawal.id);
    await audit({ actorUserId: session.userId, actorType: "STAFF", action: "investor.withdrawal_approval_requested", entityType: "investor_withdrawal", entityId: withdrawal.id, metadata: { by: session.displayName, amountCents: withdrawal.amount_cents, approvalId } });
    refresh(withdrawal.investor_id);
    return { ok: true, awaiting: true };
  }
  const approved = await approveWithdrawal(withdrawal.id, { userId: session.userId, displayName: session.displayName }, parsed.data.note);
  if (!approved) return { error: "status" };
  refresh(withdrawal.investor_id);
  return { ok: true };
}

export async function markWithdrawalPaid(_: PayoutState, form: FormData): Promise<PayoutState> {
  const session = await requirePermission("investor.finance");
  const parsed = z.object({ id: uuid, reference: z.string().trim().min(1).max(120) }).safeParse({ id: form.get("id"), reference: trimmed(form.get("reference")) });
  if (!parsed.success) return { error: "invalid" };
  const withdrawal = await getWithdrawal(parsed.data.id);
  if (!withdrawal || withdrawal.status !== "APPROVED") return { error: "status" };
  if (form.get("negative") !== "1" && (await loadBalances(withdrawal.investor_id)).availableCents < 0) return { error: "negative", reference: parsed.data.reference };
  const admin = createAdminClient();
  const { data } = await admin.from("investor_withdrawals").update({ status: "PAID", paid_by: session.userId, paid_reference: parsed.data.reference, paid_at: new Date().toISOString() }).eq("id", withdrawal.id).eq("status", "APPROVED").select("id");
  if (!data?.length) return { error: "status" };
  try {
    await postEntries(withdrawal.investor_id, [{ type: "WITHDRAWAL", bucket: "PAID_OUT", amountCents: withdrawal.amount_cents, withdrawalId: withdrawal.id, memo: parsed.data.reference, createdBy: session.userId }]);
  } catch {
    await admin.from("investor_withdrawals").update({ status: "APPROVED", paid_by: null, paid_reference: null, paid_at: null }).eq("id", withdrawal.id);
    return { error: "failed" };
  }
  await audit({ actorUserId: session.userId, actorType: "STAFF", action: "investor.withdrawal_paid", entityType: "investor_withdrawal", entityId: withdrawal.id, metadata: { by: session.displayName, amountCents: withdrawal.amount_cents, reference: parsed.data.reference } });
  await notifyInvestorEvent(withdrawal.investor_id, "withdrawal_paid", { amount: formatMoney(withdrawal.amount_cents), last4: withdrawal.bank_account?.last4 ?? "", reference: parsed.data.reference }, "/funds", { dedupeKey: `withdrawal_paid:${withdrawal.id}`, to: withdrawal.member_id });
  refresh(withdrawal.investor_id);
  return { ok: true };
}

const recordInput = z.object({ investorId: uuid, amount: z.number().positive().max(10_000_000), method: z.enum(payoutMethods), reference: z.string().trim().max(120), paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export async function recordPayout(_: PayoutState, form: FormData): Promise<PayoutState> {
  const session = await requirePermission("investor.finance");
  const parsed = recordInput.safeParse({ investorId: form.get("investorId"), amount: Number(trimmed(form.get("amount")).replace(/[,$\s]/g, "")), method: form.get("method"), reference: trimmed(form.get("reference")), paidOn: trimmed(form.get("paidOn")) });
  if (!parsed.success) return { error: "invalid" };
  const zone = "America/Los_Angeles";
  const today = zonedParts(new Date(), zone).date;
  if (parsed.data.paidOn > today) return { error: "invalid" };
  const amountCents = Math.round(parsed.data.amount * 100);
  const admin = createAdminClient();
  const [{ data: investor }, { count: members }, balances, settings] = await Promise.all([
    admin.from("investors").select("id, status, company_id").eq("id", parsed.data.investorId).maybeSingle(),
    admin.from("investors").select("id", { count: "exact", head: true }).eq("company_id", parsed.data.investorId),
    loadBalances(parsed.data.investorId),
    loadInvestorSettings(),
  ]);
  if (!investor || investor.company_id || !["ACTIVE", "SUSPENDED"].includes(investor.status)) return { error: "status" };
  if (members) return { error: "company" };
  if (amountCents > balances.availableCents) return { error: "insufficient" };
  if (amountCents > settings.withdrawalApprovalCents && !session.roles.includes("SUPER_ADMIN")) return { error: "approval" };
  const paidAt = parsed.data.paidOn === today ? new Date() : zonedToUtc(parsed.data.paidOn, "12:00", zone);
  const { data, error } = await admin.rpc("investor_record_payout", { p_investor: investor.id, p_amount: amountCents, p_method: parsed.data.method, p_reference: parsed.data.reference, p_paid_at: paidAt.toISOString(), p_actor: session.userId });
  if (error || !data) return { error: /insufficient_available/.test(error?.message ?? "") ? "insufficient" : /investor_has_members/.test(error?.message ?? "") ? "company" : "failed" };
  const withdrawalId = String(data);
  await audit({ actorUserId: session.userId, actorType: "STAFF", action: "investor.payout_recorded", entityType: "investor_withdrawal", entityId: withdrawalId, metadata: { by: session.displayName, investorId: investor.id, amountCents, method: parsed.data.method, reference: parsed.data.reference || null, paidOn: parsed.data.paidOn } });
  await notifyInvestorEvent(investor.id, "payout_recorded", { amount: formatMoney(amountCents), reference: parsed.data.reference }, "/funds", { dedupeKey: `payout_recorded:${withdrawalId}` });
  refresh(investor.id);
  return { ok: true };
}

export type BankReviewState = { ok?: boolean; error?: "invalid" | "status" | "in_use" | "limit" | "failed" };

export async function reviewBankRequest(_: BankReviewState, form: FormData): Promise<BankReviewState> {
  const session = await requirePermission("investor.finance");
  const parsed = z.object({ id: uuid, request: z.enum(["add", "remove"]), decision: z.enum(["approve", "decline"]), note: z.string().trim().max(1000).optional() }).safeParse({ id: form.get("id"), request: form.get("request"), decision: form.get("decision"), note: trimmed(form.get("note")) });
  if (!parsed.success) return { error: "invalid" };
  const account = await getBankAccount(parsed.data.id);
  if (!account || account.removed_at) return { error: "status" };
  const admin = createAdminClient();
  const now = new Date().toISOString();
  const approved = parsed.data.decision === "approve";
  const decided = { decided_by: session.userId, decided_at: now, decision_note: parsed.data.note || null };
  let requester: string | null;
  if (parsed.data.request === "add") {
    if (account.status !== "PENDING") return { error: "status" };
    requester = account.requested_by;
    if (approved) {
      const { count } = await admin.from("investor_bank_accounts").select("id", { count: "exact", head: true }).eq("investor_id", account.investor_id).eq("status", "ACTIVE").is("removed_at", null);
      if ((count ?? 0) >= 3) return { error: "limit" };
    }
    const { data } = await admin.from("investor_bank_accounts").update(approved ? { status: "ACTIVE", usable_after: now, ...decided } : { status: "DECLINED", removed_at: now, ...decided }).eq("id", account.id).eq("status", "PENDING").is("removed_at", null).select("id");
    if (!data?.length) return { error: "status" };
  } else {
    if (account.status !== "ACTIVE" || !account.removal_requested_at) return { error: "status" };
    requester = account.removal_requested_by;
    if (approved) {
      const { count } = await admin.from("investor_withdrawals").select("id", { count: "exact", head: true }).eq("bank_account_id", account.id).in("status", ["REQUESTED", "APPROVED"]);
      if (count) return { error: "in_use" };
    }
    const { data } = await admin.from("investor_bank_accounts").update(approved ? { removed_at: now, ...decided } : { removal_requested_by: null, removal_requested_at: null, ...decided }).eq("id", account.id).is("removed_at", null).not("removal_requested_at", "is", null).select("id");
    if (!data?.length) return { error: "status" };
  }
  await audit({ actorUserId: session.userId, actorType: "STAFF", action: `investor.bank_${parsed.data.request}_${approved ? "approved" : "declined"}`, entityType: "investor_bank_account", entityId: account.id, metadata: { by: session.displayName, investorId: account.investor_id, memberId: requester, last4: account.last4, note: parsed.data.note || null } });
  if (requester) await notifyInvestorEvent(account.investor_id, approved ? "bank_request_approved" : "bank_request_declined", { last4: account.last4, note: parsed.data.note ?? "" }, "/account#accounts", { to: requester, dedupeKey: `bank_${parsed.data.request}:${account.id}:${now}` });
  if (approved) await notifyInvestorEvent(account.investor_id, "bank_account_changed", { last4: account.last4 }, "/account#accounts", { dedupeKey: `bank_changed:${account.id}:${now}` });
  refresh(account.investor_id);
  return { ok: true };
}

export async function revealBankAccount(_: PayoutState, form: FormData): Promise<PayoutState> {
  const session = await requirePermission("investor.finance");
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "invalid" };
  const account = await getBankAccount(id.data);
  if (!account) return { error: "invalid" };
  let secret: { routing: string; account: string };
  try {
    secret = JSON.parse(decryptSecret(account.encrypted_payload)) as { routing: string; account: string };
  } catch {
    return { error: "decrypt" };
  }
  await audit({ actorUserId: session.userId, actorType: "STAFF", action: "investor.bank_account_revealed", entityType: "investor_bank_account", entityId: account.id, metadata: { by: session.displayName, investorId: account.investor_id, last4: account.last4 } });
  return { ok: true, routing: secret.routing, account: secret.account };
}
