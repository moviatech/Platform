export type ChargeEntry = { investor_id: string; amount_cents: number; metadata: Record<string, unknown> | null };
export type OwnerCharge = { investorId: string; cents: number };

export const chargedExpenseId = (entry: Pick<ChargeEntry, "metadata">) => (entry.metadata?.source === "expense" && typeof entry.metadata.expenseId === "string" ? entry.metadata.expenseId : null);

export function ownerCharges(entries: ChargeEntry[]): Map<string, OwnerCharge> {
  const out = new Map<string, OwnerCharge>();
  for (const entry of entries) {
    const expenseId = chargedExpenseId(entry);
    if (expenseId) out.set(expenseId, { investorId: entry.investor_id, cents: (out.get(expenseId)?.cents ?? 0) - entry.amount_cents });
  }
  for (const [expenseId, charge] of out) if (charge.cents === 0) out.delete(expenseId);
  return out;
}
