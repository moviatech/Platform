import { describe, expect, it } from "vitest";
import { daySlots, earliestPickup, leadHours, withCurrent, zonedParts } from "./time";

const zone = "America/Los_Angeles";
const window = { start: "08:00", end: "20:00", stepMinutes: 30 };
const local = (instant: Date) => {
  const parts = zonedParts(instant, zone);
  return `${parts.date} ${parts.time}`;
};

describe("earliestPickup", () => {
  it("rounds up to the next slot inside the window", () => {
    expect(local(earliestPickup(window, 2, zone, Date.parse("2026-11-10T18:10:00Z")))).toBe("2026-11-10 12:30");
  });

  it("keeps an exact slot", () => {
    expect(local(earliestPickup(window, 2, zone, Date.parse("2026-11-10T18:00:00Z")))).toBe("2026-11-10 12:00");
  });

  it("moves to the window start before opening", () => {
    expect(local(earliestPickup(window, 2, zone, Date.parse("2026-11-10T11:00:00Z")))).toBe("2026-11-10 08:00");
  });

  it("moves to the next day after closing", () => {
    expect(local(earliestPickup(window, 2, zone, Date.parse("2026-11-11T03:30:00Z")))).toBe("2026-11-11 08:00");
  });

  it("accepts the last slot of the day", () => {
    expect(local(earliestPickup(window, 2, zone, Date.parse("2026-11-11T02:00:00Z")))).toBe("2026-11-10 20:00");
  });
});

describe("staff time options", () => {
  it("covers the whole day in steps", () => {
    const slots = daySlots(30);
    expect(slots.length).toBe(48);
    expect(slots[0]).toBe("00:00");
    expect(slots[47]).toBe("23:30");
    expect(slots).toContain("06:30");
    expect(daySlots(60).length).toBe(24);
  });

  it("keeps an order time that is not on the list", () => {
    expect(withCurrent(["08:00", "08:30"], "06:15", "08:30")).toEqual(["06:15", "08:00", "08:30"]);
    expect(withCurrent(["08:00"], "", "bad")).toEqual(["08:00"]);
  });
});

describe("leadHours", () => {
  it("uses the store's own lead time when it has one", () => {
    expect(leadHours(2, 24)).toBe(24);
    expect(leadHours(2, 0)).toBe(0);
  });

  it("falls back to the general lead time", () => {
    expect(leadHours(2, null)).toBe(2);
    expect(leadHours(2, undefined)).toBe(2);
    expect(leadHours(2, -1)).toBe(2);
  });

  it("moves the earliest pickup for a store with a longer lead time", () => {
    const now = Date.UTC(2026, 11, 3, 18, 0);
    const window = { start: "08:00", end: "20:00", stepMinutes: 30 };
    expect(earliestPickup(window, leadHours(2, null), "America/Los_Angeles", now).toISOString()).toBe("2026-12-03T20:00:00.000Z");
    expect(earliestPickup(window, leadHours(2, 24), "America/Los_Angeles", now).toISOString()).toBe("2026-12-04T18:00:00.000Z");
  });
});
