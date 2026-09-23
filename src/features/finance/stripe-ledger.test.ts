import { describe, expect, it } from "vitest";
import { mapTransaction, ownerFeeSummary, ownTransactions, reconcile, summarizeStripe, type ShareFeeEntry } from "./stripe-ledger";

describe("mapTransaction", () => {
  it("keeps the payment intent of a charge and converts timestamps", () => {
    const row = mapTransaction({ id: "txn_1", type: "charge", reporting_category: "charge", amount: 38331, fee: 1142, net: 37189, currency: "usd", status: "available", created: 1794343069, available_on: 1794873600, source: { id: "ch_1", object: "charge", payment_intent: "pi_1" } }, true);
    expect(row).toMatchObject({ id: "txn_1", livemode: true, category: "charge", amount_cents: 38331, fee_cents: 1142, net_cents: 37189, source_id: "ch_1", payment_intent_id: "pi_1" });
    expect(row.created_at).toBe(new Date(1794343069000).toISOString());
    expect(row.available_on).toBe(new Date(1794873600000).toISOString());
  });

  it("reads the payment intent from a refund and copes with a bare source id", () => {
    expect(mapTransaction({ id: "txn_2", type: "refund", reporting_category: "refund", amount: -5000, fee: 0, net: -5000, currency: "usd", status: "available", created: 1, source: { id: "re_1", payment_intent: { id: "pi_2" }, charge: "ch_2" } }, false).payment_intent_id).toBe("pi_2");
    const bare = mapTransaction({ id: "txn_3", type: "stripe_fee", amount: -150, fee: 0, net: -150, currency: "usd", status: "available", created: 1, source: "fee_1" }, false);
    expect(bare.source_id).toBe("fee_1");
    expect(bare.payment_intent_id).toBeNull();
    expect(bare.category).toBe("stripe_fee");
  });
});

describe("ownTransactions", () => {
  it("books only the rows whose payment is known", () => {
    const raw = { type: "charge", amount: 100, fee: 0, net: 100, currency: "usd", status: "available", created: 1 };
    const rows = [mapTransaction({ ...raw, id: "txn_1", source: { id: "ch_1", payment_intent: "pi_1" } }, false), mapTransaction({ ...raw, id: "txn_2", source: { id: "ch_2", payment_intent: "pi_2" } }, false), mapTransaction({ ...raw, id: "txn_3", source: "fee_1" }, false)];
    expect(ownTransactions(rows, new Set(["pi_1"])).map((row) => row.livemode)).toEqual([true, false, false]);
  });
});

describe("summarizeStripe", () => {
  const rows = [
    { category: "charge", amount_cents: 38331, fee_cents: 1142, net_cents: 37189 },
    { category: "charge", amount_cents: 10000, fee_cents: 320, net_cents: 9680 },
    { category: "refund", amount_cents: -5000, fee_cents: 0, net_cents: -5000 },
    { category: "fee", amount_cents: -150, fee_cents: 0, net_cents: -150 },
    { category: "dispute", amount_cents: -2000, fee_cents: 1500, net_cents: -3500 },
    { category: "payout", amount_cents: -30000, fee_cents: 0, net_cents: -30000 },
  ];

  it("adds up charges, refunds, disputes, fees and payouts", () => {
    expect(summarizeStripe(rows)).toEqual({ chargesCents: 48331, refundsCents: 5000, disputesCents: 2000, feesCents: 3112, otherCents: 0, netCents: 38219, payoutsCents: 30000, count: 6 });
  });

  it("net equals charges minus refunds, disputes and fees", () => {
    const summary = summarizeStripe(rows);
    expect(summary.chargesCents - summary.refundsCents - summary.disputesCents - summary.feesCents + summary.otherCents).toBe(summary.netCents);
  });

  it("is zero for no rows", () => {
    expect(summarizeStripe([])).toEqual({ chargesCents: 0, refundsCents: 0, disputesCents: 0, feesCents: 0, otherCents: 0, netCents: 0, payoutsCents: 0, count: 0 });
  });
});

describe("reconcile", () => {
  it("matches by payment intent and reports the three kinds of difference", () => {
    const result = reconcile(
      [
        { id: "ch_1", intent: "pi_1", amountCents: 10000, createdAt: "" },
        { id: "ch_2", intent: "pi_2", amountCents: 20000, createdAt: "" },
        { id: "ch_3", intent: "pi_3", amountCents: 30000, createdAt: "" },
        { id: "ch_4", intent: null, amountCents: 4000, createdAt: "" },
      ],
      [
        { id: "a", intent: "pi_1", capturedCents: 10000, number: "MV-AAAAAA" },
        { id: "b", intent: "pi_2", capturedCents: 25000, number: "MV-BBBBBB" },
        { id: "c", intent: "pi_9", capturedCents: 9000, number: "MV-CCCCCC" },
      ],
    );
    expect(result.matched).toBe(1);
    expect(result.mismatches).toEqual([
      { kind: "MISSING_IN_SYSTEM", reference: "pi_3", stripeCents: 30000, systemCents: null, number: null },
      { kind: "MISSING_IN_SYSTEM", reference: "ch_4", stripeCents: 4000, systemCents: null, number: null },
      { kind: "AMOUNT", reference: "pi_2", stripeCents: 20000, systemCents: 25000, number: "MV-BBBBBB" },
      { kind: "MISSING_IN_STRIPE", reference: "pi_9", stripeCents: null, systemCents: 9000, number: "MV-CCCCCC" },
    ]);
  });

  it("adds up several charges on one payment intent", () => {
    expect(reconcile([{ id: "ch_1", intent: "pi_1", amountCents: 6000, createdAt: "" }, { id: "ch_2", intent: "pi_1", amountCents: 4000, createdAt: "" }], [{ id: "a", intent: "pi_1", capturedCents: 10000, number: null }])).toEqual({ matched: 1, mismatches: [] });
  });
});

