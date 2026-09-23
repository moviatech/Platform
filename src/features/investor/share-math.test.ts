import { describe, expect, it } from "vitest";
import { attributedFee, backfillQuote, computeShare, coveringAllocation, excessSupplement, feeTrueUp, isCardPaid, isExcessCardPaid, lateDiscountCents, refundCut, shareOf } from "./share-math";

const fee = { feeBps: 290, feeFixedCents: 30 };
const rent = (cents: number) => ({ type: "RENTAL", code: "rental.daily", amount_cents: cents });
const unlimited = (cents: number) => ({ type: "ADD_ON", code: "addon.unlimitedMiles", amount_cents: cents });
const excess = (cents: number) => ({ type: "ADDITIONAL", code: "fee.excess_mileage", amount_cents: cents });

describe("computeShare", () => {
  it("takes the card fee off rent before the split", () => {
    const base = computeShare({ lines: [rent(30000)], cardPaid: true, excessCollected: true, ...fee });
    expect(base).toEqual({ rule: 2, rentalCents: 30000, unlimitedCents: 0, discountCents: 0, excessCents: 0, excessPendingCents: 0, grossCents: 30000, feeCents: 900, baseCents: 29100 });
    expect(shareOf(base.baseCents, 6000, 10000)).toBe(17460);
  });

  it("shares the unlimited mileage pack", () => {
    const base = computeShare({ lines: [rent(30000), unlimited(15000), { type: "PROTECTION", code: "protection.cdw", amount_cents: 21000 }, { type: "TAX", code: "tax.sales", amount_cents: 4000 }], cardPaid: true, excessCollected: true, ...fee });
    expect([base.grossCents, base.feeCents, base.baseCents]).toEqual([45000, 1335, 43665]);
    expect(shareOf(base.baseCents, 6000, 10000)).toBe(26199);
  });

  it("shares collected excess mileage", () => {
    const base = computeShare({ lines: [rent(30000), unlimited(15000), excess(4000), { type: "ADDITIONAL", code: "fee.late_hours", amount_cents: 5000 }], cardPaid: true, excessCollected: true, ...fee });
    expect([base.excessCents, base.grossCents, base.feeCents, base.baseCents]).toEqual([4000, 49000, 1481, 47519]);
    expect(shareOf(base.baseCents, 6000, 10000)).toBe(28511);
  });

  it("takes a separate card fee only on the part paid by card", () => {
    const lines = [rent(30000), excess(4000)];
    const rentCash = computeShare({ lines, cardPaid: false, excessCardPaid: true, excessCollected: true, ...fee });
    expect([rentCash.grossCents, rentCash.feeCents]).toEqual([34000, 146]);
    const excessCash = computeShare({ lines, cardPaid: true, excessCardPaid: false, excessCollected: true, ...fee });
    expect([excessCash.grossCents, excessCash.feeCents]).toEqual([34000, 900]);
  });

  it("holds back excess mileage that was not collected", () => {
    const base = computeShare({ lines: [rent(30000), excess(4000)], cardPaid: true, excessCollected: false, ...fee });
    expect([base.excessCents, base.excessPendingCents, base.grossCents, base.feeCents]).toEqual([0, 4000, 30000, 900]);
  });

  it("charges no fee when nothing was paid by card", () => {
    const base = computeShare({ lines: [rent(30000), unlimited(15000)], cardPaid: false, excessCollected: true, ...fee });
    expect([base.grossCents, base.feeCents, base.baseCents]).toEqual([45000, 0, 45000]);
  });

  it("spreads discounts over rent and the unlimited pack", () => {
    const base = computeShare({
      lines: [rent(60000), unlimited(30000), { type: "FEE", code: "fee.delivery", amount_cents: 30000 }, { type: "DISCOUNT", code: "discount.paynow", amount_cents: -12000 }, { type: "DISCOUNT", code: "discount.coupon", amount_cents: -5000 }, { type: "DISCOUNT", code: "discount.coupon_company", amount_cents: -7000 }],
      cardPaid: false,
      excessCollected: true,
      ...fee,
    });
    expect([base.discountCents, base.grossCents]).toEqual([14000, 76000]);
  });

  it("never lets the fee push the base below zero", () => {
    const base = computeShare({ lines: [rent(20)], cardPaid: true, excessCollected: true, ...fee });
    expect([base.grossCents, base.feeCents, base.baseCents]).toEqual([20, 20, 0]);
  });
});

