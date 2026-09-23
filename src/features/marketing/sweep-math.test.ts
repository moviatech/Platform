import { describe, expect, it } from "vitest";
import { newSweep, sweepNext, type Sweep, type SweepStop } from "./sweep-math";

function play(results: Array<[status: string, slug: string | null, left: number]>) {
  let sweep: Sweep = newSweep();
  let stop: SweepStop | null = null;
  let calls = 0;
  for (const [status, slug, left] of results) {
    calls += 1;
    ({ sweep, stop } = sweepNext(sweep, { status, slug, left }));
    if (stop) break;
  }
  return { checked: sweep.checked, failed: sweep.failed, stop, calls };
}

describe("checking every article in turn", () => {
  it("counts each checked article and ends after the last one", () => {
    expect(play([["created", "a", 2], ["exists", "b", 1], ["created", "c", 0], ["created", "d", 0]])).toEqual({ checked: 3, failed: [], stop: "end", calls: 3 });
    expect(play([["done", null, 0]])).toEqual({ checked: 0, failed: [], stop: "end", calls: 1 });
    expect(play([["created", "a", 2], ["created", "b", 1]])).toEqual({ checked: 2, failed: [], stop: null, calls: 2 });
  });

  it("skips an article whose reply cannot be used and goes on with the rest", () => {
    expect(play([["invalid", "a", 2], ["created", "b", 1], ["created", "c", 0]])).toEqual({ checked: 2, failed: ["a"], stop: "end", calls: 3 });
    expect(play([["invalid", "a", 3], ["invalid", "b", 2], ["invalid", "c", 1], ["invalid", "d", 0]])).toEqual({ checked: 0, failed: ["a", "b", "c", "d"], stop: "end", calls: 4 });
    expect(play([["created", "a", 1], ["invalid", "b", 0], ["created", "c", 0]])).toEqual({ checked: 1, failed: ["b"], stop: "end", calls: 2 });
  });

  it("stops after three failed calls in a row", () => {
    expect(play([["failed", "a", 5], ["timeout", "b", 4], ["failed", "c", 3], ["created", "d", 2]])).toEqual({ checked: 0, failed: ["a", "b", "c"], stop: "failures", calls: 3 });
    expect(play([["failed", "a", 5], ["failed", "b", 4], ["created", "c", 3], ["failed", "d", 2], ["failed", "e", 1], ["created", "f", 0]])).toEqual({ checked: 2, failed: ["a", "b", "d", "e"], stop: "end", calls: 6 });
    expect(play([["timeout", "a", 5], ["timeout", "b", 4], ["invalid", "c", 3], ["timeout", "d", 2], ["timeout", "e", 1], ["timeout", "f", 0]])).toEqual({ checked: 0, failed: ["a", "b", "c", "d", "e", "f"], stop: "failures", calls: 6 });
    expect(play([["failed", "a", 1], ["failed", "b", 0]])).toEqual({ checked: 0, failed: ["a", "b"], stop: "end", calls: 2 });
  });

  it("stops after ten skipped articles even when the replies keep coming", () => {
    const many = Array.from({ length: 30 }, (_, index): [string, string, number] => ["invalid", `s${index}`, 29 - index]);
    const played = play(many);
    expect([played.stop, played.calls, played.failed.length, played.checked]).toEqual(["failures", 10, 10, 0]);
    const mixed = Array.from({ length: 40 }, (_, index): [string, string, number] => [index % 2 ? "created" : "invalid", `s${index}`, 39 - index]);
    expect([play(mixed).stop, play(mixed).calls, play(mixed).failed.length, play(mixed).checked]).toEqual(["failures", 19, 10, 9]);
  });

  it("stops at once on a state that is not about one article and counts nothing for it", () => {
    for (const status of ["capped", "paused", "quota", "busy", "not_configured", "forbidden", "something new"]) expect([status, play([["created", "a", 3], [status, "b", 2], ["created", "c", 1]])]).toEqual([status, { checked: 1, failed: [], stop: "status", calls: 2 }]);
    expect(play([["failed", null, 0]])).toEqual({ checked: 0, failed: [], stop: "status", calls: 1 });
    expect(play([["invalid", "a", 2], ["timeout", null, 0]])).toEqual({ checked: 0, failed: ["a"], stop: "status", calls: 2 });
  });

  it("leaves the earlier state untouched", () => {
    const start = newSweep();
    const first = sweepNext(start, { status: "invalid", slug: "a", left: 1 });
    expect([start, first.sweep]).toEqual([{ checked: 0, failed: [], misses: 0 }, { checked: 0, failed: ["a"], misses: 0 }]);
    expect(newSweep().failed).not.toBe(start.failed);
  });
});
