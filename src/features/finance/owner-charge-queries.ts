import "server-only";
import { coveringAllocation } from "@/features/investor/share-math";
import { createAdminClient } from "@/lib/supabase/admin";
import { chunk } from "./ledger/assemble";
import { ownerCharges, type ChargeEntry } from "./owner-charge";
import { readAll } from "./paging";

export type ExpenseOwner = { number: string; name: string; investorId: string; chargedCents: number };

type Allocation = { id: string; investor_id: string; vehicle_id: string; effective_from: string; effective_to: string | null };
type Investor = { id: string; investor_number: string; legal_name: string; house: boolean; status: string };

async function inChunks<T>(ids: string[], load: (part: string[]) => Promise<T[]>) {
  return (await Promise.all(chunk([...new Set(ids)], 100).map(load))).flat();
}

export async function loadCharges(expenseIds: string[]) {
  const supabase = createAdminClient();
  return ownerCharges(await inChunks(expenseIds, (part) => readAll<ChargeEntry>((from, to) => supabase.from("investor_ledger_entries").select("id, investor_id, amount_cents, metadata").eq("metadata->>source", "expense").in("metadata->>expenseId", part).order("created_at").order("id").range(from, to), { strict: true })));
}

export async function loadExpenseOwners(expenses: Array<{ id: string; vehicle_id: string | null; spent_on: string }>, today: string): Promise<Map<string, ExpenseOwner>> {
  const tagged = expenses.filter((row) => row.vehicle_id);
  const supabase = createAdminClient();
  const [allocations, charges] = await Promise.all([
    inChunks(tagged.map((row) => row.vehicle_id as string), (part) => readAll<Allocation>((from, to) => supabase.from("investor_allocations").select("id, investor_id, vehicle_id, effective_from, effective_to").in("vehicle_id", part).order("id").range(from, to), { strict: true })),
    loadCharges(tagged.map((row) => row.id)),
  ]);
  const investors = await inChunks([...allocations.map((row) => row.investor_id), ...[...charges.values()].map((charge) => charge.investorId)], (part) => readAll<Investor>((from, to) => supabase.from("investors").select("id, investor_number, legal_name, house, status").in("id", part).order("id").range(from, to), { strict: true }));
  const investorById = new Map(investors.map((row) => [row.id, row]));
  const out = new Map<string, ExpenseOwner>();
  for (const row of tagged) {
    const charge = charges.get(row.id);
    const spans = allocations.filter((span) => span.vehicle_id === row.vehicle_id);
    const investor = investorById.get(charge?.investorId ?? (coveringAllocation(spans, row.spent_on) ?? coveringAllocation(spans, today))?.investor_id ?? "");
    if (!investor || (!charge && (investor.house || investor.status === "CLOSED"))) continue;
    out.set(row.id, { number: investor.investor_number, name: investor.legal_name, investorId: investor.id, chargedCents: charge?.cents ?? 0 });
  }
  return out;
}