describe("excessSupplement", () => {
  it("adds only the owner's part of excess mileage collected later, net of its card fee", () => {
    const lines = [rent(30000), unlimited(15000), excess(4000)];
    const top = excessSupplement({ lines, cardPaid: true, excessCardPaid: true, ...fee, revenueShareBps: 6000, shareBps: 10000 });
    expect(top).toEqual({ excessCents: 4000, grossCents: 4000, feeCents: 146, baseCents: 3854, amountCents: 2312 });
    const once = computeShare({ lines, cardPaid: true, excessCollected: false, ...fee });
    expect(shareOf(once.baseCents, 6000, 10000) + top.amountCents).toBe(28511);
    expect(excessSupplement({ lines, cardPaid: true, excessCardPaid: false, ...fee, revenueShareBps: 6000, shareBps: 10000 }).feeCents).toBe(0);
  });

  it("is zero when there is no excess mileage", () => {
    expect(excessSupplement({ lines: [rent(30000)], cardPaid: true, excessCardPaid: true, ...fee, revenueShareBps: 6000, shareBps: 10000 }).amountCents).toBe(0);
  });
});

describe("isCardPaid", () => {
  const row = { kind: "RENTAL", status: "SUCCEEDED", amount_captured_cents: 1000, stripe_payment_intent_id: "pi_1" };
  it("counts captured card payments, refunded or not", () => {
    expect(isCardPaid([row])).toBe(true);
    expect(isCardPaid([{ ...row, status: "PARTIALLY_REFUNDED" }])).toBe(true);
    expect(isCardPaid([{ ...row, status: "REFUNDED" }])).toBe(true);
    expect(isCardPaid([{ ...row, kind: "ADDITIONAL" }])).toBe(false);
    expect(isExcessCardPaid([{ ...row, kind: "ADDITIONAL" }])).toBe(true);
    expect(isExcessCardPaid([{ ...row, kind: "SECURITY_HOLD", status: "SUCCEEDED" }])).toBe(true);
    expect(isExcessCardPaid([{ ...row, kind: "ADDITIONAL", stripe_payment_intent_id: null }])).toBe(false);
    expect(isExcessCardPaid([row])).toBe(false);
  });
  it("ignores offline payments, open holds, failures and zero rows", () => {
    expect(isCardPaid([{ ...row, stripe_payment_intent_id: null }])).toBe(false);
    expect(isCardPaid([{ ...row, kind: "SECURITY_HOLD", status: "AUTHORIZED", amount_captured_cents: 0 }])).toBe(false);
    expect(isCardPaid([{ ...row, status: "FAILED" }])).toBe(false);
    expect(isCardPaid([{ ...row, amount_captured_cents: 0 }])).toBe(false);
    expect(isCardPaid([])).toBe(false);
  });
});

