import { describe, expect, it } from "vitest";
import { environmentMismatch } from "./env-guard";

const production = { isStaging: false, supabaseUrl: "https://qqcolgkzonnnsmorppwo.supabase.co", stripeKey: "rk_live_example" };
const staging = { isStaging: true, supabaseUrl: "https://stagingprojectref.supabase.co", stripeKey: "rk_test_example" };

describe("environmentMismatch", () => {
  it("never blocks the live hostnames with the live configuration", () => {
    for (const name of ["ops", "account", "investor", "api"]) {
      expect(environmentMismatch({ ...production, host: `${name}.moviatech.ai` })).toBe(false);
    }
    expect(environmentMismatch({ ...production, host: null })).toBe(false);
  });

  it("never blocks local development, whatever it is connected to", () => {
    for (const supabaseUrl of [production.supabaseUrl, staging.supabaseUrl, ""]) {
      for (const stripeKey of ["sk_live_example", "sk_test_example", undefined]) {
        expect(environmentMismatch({ host: "ops.localhost:3300", isStaging: false, supabaseUrl, stripeKey })).toBe(false);
      }
    }
  });

  it("serves the staging hostnames with the staging configuration", () => {
    for (const name of ["ops", "account", "investor", "api"]) {
      expect(environmentMismatch({ ...staging, host: `${name}-staging.moviatech.ai` })).toBe(false);
    }
  });

  it("blocks a staging hostname on a build that is not staging", () => {
    for (const host of ["ops-staging.moviatech.ai", "OPS-STAGING.moviatech.ai:443", "api-staging.moviatech.ai."]) {
      expect(environmentMismatch({ ...production, host })).toBe(true);
    }
  });

  it("blocks staging connected to the live database", () => {
    for (const supabaseUrl of [production.supabaseUrl, production.supabaseUrl.toUpperCase()]) {
      for (const host of ["ops-staging.moviatech.ai", "ops.moviatech.ai", "ops.localhost:3300"]) {
        expect(environmentMismatch({ ...staging, supabaseUrl, host })).toBe(true);
      }
    }
  });

  it("blocks staging with a live Stripe key", () => {
    for (const stripeKey of ["sk_live_example", "rk_live_example", " sk_live_example"]) {
      expect(environmentMismatch({ ...staging, stripeKey, host: "ops-staging.moviatech.ai" })).toBe(true);
    }
  });

  it("blocks staging on any hostname that is neither staging nor local", () => {
    for (const host of ["ops.moviatech.ai", "staging.d123.amplifyapp.com", "ops.localhost.example.com", "", null]) {
      expect(environmentMismatch({ ...staging, host })).toBe(true);
    }
    for (const host of ["localhost:3340", "127.0.0.1:3340", "account.localhost:3340"]) {
      expect(environmentMismatch({ ...staging, host })).toBe(false);
    }
  });
});
