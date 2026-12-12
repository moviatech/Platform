import "server-only";
import { zonedParts } from "@/features/booking/time";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadOrderDues } from "@/features/payments/service";
import { getStripe, stripeConfigured } from "@/lib/stripe";
import { formatMoney } from "@/lib/utils/format";
import type { Allocation } from "./contributions";
import { businessDaysAfter, LedgerError, postEntries, type EntryInput } from "./ledger";
import { notifyInvestorEvent } from "./notify";
import { loadInvestorSettings } from "./settings";
import { backfillQuote, coveringAllocation, excessSupplement, feeTrueUp, isCardPaid, isExcessCardPaid, type AllocationSpan, type CardPayment, type DatedLine } from "./share-math";

const zone = "America/Los_Angeles";

export const backfillBatch = 20;

type Completion = { completed_at: string | null; actual_return_at: string | null; return_at: string };

const completionOf = (reservation: Completion) => reservation.completed_at ?? reservation.actual_return_at ?? reservation.return_at;

function chunks<T>(items: T[], size = 50) {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

export async function findAllocationForVehicle(vehicleId: string, onDate: string): Promise<Allocation | null> {
  const { data } = await createAdminClient()
    .from("investor_allocations")
    .select("id, investor_id, vehicle_id, contribution_id, source, compensation, share_bps, revenue_share_bps, cost_basis_cents, effective_from, effective_to, status, exit_note, created_at")
    .eq("vehicle_id", vehicleId)
    .lte("effective_from", onDate)
    .or(`effective_to.is.null,effective_to.gte.${onDate}`)
    .order("effective_from", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as unknown as Allocation | null) ?? null;
}

async function refundsAfterCompletion(completions: Map<string, string>): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const supabase = createAdminClient();
  for (const ids of chunks([...completions.keys()])) {
    const { data: payments } = await supabase.from("payments").select("id, reservation_id, amount_refunded_cents").in("reservation_id", ids).eq("kind", "RENTAL").gt("amount_refunded_cents", 0);
    const paid = (payments ?? []) as Array<{ id: string; reservation_id: string; amount_refunded_cents: number }>;
    if (!paid.length) continue;
    const { data: refunds } = await supabase.from("refunds").select("payment_id, amount_cents, created_at").in("payment_id", paid.map((payment) => payment.id)).eq("status", "SUCCEEDED");
    for (const payment of paid) {
      const completedAt = Date.parse(completions.get(payment.reservation_id) as string);
      const earlier = (refunds ?? []).filter((refund) => refund.payment_id === payment.id && Date.parse(refund.created_at) < completedAt).reduce((sum, refund) => sum + refund.amount_cents, 0);
      result.set(payment.reservation_id, (result.get(payment.reservation_id) ?? 0) + Math.max(0, payment.amount_refunded_cents - earlier));
    }
  }
  return result;
}

async function sharedReservations(reservationIds: string[], allocationId: string): Promise<Set<string>> {
  const taken = new Set<string>();
  const supabase = createAdminClient();
  for (const ids of chunks(reservationIds)) {
    const { data: shares } = await supabase.from("investor_ledger_entries").select("id, reservation_id, allocation_id").in("reservation_id", ids).eq("type", "RENTAL_SHARE");
    const rows = (shares ?? []) as Array<{ id: string; reservation_id: string; allocation_id: string | null }>;
    if (!rows.length) continue;
    const { data: reversals } = await supabase.from("investor_ledger_entries").select("reversal_of").in("reversal_of", rows.map((row) => row.id));
    const reversed = new Set((reversals ?? []).map((row) => row.reversal_of as string));
    for (const row of rows) if (row.allocation_id === allocationId || !reversed.has(row.id)) taken.add(row.reservation_id);
  }
  return taken;
}

type CardFlags = { cardPaid: boolean; excessCardPaid: boolean };

async function cardFlags(reservationIds: string[]): Promise<Map<string, CardFlags>> {
  const flags = new Map<string, CardFlags>();
  const supabase = createAdminClient();
  for (const ids of chunks(reservationIds)) {
    const { data } = await supabase.from("payments").select("reservation_id, kind, status, amount_captured_cents, stripe_payment_intent_id").in("reservation_id", ids);
    const rows = (data ?? []) as Array<CardPayment & { reservation_id: string }>;
    for (const id of ids) {
      const own = rows.filter((row) => row.reservation_id === id);
      flags.set(id, { cardPaid: isCardPaid(own), excessCardPaid: isExcessCardPaid(own) });
    }
  }
  return flags;
}