describe("computeShare discounts and coupons", () => {
  const without = (lines: Parameters<typeof computeShare>[0]["lines"]) => computeShare({ lines, cardPaid: false, excessCollected: false, ...fee });

  it("takes rent only and spreads discounts proportionally", () => {
    const base = without([
      { type: "RENTAL", code: "rental.daily", amount_cents: 60000 },
      { type: "FEE", code: "fee.delivery", amount_cents: 20000 },
      { type: "DISCOUNT", code: "discount.paynow", amount_cents: -8000 },
      { type: "TAX", code: "tax.sales", amount_cents: 5000 },
      { type: "ADDITIONAL", code: "fee.late", amount_cents: 9000 },
    ]);
    expect([base.rentalCents, base.discountCents, base.baseCents]).toEqual([60000, 6000, 54000]);
  });

  it("leaves the owner whole when the company pays for the coupon", () => {
    const base = without([
      { type: "RENTAL", code: "rental.daily", amount_cents: 60000 },
      { type: "PROTECTION", code: "protection.basic", amount_cents: 20000 },
      { type: "DISCOUNT", code: "discount.coupon_company", amount_cents: -6000 },
      { type: "TAX", code: "tax.sales", amount_cents: 5000 },
    ]);
    expect([base.discountCents, base.baseCents]).toEqual([0, 60000]);
  });

  it("takes a shared coupon off the rent in full", () => {
    const base = without([
      { type: "RENTAL", code: "rental.daily", amount_cents: 60000 },
      { type: "PROTECTION", code: "protection.basic", amount_cents: 20000 },
      { type: "DISCOUNT", code: "discount.coupon", amount_cents: -6000 },
      { type: "DISCOUNT", code: "discount.pay_now", amount_cents: -1480 },
      { type: "TAX", code: "tax.sales", amount_cents: 5000 },
    ]);
    expect([base.discountCents, base.baseCents]).toEqual([7110, 52890]);
  });

  it("is zero without rent", () => {
    expect(without([{ type: "ADDITIONAL", code: "fee.late", amount_cents: 9000 }]).baseCents).toBe(0);
  });
});

describe("shareOf", () => {
  it("applies the revenue share and the ownership share", () => {
    expect(shareOf(54000, 6000, 10000)).toBe(32400);
    expect(shareOf(54000, 6000, 5000)).toBe(16200);
  });
});

describe("refundCut", () => {
  it("cuts the share by the refunded fraction of the order total", () => {
    expect(refundCut(32400, 10000, 80000)).toBe(4050);
  });

  it("never cuts more than the share", () => {
    expect(refundCut(32400, 90000, 80000)).toBe(32400);
  });

  it("is zero when nothing was refunded or the total is unknown", () => {
    expect(refundCut(32400, 0, 80000)).toBe(0);
    expect(refundCut(32400, 5000, 0)).toBe(0);
    expect(refundCut(0, 5000, 80000)).toBe(0);
  });
});

describe("backfillQuote", () => {
  const completedAt = "2026-10-01T18:00:00Z";
  const rent = { type: "RENTAL", code: "rental.daily", amount_cents: 100000, created_at: "2026-09-25T18:00:00Z" };
  const tax = { type: "TAX", code: "tax.sales", amount_cents: 8000, created_at: "2026-09-25T18:00:00Z" };
  const quote = (lines: Array<typeof rent>, refundedCents: number, totalCents: number) => backfillQuote({ lines, completedAt, refundedCents, totalCents, revenueShareBps: 6000, shareBps: 10000, cardPaid: false, excessCollected: true, ...fee });

  it("takes the card fee before the split on a card-paid order", () => {
    const result = backfillQuote({ lines: [rent, tax], completedAt, refundedCents: 0, totalCents: 108000, revenueShareBps: 6000, shareBps: 10000, cardPaid: true, excessCollected: true, ...fee });
    expect([result.base.feeCents, result.base.baseCents, result.netCents]).toEqual([2930, 97070, 58242]);
  });

  it("pays the plain share when nothing was refunded", () => {
    expect(quote([rent, tax], 0, 108000).netCents).toBe(60000);
  });

  it("cuts the share for a refund made after the return", () => {
    const result = quote([rent, tax], 21600, 108000);
    expect(result.cutCents).toBe(12000);
    expect(result.netCents).toBe(48000);
  });

  it("does not count a discount added after the return twice when it was refunded", () => {
    const discount = { type: "DISCOUNT", code: "manual.discount", amount_cents: -20000, created_at: "2026-10-03T18:00:00Z" };
    expect(lateDiscountCents([rent, tax, discount], completedAt)).toBe(20000);
    const result = quote([rent, tax, discount], 20000, 88000);
    expect(result.shareCents).toBe(48000);
    expect(result.cutCents).toBe(0);
    expect(result.netCents).toBe(48000);
  });

  it("still cuts for the part of a refund beyond the later discount", () => {
    const discount = { type: "DISCOUNT", code: "manual.discount", amount_cents: -20000, created_at: "2026-10-03T18:00:00Z" };
    const result = quote([rent, tax, discount], 31000, 88000);
    expect(result.refundCents).toBe(11000);
    expect(result.cutCents).toBe(6000);
  });

  it("treats a discount from before the return as part of the price only", () => {
    const discount = { type: "DISCOUNT", code: "discount.paynow", amount_cents: -20000, created_at: "2026-09-25T18:00:00Z" };
    expect(lateDiscountCents([rent, tax, discount], completedAt)).toBe(0);
    expect(quote([rent, tax, discount], 8800, 88000).cutCents).toBe(4800);
  });
});

