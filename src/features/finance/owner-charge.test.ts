import { describe, expect, it } from "vitest";
import { chargedExpenseId, ownerCharges } from "./owner-charge";

const entry = (expenseId: string, cents: number, investor = "inv-1") => ({ investor_id: investor, amount_cents: cents, metadata: { source: "expense", expenseId } });

describe("ownerCharges", () => {
  it("reads the expense from the entry", () => {
    expect(chargedExpenseId(entry("e1", -100))).toBe("e1");
    expect(chargedExpenseId({ metadata: null })).toBeNull();
    expect(chargedExpenseId({ metadata: { source: "manual", expenseId: "e1" } })).toBeNull();
    expect(chargedExpenseId({ metadata: { source: "expense" } })).toBeNull();
  });

  it("keeps the live charge of each expense", () => {
    const charges = ownerCharges([entry("e1", -12000), entry("e2", -9900), entry("e2", 9900), entry("e3", -5000), entry("e3", 5000), entry("e3", -4000), { investor_id: "inv-1", amount_cents: -700, metadata: null }]);
    expect([...charges]).toEqual([["e1", { investorId: "inv-1", cents: 12000 }], ["e3", { investorId: "inv-1", cents: 4000 }]]);
  });

  it("follows the owner of the latest charge", () => {
    expect(ownerCharges([entry("e1", -500, "inv-1"), entry("e1", 500, "inv-1"), entry("e1", -500, "inv-2")]).get("e1")).toEqual({ investorId: "inv-2", cents: 500 });
  });
});