const noCard: CardFlags = { cardPaid: false, excessCardPaid: false };

const extrasSettled = async (reservationId: string) => (await loadOrderDues(reservationId))?.extrasDueCents === 0;

export type ShareResult = { posted: boolean; reason?: string; amountCents?: number; netCents?: number };

export async function postRentalShare(reservationId: string, options: { allocationId?: string; createdBy?: string | null; pastOrder?: boolean } = {}): Promise<ShareResult> {
  const supabase = createAdminClient();
  const backfill = Boolean(options.allocationId);
  const { data: reservation } = await supabase.from("reservations").select("id, number, status, assigned_vehicle_id, total_cents, completed_at, actual_return_at, return_at").eq("id", reservationId).maybeSingle();
  if (!reservation || reservation.status !== "COMPLETED" || !reservation.assigned_vehicle_id) return { posted: false, reason: "not_completed" };
  const completedAt = completionOf(reservation);
  const onDate = zonedParts(completedAt, zone).date;
  const allocation = await findAllocationForVehicle(reservation.assigned_vehicle_id, onDate);
  if (!allocation) return { posted: false, reason: "no_allocation" };
  if (options.allocationId && allocation.id !== options.allocationId) return { posted: false, reason: "other_allocation" };
  if (allocation.compensation === "PER_MILE") return { posted: false, reason: "per_mile" };
  if ((await sharedReservations([reservationId], allocation.id)).has(reservationId)) return { posted: false, reason: "duplicate" };
  const { data: lines } = await supabase.from("reservation_line_items").select("type, code, amount_cents, created_at").eq("reservation_id", reservationId);
  const refundedCents = backfill ? ((await refundsAfterCompletion(new Map([[reservationId, completedAt]]))).get(reservationId) ?? 0) : 0;
  const settings = await loadInvestorSettings();
  const { cardPaid, excessCardPaid } = (await cardFlags([reservationId])).get(reservationId) ?? noCard;
  const excessCollected = backfill || Boolean(options.pastOrder) || (await extrasSettled(reservationId));
  const rates = { cardPaid, excessCardPaid, excessCollected, feeBps: settings.cardFeeBps, feeFixedCents: settings.cardFeeFixedCents };
  const { base, shareCents: amountCents, refundCents, cutCents } = backfillQuote({ lines: (lines ?? []) as DatedLine[], completedAt, refundedCents, totalCents: reservation.total_cents ?? 0, revenueShareBps: allocation.revenue_share_bps, shareBps: allocation.share_bps, ...rates });
  if (amountCents - cutCents <= 0) return { posted: false, reason: "zero" };
  const settlesAt = businessDaysAfter(new Date(completedAt), settings.settlementBusinessDays).toISOString();
  const shared = { bucket: "PENDING" as const, settlesAt, reservationId, vehicleId: reservation.assigned_vehicle_id, allocationId: allocation.id, createdBy: options.createdBy ?? null };
  const entries: EntryInput[] = [
    {
      ...shared,
      type: "RENTAL_SHARE",
      amountCents,
      memo: reservation.number,
      metadata: { ...base, cardPaid, excessCardPaid, feeBps: rates.feeBps, feeFixedCents: rates.feeFixedCents, totalCents: reservation.total_cents, revenueShareBps: allocation.revenue_share_bps, shareBps: allocation.share_bps, completedAt, ...(backfill ? { backfill: true } : {}) },
    },
  ];
  if (cutCents > 0) entries.push({ ...shared, type: "ADJUSTMENT", amountCents: -cutCents, memo: `Refund ${reservation.number} ${formatMoney(refundCents)}`, metadata: { refundCents, source: "refund", backfill: true } });
  let posted: string[] = [];
  try {
    posted = await postEntries(allocation.investor_id, entries);
  } catch (cause) {
    if (cause instanceof LedgerError && /investor_ledger_rental_share_idx|duplicate/.test(cause.message)) return { posted: false, reason: "duplicate" };
    throw cause;
  }
  await audit({ actorUserId: options.createdBy ?? undefined, actorType: options.createdBy ? "STAFF" : "SYSTEM", action: "investor.share_posted", entityType: "reservation", entityId: reservationId, metadata: { investorId: allocation.investor_id, allocationId: allocation.id, amountCents, ...base, ...(backfill ? { backfill: true, refundCents, cutCents } : {}) } });
  if (!backfill) await notifyInvestorEvent(allocation.investor_id, "share_posted", { amount: formatMoney(amountCents), number: reservation.number }, `/assets/${allocation.id}`, { email: false, dedupeKey: `share_posted:${reservationId}`, entryIds: posted });
  return { posted: true, amountCents, netCents: amountCents - cutCents };
}

