import { describe, expect, it } from "vitest";
import en from "../../../locales/en.json";
import zh from "../../../locales/zh.json";
import { permissionsFor, type StaffRole } from "../../lib/auth/permissions";
import { kindTopics, seesKind, visibleKinds } from "./audience";

const key = (kind: string) => kind.replace(/\./g, "_");
const sees = (roles: StaffRole[], kind: string) => seesKind(permissionsFor(roles), kind);

describe("staff notification audience", () => {
  it("covers every staff notification text", () => {
    const mapped = Object.keys(kindTopics).map(key).sort();
    expect(Object.keys(zh.notifications.kinds).sort()).toEqual(mapped);
    expect(Object.keys(en.notifications.kinds).sort()).toEqual(mapped);
  });

  it("gives admins and office staff everything", () => {
    expect(visibleKinds(permissionsFor(["SUPER_ADMIN"]))).toBeNull();
    expect(visibleKinds(permissionsFor(["STAFF"]))).toBeNull();
  });

  it("sends order news to field and support staff only", () => {
    expect(sees(["FIELD"], "reservation.requested")).toBe(true);
    expect(sees(["FIELD"], "self_service.returned")).toBe(true);
    expect(sees(["SUPPORT"], "change.requested")).toBe(true);
    expect(sees(["FIELD"], "refund.due")).toBe(false);
    expect(sees(["FIELD"], "investor_signup")).toBe(false);
    expect(sees(["FIELD"], "payment.dispute_opened")).toBe(false);
  });

  it("sends money and owner news to finance", () => {
    expect(sees(["FINANCE"], "payment.received")).toBe(true);
    expect(sees(["FINANCE"], "refund.due")).toBe(true);
    expect(sees(["FINANCE"], "investor_withdrawal_requested")).toBe(true);
    expect(sees(["FINANCE"], "reservation.requested")).toBe(false);
  });

  it("sends nothing to prep, marketing or read-only accounts", () => {
    for (const role of ["PREP", "MARKETING", "VIEWER"] as StaffRole[]) expect(visibleKinds(permissionsFor([role]))).toEqual([]);
  });

  it("hides unmapped kinds from everyone but full access", () => {
    expect(sees(["FIELD"], "something.new")).toBe(false);
    expect(sees(["SUPER_ADMIN"], "something.new")).toBe(true);
  });
});