describe("ownerFeeSummary", () => {
  const share = (id: string, reservation: string, at: string, metadata: Record<string, unknown> | null, extra: Partial<ShareFeeEntry> = {}): ShareFeeEntry => ({ id, type: "RENTAL_SHARE", reservation_id: reservation, investor_id: "inv1", reversal_of: null, metadata, created_at: at, ...extra });
  const entries: ShareFeeEntry[] = [
    share("a", "r1", "2026-12-05T18:00:00Z", { rule: 2, grossCents: 30000, feeCents: 900 }),
    share("b", "r1", "2027-01-03T18:00:00Z", { source: "share_supplement", rule: 2, grossCents: 4000, feeCents: 116 }, { type: "ADJUSTMENT" }),
    share("c", "r2", "2026-12-10T18:00:00Z", { rule: 2, grossCents: 10000, feeCents: 320 }),
    share("d", "r2", "2026-12-11T17:00:00Z", null, { type: "REVERSAL", reversal_of: "c" }),
    share("e", "r2", "2026-12-11T18:00:00Z", { rule: 2, grossCents: 9000, feeCents: 291 }),
    share("f", "r3", "2026-12-12T18:00:00Z", { baseCents: 20000 }),
    share("g", "r4", "2026-12-13T18:00:00Z", { rule: 2, grossCents: 5000, feeCents: 175 }, { investor_id: "house" }),
    share("h", "r5", "2026-11-30T18:00:00Z", { rule: 2, grossCents: 7000, feeCents: 233 }),
    share("i", "r6", "2026-12-14T18:00:00Z", { rule: 2, grossCents: 8000, feeCents: 262 }),
  ];
  const txns = [
    { payment_intent_id: "pi_1", category: "charge", amount_cents: 40000, fee_cents: 1190 },
    { payment_intent_id: "pi_1", category: "refund", amount_cents: -5000, fee_cents: 0 },
    { payment_intent_id: "pi_1", category: "dispute", amount_cents: -40000, fee_cents: 1500 },
    { payment_intent_id: "pi_2", category: "payment", amount_cents: 12000, fee_cents: 378 },
    { payment_intent_id: "pi_5", category: "charge", amount_cents: 9000, fee_cents: 291 },
    { payment_intent_id: "pi_6", category: "charge", amount_cents: 11000, fee_cents: 349 },
    { payment_intent_id: "pi_x", category: "charge", amount_cents: 1000, fee_cents: 59 },
  ];
  const intents = new Map([["pi_1", "r1"], ["pi_2", "r2"], ["pi_5", "r5"], ["pi_6", "r6"]]);

  it("compares the fee taken from owner shares with Stripe's fee on the same orders", () => {
    expect(ownerFeeSummary({ start: "2026-12-01T08:00:00.000Z", end: "2027-01-01T08:00:00.000Z", entries, house: new Set(["house"]), testOrders: new Set(["r6"]), intents, txns })).toEqual({ orders: 2, grossCents: 43000, feeCents: 1307, chargedCents: 52000, stripeFeeCents: 1568 });
  });

  it("adds the card fee true-ups of those orders and skips reversed rounds", () => {
    const rounds = [
      ...entries,
      share("j", "r1", "2027-01-05T18:00:00Z", { source: "fee_true_up", round: "1", feeDiffCents: 45 }, { type: "ADJUSTMENT" }),
      share("k", "r2", "2026-12-20T18:00:00Z", { source: "fee_true_up", round: "1", feeDiffCents: 20 }, { type: "ADJUSTMENT" }),
      share("l", "r2", "2026-12-21T18:00:00Z", null, { type: "REVERSAL", reversal_of: "k" }),
      share("m", "r2", "2026-12-22T18:00:00Z", { source: "fee_true_up", round: "2", feeDiffCents: -8 }, { type: "ADJUSTMENT" }),
      share("n", "r1", "2026-12-23T18:00:00Z", { source: "refund", refundCents: 500 }, { type: "ADJUSTMENT" }),
      share("o", "r6", "2026-12-24T18:00:00Z", { source: "fee_true_up", round: "1", feeDiffCents: 99 }, { type: "ADJUSTMENT" }),
    ];
    expect(ownerFeeSummary({ start: "2026-12-01T08:00:00.000Z", end: "2027-01-01T08:00:00.000Z", entries: rounds, house: new Set(["house"]), testOrders: new Set(["r6"]), intents, txns })).toEqual({ orders: 2, grossCents: 43000, feeCents: 1344, chargedCents: 52000, stripeFeeCents: 1568 });
  });

  it("is empty when no new-rule share was posted in the month", () => {
    expect(ownerFeeSummary({ start: "2027-02-01T08:00:00.000Z", end: "2027-03-01T08:00:00.000Z", entries, house: new Set(), testOrders: new Set(), intents, txns })).toEqual({ orders: 0, grossCents: 0, feeCents: 0, chargedCents: 0, stripeFeeCents: 0 });
  });
});