describe("coveringAllocation", () => {
  const spans = [
    { id: "old", effective_from: "2026-06-01", effective_to: "2026-08-31" },
    { id: "new", effective_from: "2026-09-10", effective_to: null },
  ];

  it("finds the allocation whose period holds the date", () => {
    expect(coveringAllocation(spans, "2026-07-15")?.id).toBe("old");
    expect(coveringAllocation(spans, "2026-09-10")?.id).toBe("new");
    expect(coveringAllocation(spans, "2026-12-01")?.id).toBe("new");
  });

  it("returns nothing in a gap or before the first period", () => {
    expect(coveringAllocation(spans, "2026-09-05")).toBeNull();
    expect(coveringAllocation(spans, "2026-05-31")).toBeNull();
  });

  it("includes the last day of an ended period", () => {
    expect(coveringAllocation(spans, "2026-08-31")?.id).toBe("old");
  });

  it("prefers the later start when periods overlap", () => {
    const overlapping = [...spans, { id: "late", effective_from: "2026-08-20", effective_to: null }];
    expect(coveringAllocation(overlapping, "2026-08-25")?.id).toBe("late");
  });
});

describe("feeTrueUp", () => {
  const base = { baseCents: 38810, formulaFeeCents: 1190, feeBps: 290, feeFixedCents: 30, revenueShareBps: 6000, shareBps: 10000, postedCents: 0, extra: { charges: [], shareableCents: 0 } };
  const rent = (charges: Array<[number, number]>, shareableCents = 40000) => ({ charges: charges.map(([amountCents, feeCents]) => ({ amountCents, feeCents })), shareableCents, perCharge: true });

  it("posts nothing when Stripe charged the standard rate", () => {
    expect(feeTrueUp({ ...base, rent: rent([[50000, 1480]]) })).toMatchObject({ actualFeeCents: 1190, diffCents: 0, amountCents: 0 });
  });

  it("takes the extra off when Stripe charged more, for example a foreign card", () => {
    expect(feeTrueUp({ ...base, rent: rent([[50000, 2230]]) })).toMatchObject({ actualFeeCents: 1790, diffCents: 600, amountCents: -360 });
  });

  it("gives the saving back when Stripe charged less", () => {
    expect(feeTrueUp({ ...base, rent: rent([[50000, 1365]]) })).toMatchObject({ actualFeeCents: 1098, diffCents: -92, amountCents: 55 });
  });

  it("only charges the fee on the part paid by card", () => {
    expect(feeTrueUp({ ...base, rent: rent([[20000, 610]]) })).toMatchObject({ actualFeeCents: 610, diffCents: -580, amountCents: 348 });
  });

  it("counts the fixed fee of every rent charge", () => {
    expect(feeTrueUp({ ...base, rent: rent([[25000, 755], [25000, 755]]) })).toMatchObject({ actualFeeCents: 1220, diffCents: 30, amountCents: -18 });
  });

  it("only posts the difference from earlier adjustments", () => {
    expect(feeTrueUp({ ...base, rent: rent([[50000, 2230]]), postedCents: -360 }).amountCents).toBe(0);
  });

  it("does not charge excess mileage for a separate toll charge", () => {
    expect(attributedFee({ charges: [{ amountCents: 5000, feeCents: 175 }, { amountCents: 1000, feeCents: 59 }], shareableCents: 4000 }, 290, 30)).toBe(146);
  });

  it("never charges more than Stripe took", () => {
    expect(attributedFee({ charges: [{ amountCents: 500, feeCents: 29 }], shareableCents: 500, perCharge: true }, 270, 30)).toBe(29);
  });
});
