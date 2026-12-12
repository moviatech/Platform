import { describe, expect, it } from "vitest";
import { briefExpired, overviewAlerts, safeHref } from "./alerts-math";

const now = new Date("2026-12-03T18:00:00Z");
const ago = (hours: number) => new Date(now.getTime() - hours * 3600000).toISOString();
const failedRun = { startedAt: ago(3), finishedAt: ago(3), ok: false };
const quiet = { syncedAt: ago(5), lastGoodSync: ago(5), briefEnd: "2026-11-29", briefRun: { startedAt: ago(20), finishedAt: ago(20), ok: true }, now };

describe("overview alerts", () => {
  it("stays silent while the sync and the brief are healthy", () => {
    expect(overviewAlerts(quiet)).toEqual([]);
    expect(overviewAlerts({ ...quiet, lastGoodSync: ago(47) })).toEqual([]);
    expect(overviewAlerts({ ...quiet, briefRun: null, briefEnd: null })).toEqual([]);
    expect(overviewAlerts({ ...quiet, briefRun: { startedAt: ago(1), finishedAt: null, ok: null } })).toEqual([]);
  });

  it("warns when no sync has succeeded for two days, but not before the first sync", () => {
    expect(overviewAlerts({ ...quiet, lastGoodSync: ago(49) })).toEqual(["syncStale"]);
    expect(overviewAlerts({ ...quiet, lastGoodSync: null })).toEqual(["syncStale"]);
    expect(overviewAlerts({ ...quiet, syncedAt: null, lastGoodSync: null })).toEqual([]);
  });

  it("reports a failed brief run only when it left no current brief behind", () => {
    expect(overviewAlerts({ ...quiet, briefRun: failedRun })).toEqual([]);
    expect(overviewAlerts({ ...quiet, briefEnd: "2026-11-24", briefRun: failedRun })).toEqual([]);
    expect(overviewAlerts({ ...quiet, briefEnd: "2026-11-23", briefRun: failedRun })).toEqual(["briefFailed"]);
    expect(overviewAlerts({ ...quiet, briefEnd: "2026-11-15", briefRun: failedRun })).toEqual(["briefFailed"]);
    expect(overviewAlerts({ ...quiet, briefEnd: null, briefRun: failedRun })).toEqual(["briefFailed"]);
  });

  it("says the brief is old when the newest one ended more than ten days ago", () => {
    expect(overviewAlerts({ ...quiet, briefEnd: "2026-11-23" })).toEqual([]);
    expect(overviewAlerts({ ...quiet, briefEnd: "2026-11-22" })).toEqual(["briefOld"]);
    expect(overviewAlerts({ ...quiet, lastGoodSync: ago(60), briefEnd: "2026-11-15" })).toEqual(["syncStale", "briefOld"]);
  });

  it("counts brief age in Los Angeles days", () => {
    expect(briefExpired("2026-11-22", new Date("2026-12-03T07:59:00Z"))).toBe(false);
    expect(briefExpired("2026-11-22", new Date("2026-12-03T08:01:00Z"))).toBe(true);
  });
});

describe("links to outside pages", () => {
  it("accepts https addresses only", () => {
    expect(safeHref("https://www.lawa.org/news?id=3")).toBe("https://www.lawa.org/news?id=3");
    expect(safeHref("  https://electrek.co/2026/11/30/a/ ")).toBe("https://electrek.co/2026/11/30/a/");
    for (const bad of ["http://example.org/a", "javascript:alert(1)", "data:text/html,x", "mailto:a@b.co", "/blog/a", "", "https://user:pw@example.org/", "//example.org/a"]) expect(safeHref(bad)).toBeNull();
  });
});
