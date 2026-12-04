import { describe, expect, it } from "vitest";
import { afterOwnRefund, fromStripe, moveRefunded, outsideRefunds, ownRefunds, statusAdvances } from "./refunded";

function ledger(initial: number) {
  let value = initial;
  let stripe = initial;
  const beforeWrite: Array<() => Promise<void>> = [];
  const beforeReading: Array<() => Promise<void>> = [];
  const adjusted: number[] = [];
  let unheard = 0;
  const run = async (queue: Array<() => Promise<void>>) => {
    const other = queue.shift();
    if (other) await other();
  };
  const store = {
    read: async () => value,
    swap: async (from: number, to: number) => {
      await run(beforeWrite);
      if (value !== from) return false;
      value = to;
      adjusted.push(to - from);
      if (unheard === 0) return true;
      unheard -= 1;
      return false;
    },
  };
  const own = async (seen: number, amount: number, total: number | null) => moveRefunded(store, afterOwnRefund(seen, amount, total));
  return {
    value: () => value,
    adjusted,
    total: () => adjusted.reduce((sum, cents) => sum + cents, 0),
    during: (other: () => Promise<unknown>) => beforeWrite.push(async () => void (await other())),
    whileAsking: (other: () => Promise<unknown>) => beforeReading.push(async () => void (await other())),
    loseAnswer: () => {
      unheard += 1;
    },
    atStripe: (cents: number) => {
      stripe += cents;
      return stripe;
    },
    own,
    refund: async (amount: number) => {
      const seen = value;
      return own(seen, amount, (stripe += amount));
    },
    hook: async (captured = true) =>
      moveRefunded(store, async () => {
        await run(beforeReading);
        return fromStripe({ amount_refunded: stripe, captured });
      }),
  };
}

describe("moveRefunded", () => {
  it("adjusts once when the refund call lands first and the webhook follows", async () => {
    const book = ledger(0);
    expect(await book.refund(5000)).toEqual({ state: "moved", from: 0, to: 5000 });
    expect(await book.hook()).toEqual({ state: "same" });
    expect([book.value(), book.adjusted]).toEqual([5000, [5000]]);
  });

  it("adjusts once when the webhook lands between the refund call's read and its write", async () => {
    const book = ledger(0);
    book.during(() => book.hook());
    expect(await book.refund(5000)).toEqual({ state: "same" });
    expect([book.value(), book.adjusted]).toEqual([5000, [5000]]);
  });

  it("adjusts once when the refund call lands between the webhook's read and its write", async () => {
    const book = ledger(0);
    const total = book.atStripe(5000);
    book.during(() => book.own(0, 5000, total));
    expect(await book.hook()).toEqual({ state: "same" });
    expect([book.value(), book.adjusted]).toEqual([5000, [5000]]);
  });

  it("keeps both refunds when two refund calls overlap", async () => {
    const book = ledger(2000);
    const first = book.atStripe(5000);
    const second = book.atStripe(3000);
    book.during(() => book.own(2000, 3000, second));
    expect(await book.own(2000, 5000, first)).toEqual({ state: "moved", from: 5000, to: 7000 });
    expect(await book.hook()).toEqual({ state: "moved", from: 7000, to: 10000 });
    expect([book.value(), book.total()]).toEqual([10000, 8000]);
  });

  it("never counts past what Stripe had refunded when the later refund is written first", async () => {
    const book = ledger(0);
    const first = book.atStripe(3000);
    const second = book.atStripe(6000);
    book.during(() => book.own(0, 6000, second));
    expect(await book.own(0, 3000, first)).toEqual({ state: "same" });
    expect([book.value(), book.total()]).toEqual([6000, 6000]);
    await book.hook();
    expect([book.value(), book.total()]).toEqual([9000, 9000]);
  });

  it("leaves a refund made in Stripe itself to the webhook", async () => {
    const book = ledger(0);
    expect(await book.refund(5000)).toEqual({ state: "moved", from: 0, to: 5000 });
    book.atStripe(3000);
    expect(await book.hook()).toEqual({ state: "moved", from: 5000, to: 8000 });
    expect(book.adjusted).toEqual([5000, 3000]);
  });

  it("does not undo a refund recorded while an event about an older one is being handled", async () => {
    const book = ledger(5000);
    book.whileAsking(() => book.refund(3000));
    expect(await book.hook()).toEqual({ state: "same" });
    expect(await book.hook()).toEqual({ state: "same" });
    expect([book.value(), book.adjusted]).toEqual([8000, [3000]]);
  });

  it("lowers the record when a refund fails and is not raised again by a late event", async () => {
    const book = ledger(0);
    await book.refund(5000);
    book.atStripe(-5000);
    expect(await book.hook()).toEqual({ state: "moved", from: 5000, to: 0 });
    expect(await book.hook()).toEqual({ state: "same" });
    expect([book.value(), book.adjusted, book.total()]).toEqual([0, [5000, -5000], 0]);
  });

  it("adjusts once when a write lands but its answer never arrives", async () => {
    const book = ledger(0);
    book.loseAnswer();
    expect(await book.refund(5000)).toEqual({ state: "same" });
    expect(await book.hook()).toEqual({ state: "same" });
    book.atStripe(3000);
    book.loseAnswer();
    expect(await book.hook()).toEqual({ state: "same" });
    expect([book.value(), book.adjusted]).toEqual([8000, [5000, 3000]]);
  });

  it("leaves the record alone for a charge that was never captured", async () => {
    const book = ledger(0);
    book.atStripe(50000);
    expect(await book.hook(false)).toEqual({ state: "same" });
    expect([book.value(), book.adjusted]).toEqual([0, []]);
  });

  it("without Stripe's total writes only onto the value it started from", async () => {
    const first = ledger(0);
    expect(await first.own(0, 5000, null)).toEqual({ state: "moved", from: 0, to: 5000 });
    const raced = ledger(0);
    raced.atStripe(5000);
    raced.during(() => raced.hook());
    expect(await raced.own(0, 5000, null)).toEqual({ state: "same" });
    expect([raced.value(), raced.adjusted]).toEqual([5000, [5000]]);
  });

  it("gives up after repeated collisions and reports a missing payment", async () => {
    let value = 0;
    const busy = {
      read: async () => value,
      swap: async () => {
        value += 1;
        return false;
      },
    };
    expect(await moveRefunded(busy, () => 9000)).toEqual({ state: "contended" });
    expect(value).toBe(4);
    expect(await moveRefunded({ read: async () => null, swap: async () => true }, () => 9000)).toEqual({ state: "missing" });
  });
});

