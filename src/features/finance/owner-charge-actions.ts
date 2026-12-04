"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { zonedParts } from "@/features/booking/time";
import { chargeExpenseToOwner, reverseExpenseCharge } from "@/features/investor/expenses";
import { requirePermission } from "@/lib/auth/staff";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadExpenseOwners } from "./owner-charge-queries";

export type OwnerChargeState = { ok?: boolean; error?: "invalid" | "failed" | "status" | "amount" | "charged" | "owner" };

const chargeErrors = { invalid: "invalid", duplicate: "charged", owner: "owner", failed: "failed" } as const;

export async function chargeOwner(_: OwnerChargeState, form: FormData): Promise<OwnerChargeState> {
  const session = await requirePermission("investor.finance");
  const parsed = z
    .object({ id: z.uuid(), amount: z.number().positive().max(1_000_000), memo: z.string().trim().min(2).max(200) })
    .safeParse({ id: form.get("id"), amount: Number(String(form.get("amount") ?? "").replace(/[,$\s]/g, "")), memo: form.get("memo") });
  if (!parsed.success) return { error: "invalid" };
  const { data: expense, error } = await createAdminClient().from("expenses").select("id, spent_on, vehicle_id, amount_cents, voided_at").eq("id", parsed.data.id).maybeSingle();
  if (error) return { error: "failed" };
  if (!expense || expense.voided_at) return { error: "status" };
  const owner = (await loadExpenseOwners([expense], zonedParts(new Date(), "America/Los_Angeles").date)).get(expense.id);
  if (!owner) return { error: "owner" };
  if (owner.chargedCents !== 0) return { error: "charged" };
  const amountCents = Math.round(parsed.data.amount * 100);
  if (amountCents > expense.amount_cents) return { error: "amount" };
  const charged = await chargeExpenseToOwner({ investorId: owner.investorId, vehicleId: expense.vehicle_id, amountCents, memo: parsed.data.memo, expenseId: expense.id, actor: { userId: session.userId, displayName: session.displayName } });
  if (!charged.ok) return { error: chargeErrors[charged.error] };
  revalidatePath("/ops/finance", "layout");
  return { ok: true };
}

export async function releaseOwner(_: OwnerChargeState, form: FormData): Promise<OwnerChargeState> {
  const session = await requirePermission("investor.finance");
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success) return { error: "invalid" };
  const released = await reverseExpenseCharge({ expenseId: id.data, actor: { userId: session.userId, displayName: session.displayName } });
  revalidatePath("/ops/finance", "layout");
  return released.ok ? { ok: true } : { error: "failed" };
}
