export type ShareLine = { type: string; code: string; amount_cents: number };
export type DatedLine = ShareLine & { created_at: string };
export type AllocationSpan = { id: string; effective_from: string; effective_to: string | null };

const excluded = new Set(["TAX", "ADDITIONAL"]);

const companyCoupon = "discount.coupon_company";
const sharedCoupon = "discount.coupon";
const unlimitedCode = "addon.unlimitedMiles";
const excessCode = "fee.excess_mileage";
const cardStatuses = new Set(["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"]);

export type ShareFacts = { lines: ShareLine[]; cardPaid: boolean; excessCardPaid?: boolean; excessCollected: boolean; feeBps: number; feeFixedCents: number };
export type ShareBaseV2 = { rule: 2; rentalCents: number; unlimitedCents: number; discountCents: number; excessCents: number; excessPendingCents: number; grossCents: number; feeCents: number; baseCents: number };
export type CardPayment = { kind: string; status: string; amount_captured_cents: number; stripe_payment_intent_id: string | null };

const rentKinds = new Set(["RENTAL"]);
const extraKinds = new Set(["ADDITIONAL", "SECURITY_HOLD"]);
const paidByCard = (payments: CardPayment[], kinds: Set<string>) =>
  payments.some((payment) => kinds.has(payment.kind) && Boolean(payment.stripe_payment_intent_id) && payment.amount_captured_cents > 0 && cardStatuses.has(payment.status));

export const isExcessCardPaid = (payments: CardPayment[]) => paidByCard(payments, extraKinds);

export function isCardPaid(payments: CardPayment[]) {
  return paidByCard(payments, rentKinds);
}

export function computeShare(facts: ShareFacts): ShareBaseV2 {
  const sum = (filter: (line: ShareLine) => boolean) => facts.lines.filter(filter).reduce((total, line) => total + line.amount_cents, 0);
  const rentalCents = sum((line) => line.type === "RENTAL");
  const unlimitedCents = Math.max(0, sum((line) => line.code === unlimitedCode && line.type !== "TAX"));
  const shared = rentalCents + unlimitedCents;
  const positive = sum((line) => line.amount_cents > 0 && !excluded.has(line.type));
  const discounts = -sum((line) => line.amount_cents < 0 && !excluded.has(line.type) && line.code !== companyCoupon && line.code !== sharedCoupon);
  const couponCents = -sum((line) => line.amount_cents < 0 && line.code === sharedCoupon);
  const spread = positive > 0 ? Math.round((discounts * shared) / positive) : 0;
  const discountCents = Math.max(0, Math.min(shared, spread + couponCents));
  const excessTotal = Math.max(0, sum((line) => line.code === excessCode));
  const excessCents = facts.excessCollected ? excessTotal : 0;
  const rentCents = Math.max(0, shared - discountCents);
  const grossCents = rentCents + excessCents;
  const feeOn = (cents: number, card: boolean) => (card && cents > 0 ? Math.min(cents, Math.round((cents * facts.feeBps) / 10000) + facts.feeFixedCents) : 0);
  const feeCents = feeOn(rentCents, facts.cardPaid) + feeOn(excessCents, facts.excessCardPaid ?? facts.cardPaid);
  return { rule: 2, rentalCents, unlimitedCents, discountCents, excessCents, excessPendingCents: excessTotal - excessCents, grossCents, feeCents, baseCents: grossCents - feeCents };
}

export const shareOf = (baseCents: number, revenueShareBps: number, shareBps: number) => Math.round((((baseCents * revenueShareBps) / 10000) * shareBps) / 10000);

export function refundCut(shareCents: number, refundCents: number, totalCents: number) {
  if (shareCents <= 0 || refundCents <= 0 || totalCents <= 0) return 0;
  return Math.round(shareCents * Math.min(1, refundCents / totalCents));
}