export type BackfillRow = { reservationId: string; number: string; date: string; amountCents: number };

export async function listBackfillRows(allocation: Pick<Allocation, "id" | "vehicle_id" | "compensation" | "share_bps" | "revenue_share_bps">): Promise<BackfillRow[]> {
  if (allocation.compensation !== "REVENUE_SHARE") return [];
  const supabase = createAdminClient();
  const [{ data: spans }, { data: reservations }] = await Promise.all([
    supabase.from("investor_allocations").select("id, effective_from, effective_to").eq("vehicle_id", allocation.vehicle_id),
    supabase.from("reservations").select("id, number, total_cents, completed_at, actual_return_at, return_at").eq("assigned_vehicle_id", allocation.vehicle_id).eq("status", "COMPLETED").order("completed_at", { ascending: false }).limit(1000),
  ]);
  const due = ((reservations ?? []) as Array<Completion & { id: string; number: string; total_cents: number | null }>)
    .map((reservation) => ({ ...reservation, completedAt: completionOf(reservation) }))
    .map((reservation) => ({ ...reservation, date: zonedParts(reservation.completedAt, zone).date }))
    .filter((reservation) => coveringAllocation((spans ?? []) as AllocationSpan[], reservation.date)?.id === allocation.id);
  if (!due.length) return [];
  const posted = await sharedReservations(due.map((reservation) => reservation.id), allocation.id);
  const open = due.filter((reservation) => !posted.has(reservation.id));
  if (!open.length) return [];
  const lines = new Map<string, DatedLine[]>();
  for (const ids of chunks(open.map((reservation) => reservation.id))) {
    const { data: items } = await supabase.from("reservation_line_items").select("reservation_id, type, code, amount_cents, created_at").in("reservation_id", ids);
    for (const item of (items ?? []) as Array<DatedLine & { reservation_id: string }>) lines.set(item.reservation_id, [...(lines.get(item.reservation_id) ?? []), item]);
  }
  const refunds = await refundsAfterCompletion(new Map(open.map((reservation) => [reservation.id, reservation.completedAt])));
  const [settings, cards] = await Promise.all([loadInvestorSettings(), cardFlags(open.map((reservation) => reservation.id))]);
  return open
    .map((reservation) => {
      const quote = backfillQuote({ lines: lines.get(reservation.id) ?? [], completedAt: reservation.completedAt, refundedCents: refunds.get(reservation.id) ?? 0, totalCents: reservation.total_cents ?? 0, revenueShareBps: allocation.revenue_share_bps, shareBps: allocation.share_bps, ...(cards.get(reservation.id) ?? noCard), excessCollected: true, feeBps: settings.cardFeeBps, feeFixedCents: settings.cardFeeFixedCents });
      return { reservationId: reservation.id, number: reservation.number, date: reservation.date, completedAt: reservation.completedAt, amountCents: quote.netCents };
    })
    .filter((row) => row.amountCents > 0)
    .sort((a, b) => Date.parse(a.completedAt) - Date.parse(b.completedAt))
    .map(({ reservationId, number, date, amountCents }) => ({ reservationId, number, date, amountCents }));
}

type PendingShare = { id: string; investor_id: string; reservation_id: string; vehicle_id: string | null; allocation_id: string; memo: string | null; metadata: Record<string, unknown> };

type FeeShare = PendingShare & { settles_at: string | null };
type FeeAdjustment = { id: string; reservation_id: string; allocation_id: string; amount_cents: number; metadata: Record<string, unknown> };
type FeePayment = CardPayment & { id: string; reservation_id: string; stripe_fee_cents: number | null };

