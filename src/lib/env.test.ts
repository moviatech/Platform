import { afterEach, describe, expect, it, vi } from "vitest";

const names = ["NEXT_PUBLIC_APP_ENV", "ROOT_DOMAIN", "MAIL_DOMAIN", "OPS_ORIGIN", "PORTAL_ORIGIN", "INVESTOR_ORIGIN", "WEBSITE_ORIGIN"];

async function load(values: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "production");
  for (const name of names) vi.stubEnv(name, values[name]);
  return import("./env");
}

afterEach(() => vi.unstubAllEnvs());

describe("environment addresses", () => {
  it("uses the live addresses when nothing is set", async () => {
    const env = await load();
    expect(env.isStaging).toBe(false);
    expect(env.opsOrigin).toBe("https://ops.moviatech.ai");
    expect(env.portalOrigin).toBe("https://account.moviatech.ai");
    expect(env.investorOrigin).toBe("https://investor.moviatech.ai");
    expect(env.websiteOrigin).toBe("https://www.moviatech.ai");
    expect(env.mailDomain).toBe("moviatech.ai");
  });

  it("keeps the main mail domain when the override is empty", async () => {
    expect((await load({ MAIL_DOMAIN: "" })).mailDomain).toBe("moviatech.ai");
  });

  it("follows the staging settings", async () => {
    const env = await load({ NEXT_PUBLIC_APP_ENV: "staging", MAIL_DOMAIN: "staging.moviatech.ai", OPS_ORIGIN: "https://ops-staging.moviatech.ai" });
    expect(env.isStaging).toBe(true);
    expect(env.mailDomain).toBe("staging.moviatech.ai");
    expect(env.opsOrigin).toBe("https://ops-staging.moviatech.ai");
  });
});
