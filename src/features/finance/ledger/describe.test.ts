import { describe, expect, it } from "vitest";
import { sourceStep } from "./describe";

describe("voucher sources", () => {
  it("names the order step a voucher belongs to", () => {
    expect(sourceStep("order:5f3c:start")).toEqual({ key: "start" });
    expect(sourceStep("order:5f3c:rec:2026-12")).toEqual({ key: "rec", value: "2026-12" });
    expect(sourceStep("order:5f3c:own:2027-01")).toEqual({ key: "own", value: "2027-01" });
    expect(sourceStep("order:5f3c:addl:2027-01-16")).toEqual({ key: "addl", value: "2027-01-16" });
    expect(sourceStep("order:5f3c:damage:9a1b")).toEqual({ key: "damage" });
    expect(sourceStep("order:5f3c:return")).toEqual({ key: "return" });
  });

  it("names a spread month of an expense and nothing for plain sources", () => {
    expect(sourceStep("expense:c222:amort:2026-11")).toEqual({ key: "amort", value: "2026-11" });
    expect(sourceStep("expense:c222")).toBeNull();
    expect(sourceStep("stripe:txn_3Ucs")).toBeNull();
    expect(sourceStep("order:5f3c:rec")).toBeNull();
  });
});