const rentFeeKinds = new Set(["RENTAL"]);
const extraFeeKinds = new Set(["ADDITIONAL", "SECURITY_HOLD"]);
const settledCard = new Set(["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"]);

async function stripeFeeOf(paymentIntentId: string) {
  try {
    const intent = await getStripe().paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge.balance_transaction"] });
    const charge = typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null;
    const txn = charge && typeof charge.balance_transaction === "object" && charge.balance_transaction ? charge.balance_transaction : null;
    return txn ? txn.fee : null;
  } catch {
    return null;
  }
}

const figure = (entry: { metadata: Record<string, unknown> } | undefined, key: string) => Number(entry?.metadata[key] ?? 0) || 0;

export async function postFeeTrueUps({ stripeLookups = 25, only }: { stripeLookups?: number; only?: string[] } = {}) {
  if (!stripeConfigured()) return { checked: 0, fees: 0, posted: 0 };
  const supabase = createAdminClient();
  const since = new Date(Date.now() - 60 * 86400000).toISOString();
  let query = supabase
    .from("investor_ledger_entries")
    .select("id, investor_id, reservation_id, vehicle_id, allocation_id, memo, settles_at, metadata")
    .eq("type", "RENTAL_SHARE")
    .is("reversal_of", null)
    .eq("metadata->>rule", "2")
    .gte("created_at", since);
  if (only) query = query.in("reservation_id", only);
  const { data } = await query.order("created_at", { ascending: false }).limit(300);
  const shares = ((data ?? []) as FeeShare[]).filter((row) => row.reservation_id && row.allocation_id);
  if (!shares.length) return { checked: 0, fees: 0, posted: 0 };
  const adjustments: FeeAdjustment[] = [];
  const payments: FeePayment[] = [];
  for (const ids of chunks([...new Set(shares.map((row) => row.reservation_id))])) {
    const [{ data: found }, { data: paid }] = await Promise.all([
      supabase.from("investor_ledger_entries").select("id, reservation_id, allocation_id, amount_cents, metadata").eq("type", "ADJUSTMENT").is("reversal_of", null).in("metadata->>source", ["share_supplement", "fee_true_up"]).in("reservation_id", ids),
      supabase.from("payments").select("id, reservation_id, kind, status, amount_captured_cents, stripe_payment_intent_id, stripe_fee_cents").in("reservation_id", ids),
    ]);
    adjustments.push(...((found ?? []) as FeeAdjustment[]));
    payments.push(...((paid ?? []) as FeePayment[]));
  }
  const reversed = new Set<string>();
  for (const ids of chunks([...shares.map((row) => row.id), ...adjustments.map((row) => row.id)])) {
    const { data: rows } = await supabase.from("investor_ledger_entries").select("reversal_of").in("reversal_of", ids);
    for (const row of rows ?? []) reversed.add(row.reversal_of as string);
  }
  const settings = await loadInvestorSettings();
  let lookups = 0;
  let fees = 0;
  let posted = 0;
  for (const share of shares) {
    if (reversed.has(share.id)) continue;
    const revenueShareBps = figure(share, "revenueShareBps");
    const shareBps = figure(share, "shareBps");
    if (!revenueShareBps || !shareBps) continue;
    const related = adjustments.filter((row) => row.reservation_id === share.reservation_id && row.allocation_id === share.allocation_id);
    const supplement = related.find((row) => row.metadata.source === "share_supplement" && !reversed.has(row.id));
    const rounds = related.filter((row) => row.metadata.source === "fee_true_up");
    const active = rounds.filter((row) => !reversed.has(row.id));
    const cards = payments.filter((row) => row.reservation_id === share.reservation_id && Boolean(row.stripe_payment_intent_id) && row.amount_captured_cents > 0 && settledCard.has(row.status) && (rentFeeKinds.has(row.kind) || extraFeeKinds.has(row.kind)));
    let waiting = false;
    for (const card of cards) {
      if (card.stripe_fee_cents !== null) continue;
      if (lookups >= stripeLookups) {
        waiting = true;
        continue;
      }
      lookups += 1;
      const fee = await stripeFeeOf(card.stripe_payment_intent_id as string);
      if (fee === null) {
        waiting = true;
        continue;
      }
      await supabase.from("payments").update({ stripe_fee_cents: fee }).eq("id", card.id);
      card.stripe_fee_cents = fee;
      fees += 1;
    }
    if (waiting) continue;
    const charges = (kinds: Set<string>) => cards.filter((row) => kinds.has(row.kind)).map((row) => ({ amountCents: row.amount_captured_cents, feeCents: row.stripe_fee_cents ?? 0 }));
    const feeBps = Number(share.metadata.feeBps ?? settings.cardFeeBps);
    const feeFixedCents = Number(share.metadata.feeFixedCents ?? settings.cardFeeFixedCents);
    const formulaFeeCents = figure(share, "feeCents") + figure(supplement, "feeCents");
    const postedCents = active.reduce((sum, row) => sum + row.amount_cents, 0);
    const quote = feeTrueUp({
      baseCents: figure(share, "baseCents") + figure(supplement, "baseCents"),
      formulaFeeCents,
      rent: { charges: charges(rentFeeKinds), shareableCents: figure(share, "grossCents") - figure(share, "excessCents"), perCharge: true },
      extra: { charges: charges(extraFeeKinds), shareableCents: figure(share, "excessCents") + figure(supplement, "excessCents") },
      feeBps,
      feeFixedCents,
      revenueShareBps,
      shareBps,
      postedCents,
    });
    if (quote.amountCents === 0) continue;
    const feeDiffCents = quote.diffCents - active.reduce((sum, row) => sum + figure(row, "feeDiffCents"), 0);
    const settlesAt = share.settles_at && Date.parse(share.settles_at) > Date.now() ? share.settles_at : businessDaysAfter(new Date(), settings.settlementBusinessDays).toISOString();
    try {
      await postEntries(share.investor_id, [
        {
          type: "ADJUSTMENT",
          bucket: "PENDING",
          amountCents: quote.amountCents,
          settlesAt,
          reservationId: share.reservation_id,
          vehicleId: share.vehicle_id,
          allocationId: share.allocation_id,
          memo: `Card fee ${share.memo ?? ""}`.trim(),
          metadata: { source: "fee_true_up", round: String(rounds.length + 1), shareEntryId: share.id, actualFeeCents: quote.actualFeeCents, formulaFeeCents, feeDiffCents, totalDiffCents: quote.diffCents, revenueShareBps, shareBps },
        },
      ]);
      posted += 1;
      await audit({ actorType: "SYSTEM", action: "investor.fee_true_up", entityType: "reservation", entityId: share.reservation_id, metadata: { investorId: share.investor_id, allocationId: share.allocation_id, amountCents: quote.amountCents, actualFeeCents: quote.actualFeeCents, formulaFeeCents } });
    } catch (cause) {
      if (cause instanceof LedgerError && /investor_ledger_fee_true_up_idx|duplicate/.test(cause.message)) continue;
      throw cause;
    }
  }
  return { checked: shares.length, fees, posted };
}

