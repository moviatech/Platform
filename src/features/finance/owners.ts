import { chargedExpenseId } from "./owner-charge";

export type OwnerEntry = { investor_id: string; type: string; bucket: string; amount_cents: number; reversal_of: string | null; metadata: Record<string, unknown> | null };
export type OwnerYear = { earningsCents: number; chargedCents: number; capitalReturnedCents: number; paidCents: number };

export const emptyYear: OwnerYear = { earningsCents: 0, chargedCents: 0, capitalReturnedCents: 0, paidCents: 0 };

const earningTypes = new Set(["RENTAL_SHARE", "MILEAGE_FEE", "ADJUSTMENT"]);

export function ownerYearTotals(entries: OwnerEntry[], originals: Map<string, string>, paid: Array<{ investor_id: string; amount_cents: number }>): Map<string, OwnerYear> {
  const result = new Map<string, OwnerYear>();
  const line = (investorId: string) => {
    if (!result.has(investorId)) result.set(investorId, { ...emptyYear });
    return result.get(investorId)!;
  };
  for (const entry of entries) {
    if (chargedExpenseId(entry)) line(entry.investor_id).chargedCents -= entry.amount_cents;
    else if (earningTypes.has(entry.type)) line(entry.investor_id).earningsCents += entry.amount_cents;
    else if (entry.type === "REVERSAL" && entry.reversal_of && earningTypes.has(originals.get(entry.reversal_of) ?? "")) line(entry.investor_id).earningsCents += entry.amount_cents;
    else if (entry.type === "CAPITAL_RETURN" && entry.bucket === "AVAILABLE") line(entry.investor_id).capitalReturnedCents += entry.amount_cents;
  }
  for (const payment of paid) line(payment.investor_id).paidCents += payment.amount_cents;
  return result;
}

export function yearBounds(year: number) {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

export const isYear = (value: unknown): value is string => typeof value === "string" && /^20\d{2}$/.test(value);
