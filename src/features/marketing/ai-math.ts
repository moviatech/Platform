import { z, type ZodType } from "zod";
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

function closeOf(text: string, start: number) {
  let depth = 0;
  let quoted = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === "\\") index += 1;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") {
      depth -= 1;
      if (depth <= 0) return index;
    }
  }
  return -1;
}

function repairJson(source: string) {
  const out: string[] = [];
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === "\\") {
        out.push(char, source[index + 1] ?? "");
        index += 1;
      } else if (char === '"') {
        quoted = false;
        out.push(char);
      } else if (char < " ") out.push(char === "\n" ? "\\n" : char === "\r" ? "\\r" : char === "\t" ? "\\t" : " ");
      else out.push(char);
      continue;
    }
    if (char === '"') quoted = true;
    if (char === "}" || char === "]") {
      let last = out.length - 1;
      while (last >= 0 && /\s/.test(out[last])) last -= 1;
      if (out[last] === ",") out.splice(last, 1);
    }
    out.push(char);
  }
  return out.join("");
}

function parseObject(source: string): unknown {
  const read = (candidate: string): unknown => {
    const value: unknown = JSON.parse(candidate);
    return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  };
  try {
    return read(source);
  } catch {
    try {
      return read(repairJson(source));
    } catch {
      return undefined;
    }
  }
}

const maxBadObjects = 200;

function jsonObjects(text: string) {
  const found: Array<{ value: unknown; from: number; end: number }> = [];
  let groups = 0;
  let from = text.indexOf("{");
  while (from >= 0) {
    groups += 1;
    const end = closeOf(text, from);
    if (end < 0) return [];
    const value = parseObject(text.slice(from, end + 1));
    if (value !== undefined) found.push({ value, from, end });
    else if (groups - found.length > maxBadObjects) return [];
    from = text.indexOf("{", end + 1);
  }
  return found.sort((a, b) => b.end - b.from - (a.end - a.from));
}

export function extractJson(text: string): unknown {
  return jsonObjects(text)[0]?.value;
}

const standsAlone = (text: string, from: number, end: number) => `${text.slice(0, from)}${text.slice(end + 1)}`.replace(/```[A-Za-z]*/g, "").trim() === "";

export function readJson<Value>(text: string, schema: ZodType<Value>): { ok: true; value: Value; alone: boolean } | { ok: false; reason: string } {
  let reason: string | null = null;
  for (const { value, from, end } of jsonObjects(text)) {
    const parsed = schema.safeParse(value);
    if (parsed.success) return { ok: true, value: parsed.data, alone: standsAlone(text, from, end) };
    const issue = parsed.error.issues[0];
    const where = (issue?.path ?? []).map((part) => (typeof part === "symbol" ? "?" : String(part))).join(".");
    reason ??= `${where || "root"}:${issue?.code ?? "invalid"}`.slice(0, 80);
  }
  return { ok: false, reason: reason ?? "json" };
}

const wordChar = /[A-Za-z0-9]/;

const tokenChar = /[A-Za-z0-9.,%$％‰万亿]/;

export function clipText(text: string, max: number) {
  if (text.length <= max) return text;
  let end = Math.max(1, max - 1);
  const before = text[end - 1] ?? "";
  const after = text[end] ?? "";
  if (tokenChar.test(before) && tokenChar.test(after) && (wordChar.test(before) || wordChar.test(after))) {
    let back = end;
    while (back > 0 && tokenChar.test(text[back - 1])) back -= 1;
    if (back >= max / 2) end = back;
  }
  return `${text.slice(0, end).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

function validItems<Item extends z.ZodType>(item: Item, values: unknown[], limit: number) {
  const kept: Array<z.output<Item>> = [];
  for (const value of values) {
    if (kept.length >= limit) break;
    const parsed = item.safeParse(value);
    if (parsed.success) kept.push(parsed.data as z.output<Item>);
  }
  return kept;
}

const anyList = (value: unknown) => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

const objectList = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? [value] : value);

export const keepValid = <Item extends z.ZodType>(item: Item, limit: number) => z.preprocess(anyList, z.array(z.unknown())).transform((values) => validItems(item, values, limit));

export const countValid = <Item extends z.ZodType>(item: Item, limit: number) =>
  z.preprocess(objectList, z.array(z.unknown())).transform((values) => ({ given: values.length, items: validItems(item, values, limit) }));

const emptyWords = new Set(["无", "没有", "暂无", "不适用", "无建议", "暂无建议", "无内容", "未提供", "none", "nonefound", "na", "null", "nil", "undefined", "notapplicable"]);

export function isPlaceholder(text: string) {
  const core = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
  return core === "" || emptyWords.has(core);
}

export const wordList = (limit = 5) =>
  z
    .preprocess(
      (value) => (typeof value === "string" ? value.split(/[,，、;；\n]+/) : value),
      keepValid(
        z
          .string()
          .trim()
          .min(1)
          .max(80)
          .refine((item) => !isPlaceholder(item)),
        24,
      ),
    )
    .transform((items) => [...new Set(items)].slice(0, limit));

export type Refined<Out> = { ok: true; value: Out } | { ok: false; reason: string };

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
