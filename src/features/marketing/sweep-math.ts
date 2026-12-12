export type Sweep = { checked: number; failed: string[]; misses: number };

export type SweepStop = "end" | "failures" | "status";

export type SweepResult = { status: string; slug: string | null; left: number };

const perArticle = ["invalid", "timeout", "failed"];

export const newSweep = (): Sweep => ({ checked: 0, failed: [], misses: 0 });

export function sweepNext(sweep: Sweep, result: SweepResult, maxMisses = 3, maxFailed = 10): { sweep: Sweep; stop: SweepStop | null } {
  if (result.status === "done") return { sweep, stop: "end" };
  const last = result.left <= 0 ? "end" : null;
  if (result.status === "created" || result.status === "exists") return { sweep: { ...sweep, checked: sweep.checked + 1, misses: 0 }, stop: last };
  if (!result.slug || !perArticle.includes(result.status)) return { sweep, stop: "status" };
  const next = { ...sweep, failed: [...sweep.failed, result.slug], misses: result.status === "invalid" ? 0 : sweep.misses + 1 };
  return { sweep: next, stop: next.misses >= maxMisses || next.failed.length >= maxFailed ? "failures" : last };
}