describe("statusAdvances", () => {
  it("lets a refund move forward and never back", () => {
    expect(statusAdvances("PENDING", "SUCCEEDED")).toBe(true);
    expect(statusAdvances("PENDING", "REQUIRES_ACTION")).toBe(true);
    expect(statusAdvances("SUCCEEDED", "FAILED")).toBe(true);
    expect(statusAdvances("PENDING", "CANCELED")).toBe(true);
    expect(statusAdvances("SUCCEEDED", "PENDING")).toBe(false);
    expect(statusAdvances("SUCCEEDED", "SUCCEEDED")).toBe(false);
    expect(statusAdvances("FAILED", "SUCCEEDED")).toBe(false);
    expect(statusAdvances("CANCELED", "FAILED")).toBe(false);
  });
});

describe("outsideRefunds", () => {
  const now = 1800000000;
  const at = (id: string, patch: Partial<{ amount: number; status: string | null; created: number; reason: string | null; metadata: Record<string, string> | null }> = {}) => ({ id, amount: 3000, status: "succeeded", created: now - 60, metadata: {}, ...patch });
  const row = "0b0e7a52-6f0b-4c1e-9a53-0d5a1d2f3c4b";

  it("leaves out every refund we made ourselves, whatever its state", () => {
    const ours = [at("re_a", { metadata: { payment_id: "p", refund_id: "r1" } }), at("re_b", { status: "pending", metadata: { refund_id: "r2" } })];
    expect(outsideRefunds({ captured: true, refunds: ours }, now)).toEqual([]);
  });

  it("names each refund made in Stripe itself with its own amount, also while one of ours is still on its way", () => {
    const list = [at("re_ours", { amount: 5000, status: "pending", metadata: { refund_id: "r1" } }), at("re_x", { amount: 3000 }), at("re_y", { amount: 700, status: "pending", metadata: null })];
    expect(outsideRefunds({ captured: true, refunds: list }, now).map((refund) => [refund.id, refund.amount])).toEqual([["re_x", 3000], ["re_y", 700]]);
  });

  it("skips refunds that failed, were cancelled or are old", () => {
    const list = [at("re_f", { status: "failed" }), at("re_c", { status: "canceled" }), at("re_n", { status: null }), at("re_old", { created: now - 8 * 86400 }), at("re_new", { created: now + 30 })];
    expect(outsideRefunds({ captured: true, refunds: list }, now).map((refund) => refund.id)).toEqual(["re_new"]);
  });

  it("says nothing about a hold that was released or ran out", () => {
    expect(outsideRefunds({ captured: false, refunds: [at("re_hold", { amount: 50000 })] }, now)).toEqual([]);
    expect(outsideRefunds({ captured: true, refunds: [at("re_gone", { reason: "expired_uncaptured_charge" })] }, now)).toEqual([]);
  });

  it("picks out our own refunds by the row they were made for", () => {
    const list = [at("re_a", { metadata: { refund_id: row } }), at("re_b", { metadata: { refund_id: "not-a-row" } }), at("re_c"), at("re_d", { status: "failed", metadata: { refund_id: row } })];
    expect(ownRefunds({ captured: true, refunds: list }).map((item) => [item.rowId, item.refund.id])).toEqual([[row, "re_a"]]);
    expect(ownRefunds({ captured: false, refunds: list })).toEqual([]);
  });
});
