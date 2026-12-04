import { describe, expect, it } from "vitest";
import { computeReturnFees, feeTotal, lateFee, lateMinutes } from "./fees";

const base = {
  startOdometer: 1000,
  endOdometer: 1500,
  allowanceMiles: 600,
  excessRateCents: 80,
  batteryLevel: 85,
  minReturnLevel: 80,
  lowChargeFeeCentsPerPercent: 50,
  chargingIncluded: false,
  scheduledReturnAt: "2026-09-30T17:00:00.000Z",
  actualReturnAt: "2026-09-30T17:20:00.000Z",
  graceMinutes: 29,
  dailyRateCents: 12900,
  lateHourlyCapHours: 5,
  superchargingCents: 0,
  cleaningCents: 0,
  otherCents: 0,
};

describe("computeReturnFees", () => {
  it("charges nothing inside allowance, charge level and grace", () => {
    expect(computeReturnFees(base)).toEqual([]);
  });

  it("charges excess miles at the class rate", () => {
    const lines = computeReturnFees({ ...base, endOdometer: 1650 });
    expect(lines).toEqual([{ code: "excess_mileage", quantity: 50, unitCents: 80, amountCents: 4000 }]);
  });

  it("ignores mileage with the unlimited option", () => {
    expect(computeReturnFees({ ...base, endOdometer: 9000, allowanceMiles: null })).toEqual([]);
  });

  it("charges each percentage point below the return target unless charging is included", () => {
    expect(computeReturnFees({ ...base, batteryLevel: 62 })).toEqual([{ code: "low_charge", quantity: 18, unitCents: 50, amountCents: 900 }]);
    expect(computeReturnFees({ ...base, batteryLevel: 62, chargingIncluded: true })).toEqual([]);
  });

  it("charges late hours up to the cap, then whole days", () => {
    expect(computeReturnFees({ ...base, actualReturnAt: "2026-09-30T17:30:00.000Z" })).toEqual([{ code: "late_hours", quantity: 1, unitCents: 538, amountCents: 538 }]);
    expect(computeReturnFees({ ...base, actualReturnAt: "2026-09-30T22:20:00.000Z" })).toEqual([{ code: "late_hours", quantity: 5, unitCents: 538, amountCents: 2690 }]);
    expect(computeReturnFees({ ...base, actualReturnAt: "2026-09-30T23:00:00.000Z" })).toEqual([{ code: "late_return", quantity: 1, unitCents: 12900, amountCents: 12900 }]);
    expect(computeReturnFees({ ...base, actualReturnAt: "2026-10-02T09:00:00.000Z" })[0]).toMatchObject({ code: "late_return", quantity: 2 });
  });

  it("leaves the late fee out when staff do not charge it", () => {
    const late = { ...base, actualReturnAt: "2026-09-30T22:20:00.000Z", endOdometer: 1650 };
    expect(computeReturnFees({ ...late, chargeLate: false }).map((line) => line.code)).toEqual(["excess_mileage"]);
    expect(computeReturnFees({ ...late, chargeLate: true }).map((line) => line.code)).toEqual(["excess_mileage", "late_hours"]);
    expect(lateFee(late)).toEqual({ code: "late_hours", quantity: 5, unitCents: 538, amountCents: 2690 });
    expect(lateFee(base)).toBeNull();
  });

  it("measures lateness from the scheduled time", () => {
    expect(lateMinutes(base.scheduledReturnAt, "2026-09-30T20:32:10.000Z")).toBe(Math.floor((Date.parse("2026-09-30T20:32:10.000Z") - Date.parse(base.scheduledReturnAt)) / 60000));
    expect(lateMinutes(base.scheduledReturnAt, "2026-09-29T10:00:00.000Z")).toBe(0);
  });

  it("sums manual cleaning and other charges", () => {
    const lines = computeReturnFees({ ...base, cleaningCents: 40000, otherCents: 1500 });
    expect(feeTotal(lines)).toBe(41500);
  });
});