export async function postShareSupplements() {
  const supabase = createAdminClient();
  const since = new Date(Date.now() - 180 * 86400000).toISOString();
  const { data } = await supabase
    .from("investor_ledger_entries")
    .select("id, investor_id, reservation_id, vehicle_id, allocation_id, memo, metadata")
    .eq("type", "RENTAL_SHARE")
    .is("reversal_of", null)
    .gt("metadata->>excessPendingCents", "0")
    .gte("created_at", since)
    .limit(200);
  const pending = ((data ?? []) as PendingShare[]).filter((row) => row.reservation_id && row.allocation_id);
  if (!pending.length) return { checked: 0, posted: 0 };
  const ids = pending.map((row) => row.id);
  const [{ data: reversals }, { data: done }] = await Promise.all([
    supabase.from("investor_ledger_entries").select("reversal_of").in("reversal_of", ids),
    supabase.from("investor_ledger_entries").select("reservation_id, allocation_id").eq("type", "ADJUSTMENT").is("reversal_of", null).eq("metadata->>source", "share_supplement").in("reservation_id", pending.map((row) => row.reservation_id)),
  ]);
  const reversed = new Set((reversals ?? []).map((row) => row.reversal_of as string));
  const supplemented = new Set((done ?? []).map((row) => `${row.reservation_id}:${row.allocation_id}`));
  const [settings, cards] = await Promise.all([loadInvestorSettings(), cardFlags(pending.map((row) => row.reservation_id))]);
  let posted = 0;
  for (const share of pending) {
    if (reversed.has(share.id) || supplemented.has(`${share.reservation_id}:${share.allocation_id}`)) continue;
    if (!(await extrasSettled(share.reservation_id))) continue;
    const { data: lines } = await supabase.from("reservation_line_items").select("type, code, amount_cents").eq("reservation_id", share.reservation_id);
    const meta = share.metadata;
    const feeBps = Number(meta.feeBps ?? settings.cardFeeBps);
    const feeFixedCents = Number(meta.feeFixedCents ?? settings.cardFeeFixedCents);
    const revenueShareBps = Number(meta.revenueShareBps);
    const shareBps = Number(meta.shareBps);
    const cardPaid = meta.cardPaid === undefined ? Number(meta.feeCents ?? 0) > 0 : Boolean(meta.cardPaid);
    const excessCardPaid = (cards.get(share.reservation_id) ?? noCard).excessCardPaid;
    if (!revenueShareBps || !shareBps) continue;
    const top = excessSupplement({ lines: (lines ?? []) as DatedLine[], cardPaid, excessCardPaid, feeBps, feeFixedCents, revenueShareBps, shareBps });
    if (top.amountCents <= 0) continue;
    try {
      const entryIds = await postEntries(share.investor_id, [
        {
          type: "ADJUSTMENT",
          bucket: "PENDING",
          amountCents: top.amountCents,
          settlesAt: businessDaysAfter(new Date(), settings.settlementBusinessDays).toISOString(),
          reservationId: share.reservation_id,
          vehicleId: share.vehicle_id,
          allocationId: share.allocation_id,
          memo: `Excess mileage ${share.memo ?? ""}`.trim(),
          metadata: { source: "share_supplement", rule: 2, shareEntryId: share.id, excessCents: top.excessCents, grossCents: top.grossCents, feeCents: top.feeCents, baseCents: top.baseCents, cardPaid, excessCardPaid, feeBps, feeFixedCents, revenueShareBps, shareBps },
        },
      ]);
      posted += 1;
      await audit({ actorType: "SYSTEM", action: "investor.share_supplemented", entityType: "reservation", entityId: share.reservation_id, metadata: { investorId: share.investor_id, allocationId: share.allocation_id, shareEntryId: share.id, amountCents: top.amountCents, excessCents: top.excessCents, feeCents: top.feeCents } });
      await notifyInvestorEvent(share.investor_id, "share_posted", { amount: formatMoney(top.amountCents), number: share.memo ?? "" }, `/assets/${share.allocation_id}`, { email: false, dedupeKey: `share_supplement:${share.reservation_id}`, entryIds });
    } catch (cause) {
      if (cause instanceof LedgerError && /investor_ledger_share_supplement_idx|duplicate/.test(cause.message)) continue;
      throw cause;
    }
  }
  return { checked: pending.length, posted };
}

export async function settleDueShares() {
  const { data, error } = await createAdminClient().rpc("investor_settle_due");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Array<{ entry_id: string; investor_id: string; amount_cents: number; reservation_id: string | null }>;
  const byInvestor = new Map<string, number>();
  const entryIds = new Map<string, string[]>();
  for (const row of rows) {
    byInvestor.set(row.investor_id, (byInvestor.get(row.investor_id) ?? 0) + row.amount_cents);
    entryIds.set(row.investor_id, [...(entryIds.get(row.investor_id) ?? []), row.entry_id]);
  }
  for (const [investorId, amount] of byInvestor) {
    if (amount > 0) await notifyInvestorEvent(investorId, "share_settled", { amount: formatMoney(amount) }, "/funds", { entryIds: entryIds.get(investorId) });
  }
  if (rows.length) await audit({ actorType: "SYSTEM", action: "investor.shares_settled", entityType: "investor_ledger", metadata: { entries: rows.length, investors: byInvestor.size } });
  return { settled: rows.length, investors: byInvestor.size };
}
