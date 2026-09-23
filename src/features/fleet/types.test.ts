import { describe, expect, it } from "vitest";
import { isTestFleet, offeredAt, sharedStores } from "./types";

describe("isTestFleet", () => {
  it("recognises practice and check cars by class or fleet number", () => {
    expect(isTestFleet("PRACTICE-1", "zz-practice")).toBe(true);
    expect(isTestFleet("practice-2", null)).toBe(true);
    expect(isTestFleet("ZZ-HND-1", "model-y-premium")).toBe(true);
    expect(isTestFleet(null, " ZZ-fin-check ")).toBe(true);
  });

  it("leaves real cars alone", () => {
    expect(isTestFleet("MY-111926", "model-y-premium")).toBe(false);
    expect(isTestFleet("MY-111626", null)).toBe(false);
    expect(isTestFleet(null, undefined)).toBe(false);
    expect(isTestFleet("CT-ZZ-1", "cybertruck")).toBe(false);
  });
});

describe("pickup stores", () => {
  const car = { location_id: "home", pickup_location_ids: ["second", "home", "second"] };

  it("offers a car at its home store and at every listed store", () => {
    expect(offeredAt(car, "home")).toBe(true);
    expect(offeredAt(car, "second")).toBe(true);
    expect(offeredAt(car, "third")).toBe(false);
    expect(offeredAt({ location_id: "home" }, "second")).toBe(false);
  });

  it("lists the other stores once and never the home store", () => {
    expect(sharedStores(car)).toEqual(["second"]);
    expect(sharedStores({ location_id: "home", pickup_location_ids: null })).toEqual([]);
  });
});
