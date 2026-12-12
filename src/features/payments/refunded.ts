export type RefundedStore = { read: () => Promise<number | null>; swap: (from: number, to: number) => Promise<boolean> };

export type RefundedMove = { state: "moved"; from: number; to: number } | { state: "same" | "missing" | "contended" };

export type RefundedNext = (current: number) => number | null | Promise<number | null>;

export type ChargeRefund = { id: string; amount: number; status: string | null; created: number; reason?: string | null; metadata: Record<string, string> | null };

export type ChargeReading = { amount_refunded: number | null; captured: boolean; refunds: ChargeRefund[] };

export async function moveRefunded(store: RefundedStore, next: RefundedNext, attempts = 4): Promise<RefundedMove> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const from = await store.read();
    if (from === null) return { state: "missing" };
    const to = await next(from);
    if (to === null || to === from) return { state: "same" };
    if (await store.swap(from, to)) return { state: "moved", from, to };
  }
  return { state: "contended" };
}

export const afterOwnRefund = (seenCents: number, amountCents: number, stripeTotalCents: number | null) => (current: number) => {
  if (stripeTotalCents === null) return current === seenCents ? current + amountCents : null;
  const to = Math.min(current + amountCents, stripeTotalCents);
  return to > current ? to : null;
};

export const fromStripe = (charge: { amount_refunded: number | null; captured: boolean }) => (charge.captured ? (charge.amount_refunded ?? 0) : null);

const rank = (status: string) => (status === "FAILED" || status === "CANCELED" ? 2 : status === "SUCCEEDED" ? 1 : 0);

export const statusAdvances = (from: string, to: string) => from !== to && rank(from) < 2 && rank(to) >= rank(from);

type Refunds = Pick<ChargeReading, "captured" | "refunds">;

const standing = (refund: ChargeRefund) => refund.status === "succeeded" || refund.status === "pending";

export const outsideRefunds = (charge: Refunds, nowSeconds: number, windowSeconds = 7 * 86400) =>
  charge.captured ? charge.refunds.filter((refund) => !refund.metadata?.refund_id && refund.reason !== "expired_uncaptured_charge" && standing(refund) && nowSeconds - refund.created <= windowSeconds) : [];

const rowId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ownRefunds = (charge: Refunds) =>
  charge.captured
    ? charge.refunds.filter(standing).flatMap((refund) => {
        const id = refund.metadata?.refund_id;
        return id && rowId.test(id) ? [{ rowId: id, refund }] : [];
      })
    : [];
