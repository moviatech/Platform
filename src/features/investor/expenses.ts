import "server-only";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatMoney } from "@/lib/utils/format";
import { notifyInvestorEvent } from "./notify";

type Actor = { userId: string; displayName: string };

export type ExpenseCharge = { investorId: string; vehicleId: string; amountCents: number; memo: string; expenseId: string; actor: Actor };
export type ExpenseChargeResult = { ok: true; entryId: string; deferred: boolean } | { ok: false; error: "invalid" | "duplicate" | "owner" | "failed" };
export type ExpenseReversalResult = { ok: true; reversed: boolean } | { ok: false; error: "failed" };

const chargeErrors: Record<string, "invalid" | "duplicate" | "owner"> = { invalid_charge: "invalid", expense_already_charged: "duplicate", not_vehicle_owner: "owner" };

async function fleetNumber(vehicleId: string | null) {
  if (!vehicleId) return "";
  const { data } = await createAdminClient().from("vehicles").select("fleet_number").eq("id", vehicleId).maybeSingle();
  return (data?.fleet_number as string | undefined) ?? "";
}

export async function chargeExpenseToOwner({ investorId, vehicleId, amountCents, memo, expenseId, actor }: ExpenseCharge): Promise<ExpenseChargeResult> {
  if (!Number.isInteger(amountCents)) return { ok: false, error: "invalid" };
  const { data, error } = await createAdminClient().rpc("investor_charge_expense", { p_investor_id: investorId, p_vehicle_id: vehicleId, p_amount_cents: amountCents, p_memo: memo, p_expense_id: expenseId, p_created_by: actor.userId });
  if (error || !data) {
    const known = chargeErrors[error?.message ?? ""];
    if (!known) console.error("[investor:expense]", expenseId, error?.message);
    return { ok: false, error: known ?? "failed" };
  }
  const { entryId, deferred } = data as { entryId: string; deferred: boolean };
  await audit({ actorUserId: actor.userId, actorType: "STAFF", action: "investor.expense_charged", entityType: "investor_ledger_entry", entityId: entryId, metadata: { by: actor.displayName, investorId, vehicleId, expenseId, amountCents, memo, deferred } });
  await notifyInvestorEvent(investorId, "expense_charged", { vehicle: await fleetNumber(vehicleId), memo: memo.trim(), amount: formatMoney(-amountCents) }, "/funds", { dedupeKey: `expense_charged:${entryId}`, entryIds: [entryId] }).catch(() => undefined);
  return { ok: true, entryId, deferred };
}

export async function reverseExpenseCharge({ expenseId, actor }: { expenseId: string; actor: Actor }): Promise<ExpenseReversalResult> {
  const { data, error } = await createAdminClient().rpc("investor_reverse_expense", { p_expense_id: expenseId, p_created_by: actor.userId });
  if (error) {
    console.error("[investor:expense]", expenseId, error.message);
    return { ok: false, error: "failed" };
  }
  if (!data) return { ok: true, reversed: false };
  const { entryId, investorId, vehicleId, amountCents, memo } = data as { entryId: string; investorId: string; vehicleId: string | null; amountCents: number; memo: string };
  await audit({ actorUserId: actor.userId, actorType: "STAFF", action: "investor.expense_reversed", entityType: "investor_ledger_entry", entityId: entryId, metadata: { by: actor.displayName, investorId, vehicleId, expenseId, amountCents, memo } });
  await notifyInvestorEvent(investorId, "expense_reversed", { vehicle: await fleetNumber(vehicleId), memo, amount: formatMoney(amountCents) }, "/funds", { dedupeKey: `expense_reversed:${entryId}`, entryIds: [entryId] }).catch(() => undefined);
  return { ok: true, reversed: true };
}
