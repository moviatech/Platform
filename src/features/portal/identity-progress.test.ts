import { describe, expect, it } from "vitest";
import { identityProgress } from "./identity-progress";

describe("identityProgress", () => {
  it("keeps a check nobody finished open", () => {
    expect(identityProgress(null)).toBe("PENDING");
    expect(identityProgress({ status: "requires_input", last_error: null })).toBe("PENDING");
    expect(identityProgress({ status: "requires_input", last_error: { code: "abandoned" } })).toBe("PENDING");
    expect(identityProgress({ status: "canceled", last_error: null })).toBe("PENDING");
  });

  it("counts a check as submitted only once Stripe has the documents", () => {
    expect(identityProgress({ status: "processing", last_error: null })).toBe("SUBMITTED");
    expect(identityProgress({ status: "verified", last_error: null })).toBe("SUBMITTED");
  });

  it("reports a refused document", () => {
    expect(identityProgress({ status: "requires_input", last_error: { code: "document_unverified_other" } })).toBe("REJECTED");
    expect(identityProgress({ status: "requires_input", last_error: { code: "consent_declined" } })).toBe("REJECTED");
  });
});