export function lateDiscountCents(lines: DatedLine[], completedAt: string) {
  const completed = Date.parse(completedAt);
  return lines.filter((line) => line.amount_cents < 0 && !excluded.has(line.type) && line.code !== companyCoupon && Date.parse(line.created_at) > completed).reduce((sum, line) => sum - line.amount_cents, 0);
}

export type ShareRates = { cardPaid: boolean; excessCardPaid?: boolean; excessCollected: boolean; feeBps: number; feeFixedCents: number };

export function backfillQuote(input: { lines: DatedLine[]; completedAt: string; refundedCents: number; totalCents: number; revenueShareBps: number; shareBps: number } & ShareRates) {
  const base = computeShare({ lines: input.lines, cardPaid: input.cardPaid, excessCardPaid: input.excessCardPaid, excessCollected: input.excessCollected, feeBps: input.feeBps, feeFixedCents: input.feeFixedCents });
  const shareCents = shareOf(base.baseCents, input.revenueShareBps, input.shareBps);
  const refundCents = Math.max(0, input.refundedCents - lateDiscountCents(input.lines, input.completedAt));
  const cutCents = refundCut(shareCents, refundCents, input.totalCents);
  return { base, shareCents, refundCents, cutCents, netCents: shareCents - cutCents };
}

export function excessSupplement(input: { lines: ShareLine[]; cardPaid: boolean; excessCardPaid: boolean; feeBps: number; feeFixedCents: number; revenueShareBps: number; shareBps: number }) {
  const before = computeShare({ ...input, excessCollected: false });
  const after = computeShare({ ...input, excessCollected: true });
  return {
    excessCents: after.excessCents,
    grossCents: after.grossCents - before.grossCents,
    feeCents: after.feeCents - before.feeCents,
    baseCents: after.baseCents - before.baseCents,
    amountCents: shareOf(after.baseCents, input.revenueShareBps, input.shareBps) - shareOf(before.baseCents, input.revenueShareBps, input.shareBps),
  };
}

export type FeeCharge = { amountCents: number; feeCents: number };
export type FeeGroup = { charges: FeeCharge[]; shareableCents: number; perCharge?: boolean };

export function attributedFee(group: FeeGroup, feeBps: number, feeFixedCents: number) {
  const amount = group.charges.reduce((sum, charge) => sum + charge.amountCents, 0);
  const shareable = Math.min(group.shareableCents, amount);
  if (shareable <= 0) return 0;
  const actual = group.charges.reduce((sum, charge) => sum + charge.feeCents, 0);
  const standard = group.charges.reduce((sum, charge) => sum + Math.round((charge.amountCents * feeBps) / 10000) + feeFixedCents, 0);
  const variable = actual === standard ? (shareable * feeBps) / 10000 : (Math.max(0, actual - feeFixedCents * group.charges.length) * shareable) / amount;
  return Math.min(shareable, actual, Math.round(variable) + feeFixedCents * (group.perCharge ? group.charges.length : 1));
}

export function feeTrueUp(input: { baseCents: number; formulaFeeCents: number; rent: FeeGroup; extra: FeeGroup; feeBps: number; feeFixedCents: number; revenueShareBps: number; shareBps: number; postedCents: number }) {
  const actualFeeCents = attributedFee(input.rent, input.feeBps, input.feeFixedCents) + attributedFee(input.extra, input.feeBps, input.feeFixedCents);
  const diffCents = actualFeeCents - input.formulaFeeCents;
  const targetCents = diffCents === 0 ? 0 : shareOf(Math.max(0, input.baseCents - diffCents), input.revenueShareBps, input.shareBps) - shareOf(input.baseCents, input.revenueShareBps, input.shareBps);
  return { actualFeeCents, diffCents, targetCents, amountCents: targetCents - input.postedCents };
}

export function coveringAllocation<T extends AllocationSpan>(spans: T[], onDate: string): T | null {
  const covering = spans.filter((span) => span.effective_from <= onDate && (span.effective_to === null || span.effective_to >= onDate));
  return covering.sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0] ?? null;
}
