import type { ZodType } from "zod";
import { marketingZone, zoneDay } from "./dates";

export const defaultMonthlyCalls = 300;

export const maxMonthlyCalls = 5000;

export const defaultTrendsCalls = 20;

export const trendsTask = "trends";

function callsOf(value: unknown, key: "monthlyCalls" | "trendsCalls", fallback: number) {
  const calls = value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
  return typeof calls === "number" && Number.isInteger(calls) && calls >= 1 && calls <= maxMonthlyCalls ? calls : fallback;
}

export function monthlyLimit(value: unknown) {
  return callsOf(value, "monthlyCalls", defaultMonthlyCalls);
}

export function trendsLimit(value: unknown) {
  return callsOf(value, "trendsCalls", defaultTrendsCalls);
}

export type TokenUse = { input: number; output: number };

const tokenCount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100000000 ? Math.round(value) : null);

export function tokenUse(value: unknown): TokenUse | null {
  if (!value || typeof value !== "object") return null;
  const input = tokenCount((value as { input?: unknown }).input);
  const output = tokenCount((value as { output?: unknown }).output);
  return input === null && output === null ? null : { input: input ?? 0, output: output ?? 0 };
}

export function tokenTotals(rows: Array<{ input_tokens: unknown; output_tokens: unknown }>) {
  const totals = { input: 0, output: 0, counted: 0 };
  for (const row of rows) {
    const use = tokenUse({ input: row.input_tokens, output: row.output_tokens });
    if (!use) continue;
    totals.input += use.input;
    totals.output += use.output;
    totals.counted += 1;
  }
  return totals;
}

export function aiMockBase(raw: string | undefined) {
  const base = (raw ?? "").trim().replace(/\/+$/, "");
  return /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/.test(base) ? base : null;
}

export function monthStart(now: Date, zone = marketingZone) {
  const first = `${zoneDay(now, zone).slice(0, 7)}-01`;
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(new Date(`${first}T08:00:00Z`)).find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const offset = /^GMT([+-]\d{2}:\d{2})$/.exec(name)?.[1] ?? "+00:00";
  return new Date(`${first}T00:00:00${offset}`).toISOString();
}

export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

export function readJson<Value>(text: string, schema: ZodType<Value>): { ok: true; value: Value } | { ok: false; reason: string } {
  const raw = extractJson(text);
  if (raw === undefined) return { ok: false, reason: "json" };
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  const where = (issue?.path ?? []).map((part) => (typeof part === "symbol" ? "?" : String(part))).join(".");
  return { ok: false, reason: `${where || "root"}:${issue?.code ?? "invalid"}`.slice(0, 80) };
}

export function dataBlock(value: unknown) {
  return `<data>\n${JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")}\n</data>`;
}

export function failureDetail(failure: string, text: string) {
  const clipped = text.replace(/\s+/g, " ").trim().slice(0, 100);
  return clipped ? `${failure}:${clipped}` : failure;
}

export function jobFailure(text: string, waited: number | null): { failure: "quota" | "paused" | "failed"; detail: string } {
  const failure = /quota|billing|payment method/i.test(text) || (waited ?? 0) > 120 ? "quota" : /rate[ _-]?limit/i.test(text) ? "paused" : "failed";
  return { failure, detail: failureDetail(failure, text) };
}
