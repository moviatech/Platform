import "server-only";
import type { ZodType } from "zod";
import { AiError, aiConfigured, aiPausedUntil, generateWithUsage, readWithSources, startWithSources, waitSeconds, type AiSource, type SourcedJob } from "@/lib/ai/openai";
import { createAdminClient } from "@/lib/supabase/admin";
import { aiMockBase, failureDetail, jobFailure, monthStart, monthlyLimit, readJson, tokenTotals, tokenUse, trendsLimit, trendsTask, type Refined, type TokenUse } from "./ai-math";
import { googleSettings } from "./google/config";

export type AiFailure = "not_configured" | "paused" | "capped" | "busy" | "invalid" | "timeout" | "quota" | "failed";

export type AiActor = { id: string; name: string } | null;

export type AiState = { configured: boolean; paused: boolean; used: number; limit: number; trendsUsed: number; trendsLimit: number };

const timeoutMs = 20000;

const staleMs = 60000;

export function aiScope() {
  const { property, site } = googleSettings();
  return `${property ?? ""}|${site ?? ""}`;
}

export const aiSettingsKey = (scope: string) => `ai:settings:${scope}`;

const mockBase = () => aiMockBase(process.env.MARKETING_AI_BASE);

export async function aiState(now = new Date()): Promise<AiState> {
  const scope = aiScope();
  const supabase = createAdminClient();
  const since = monthStart(now);
  const [setting, runs, trends] = await Promise.all([
    supabase.from("marketing_sync_state").select("value").eq("key", aiSettingsKey(scope)).maybeSingle(),
    supabase.from("marketing_ai_runs").select("id", { count: "exact", head: true }).eq("scope", scope).gte("started_at", since),
    supabase.from("marketing_ai_runs").select("id", { count: "exact", head: true }).eq("scope", scope).eq("task", trendsTask).gte("started_at", since),
  ]);
  if (setting.error) throw new Error(setting.error.message);
  if (runs.error) throw new Error(runs.error.message);
  if (trends.error) throw new Error(trends.error.message);
  return {
    configured: Boolean(mockBase()) || aiConfigured,
    paused: aiPausedUntil() > Date.now(),
    used: runs.count ?? 0,
    limit: monthlyLimit(setting.data?.value),
    trendsUsed: trends.count ?? 0,
    trendsLimit: trendsLimit(setting.data?.value),
  };
}

export async function aiTokens(now = new Date()) {
  const { data, error } = await createAdminClient().from("marketing_ai_runs").select("input_tokens, output_tokens").eq("scope", aiScope()).gte("started_at", monthStart(now)).not("input_tokens", "is", null).limit(5000);
  if (error) throw new Error(error.message);
  return tokenTotals(data ?? []);
}

async function send(task: string, instructions: string, prompt: string, maxTokens: number): Promise<{ text: string; usage: TokenUse | null }> {
  const base = mockBase();
  if (!base) {
    const made = await generateWithUsage({ instructions, prompt, maxTokens, timeoutMs });
    return { text: made.text, usage: tokenUse(made.usage) };
  }
  const response = await fetch(`${base}/generate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ task, instructions, prompt, maxTokens }),
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((cause: unknown) => {
    throw new AiError(cause instanceof Error && ["TimeoutError", "AbortError"].includes(cause.name) ? "timeout" : "unreachable");
  });
  const body = (await response.json().catch(() => null)) as { text?: unknown; usage?: unknown } | null;
  if (!response.ok) throw new AiError(response.status >= 500 ? "unavailable" : `HTTP ${response.status}`);
  if (typeof body?.text !== "string" || !body.text.trim()) throw new AiError("empty");
  return { text: body.text, usage: tokenUse(body.usage) };
}

function failureOf(cause: unknown): AiFailure {
  const message = cause instanceof AiError ? cause.message : "";
  if (message === "not_configured") return "not_configured";
  if (message === "timeout") return "timeout";
  if (message === "quota") return "quota";
  if (message === "rate_limited") return "paused";
  return "failed";
}

function causeFailure(cause: unknown): { failure: AiFailure; detail: string } {
  const known = failureOf(cause);
  const detail = cause instanceof AiError ? `${cause.message} ${cause.detail ?? ""}`.trim() : "";
  if (known !== "failed") return { failure: known, detail: failureDetail(known, cause instanceof AiError ? (cause.detail ?? "") : "") };
  return jobFailure(detail, waitSeconds(detail));
}

type Claim = { ok: true; id: string } | { ok: false; error: AiFailure };

async function claim(task: string, inputChars: number, actor: AiActor, staleAfterMs: number): Promise<Claim> {
  const state = await aiState();
  if (!state.configured) return { ok: false, error: "not_configured" };
  if (state.paused) return { ok: false, error: "paused" };
  if (state.used >= state.limit) return { ok: false, error: "capped" };
  if (task === trendsTask && state.trendsUsed >= state.trendsLimit) return { ok: false, error: "capped" };
  const supabase = createAdminClient();
  const scope = aiScope();
  const { error: stale } = await supabase
    .from("marketing_ai_runs")
    .update({ finished_at: new Date().toISOString(), ok: false, error: "stale" })
    .eq("scope", scope)
    .eq("task", task)
    .is("finished_at", null)
    .lt("started_at", new Date(Date.now() - staleAfterMs).toISOString());
  if (stale) return { ok: false, error: "failed" };
  const { data: run, error } = await supabase
    .from("marketing_ai_runs")
    .insert({ scope, task, input_chars: inputChars, actor: actor?.id ?? null, actor_name: actor?.name ?? null })
    .select("id")
    .single();
  if (error?.code === "23505") return { ok: false, error: "busy" };
  if (error || !run) return { ok: false, error: "failed" };
  const since = monthStart(new Date());
  const month = () => supabase.from("marketing_ai_runs").select("id", { count: "exact", head: true }).eq("scope", scope).gte("started_at", since);
  const [all, own] = await Promise.all([month(), task === trendsTask ? month().eq("task", trendsTask) : null]);
  const counted = all.error ?? own?.error ?? null;
  if (counted || (all.count ?? 0) > state.limit || (own !== null && (own.count ?? 0) > state.trendsLimit)) {
    await supabase.from("marketing_ai_runs").delete().eq("id", run.id);
    return { ok: false, error: counted ? "failed" : "capped" };
  }
  return { ok: true, id: String(run.id) };
}

async function close(id: string, failure: AiFailure | null, detail: string | null, outputChars: number, usage: TokenUse | null = null) {
  const { data, error } = await createAdminClient()
    .from("marketing_ai_runs")
    .update({ finished_at: new Date().toISOString(), ok: failure === null, error: detail ?? failure, output_chars: outputChars, input_tokens: usage?.input ?? null, output_tokens: usage?.output ?? null })
    .eq("id", id)
    .is("finished_at", null)
    .select("id");
  if (error) console.error("[marketing:ai]", "run not closed");
  return Boolean(data?.length);
}

type AskInput<Value> = { task: string; instructions: string; prompt: string; schema: ZodType<Value>; maxTokens: number; actor: AiActor };

type Asked<Out> = { ok: true; value: Out } | { ok: false; error: AiFailure };

type Reply = { alone: boolean };

export async function askAi<Value, Out>(input: AskInput<Value> & { refine: (value: Value, reply: Reply) => Refined<Out> }): Promise<Asked<Out>>;
export async function askAi<Value>(input: AskInput<Value>): Promise<Asked<Value>>;
export async function askAi<Value, Out>(input: AskInput<Value> & { refine?: (value: Value, reply: Reply) => Refined<Out> }): Promise<Asked<Value | Out>> {
  const claimed = await claim(input.task, input.instructions.length + input.prompt.length, input.actor, staleMs);
  if (!claimed.ok) return claimed;
  let text = "";
  let usage: TokenUse | null = null;
  let failure: AiFailure | null = null;
  try {
    const made = await send(input.task, input.instructions, input.prompt, input.maxTokens);
    text = made.text;
    usage = made.usage;
  } catch (cause) {
    failure = failureOf(cause);
  }
  const parsed = failure ? null : readJson(text, input.schema);
  let refined: Refined<Value | Out> | null = parsed;
  if (parsed?.ok && input.refine) {
    try {
      refined = input.refine(parsed.value, { alone: parsed.alone });
    } catch {
      refined = { ok: false, reason: "refine" };
    }
  }
  if (refined && !refined.ok) failure = "invalid";
  await close(claimed.id, failure, refined && !refined.ok ? `invalid:${refined.reason}` : null, text.length, usage);
  if (failure || !refined?.ok) return { ok: false, error: failure ?? "invalid" };
  return { ok: true, value: refined.value };
}

export const jobStaleMs = 240000;

const readGiveUpMs = 3600000;

async function startJob(task: string, instructions: string, prompt: string, maxTokens: number) {
  const base = mockBase();
  if (!base) return (await startWithSources({ instructions, prompt, maxTokens, timeoutMs: 15000 })).id;
  const response = await fetch(`${base}/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ task, instructions, prompt, maxTokens }), signal: AbortSignal.timeout(15000) }).catch(() => {
    throw new AiError("unreachable");
  });
  const body = (await response.json().catch(() => null)) as { id?: unknown } | null;
  if (!response.ok || typeof body?.id !== "string") throw new AiError(response.status >= 500 ? "unavailable" : "empty");
  return body.id;
}

async function readJob(id: string): Promise<SourcedJob> {
  const base = mockBase();
  if (!base) return readWithSources(id);
  const response = await fetch(`${base}/read?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10000) }).catch(() => {
    throw new AiError("unreachable");
  });
  const body = (await response.json().catch(() => null)) as SourcedJob | null;
  if (!response.ok || !body || typeof body.status !== "string") throw new AiError("unavailable");
  return body;
}

export async function startAiJob(input: { task: string; instructions: string; prompt: string; maxTokens: number; actor: AiActor }): Promise<{ ok: true; runId: string } | { ok: false; error: AiFailure }> {
  const claimed = await claim(input.task, input.instructions.length + input.prompt.length, input.actor, jobStaleMs);
  if (!claimed.ok) return claimed;
  let job: string;
  try {
    job = await startJob(input.task, input.instructions, input.prompt, input.maxTokens);
  } catch (cause) {
    const { failure, detail } = causeFailure(cause);
    await close(claimed.id, failure, detail, 0);
    return { ok: false, error: failure };
  }
  const { error } = await createAdminClient().from("marketing_ai_runs").update({ job }).eq("id", claimed.id);
  if (error) {
    await close(claimed.id, "failed", null, 0);
    return { ok: false, error: "failed" };
  }
  return { ok: true, runId: claimed.id };
}

export type Refine<Value, Out> = (value: Value, sources: AiSource[]) => Refined<Out>;

export type JobRead<Out> = { status: "pending" } | { status: "closed"; ok: boolean; error: AiFailure; reason?: string; finishedAt: string } | { status: "done"; value: Out; sources: AiSource[] } | { status: "failed"; error: AiFailure; reason?: string };

const failures: AiFailure[] = ["not_configured", "paused", "capped", "busy", "invalid", "timeout", "quota", "failed"];

function storedFailure(error: unknown): AiFailure {
  const head = String(error ?? "").split(":")[0];
  if (head === "stale") return "timeout";
  return failures.find((item) => item === head) ?? "failed";
}

export async function readAiJob<Value, Out>(runId: string, task: string, schema: ZodType<Value>, refine: Refine<Value, Out>, now = new Date()): Promise<JobRead<Out>> {
  const { data: run, error } = await createAdminClient().from("marketing_ai_runs").select("id, job, started_at, finished_at, ok, error").eq("id", runId).eq("scope", aiScope()).eq("task", task).maybeSingle();
  if (error) throw new Error(error.message);
  if (!run || !run.job) return { status: "failed", error: "failed" };
  const closed = async (): Promise<JobRead<Out>> => {
    const { data: row } = await createAdminClient().from("marketing_ai_runs").select("finished_at, ok, error").eq("id", runId).maybeSingle();
    if (!row?.finished_at) return { status: "failed", error: "failed" };
    return { status: "closed", ok: row.ok === true, error: storedFailure(row.error), reason: String(row.error ?? "").split(":").slice(1).join(":"), finishedAt: String(row.finished_at) };
  };
  if (run.finished_at) return closed();
  let job: SourcedJob;
  try {
    job = await readJob(String(run.job));
  } catch (cause) {
    const { failure, detail } = causeFailure(cause);
    const passing = failure === "timeout" || (cause instanceof AiError && ["unreachable", "unavailable"].includes(cause.message));
    if (passing && now.getTime() - Date.parse(String(run.started_at)) < readGiveUpMs) return { status: "pending" };
    if (passing) return (await close(runId, "timeout", failureDetail("timeout", cause instanceof AiError ? cause.message : ""), 0)) ? { status: "failed", error: "timeout" } : closed();
    return (await close(runId, failure, detail, 0)) ? { status: "failed", error: failure } : closed();
  }
  if (job.status === "pending") {
    if (now.getTime() - Date.parse(String(run.started_at)) < jobStaleMs) return { status: "pending" };
    return (await close(runId, "timeout", null, 0)) ? { status: "failed", error: "timeout" } : closed();
  }
  if (job.status === "failed") {
    const { failure, detail } = jobFailure(job.error, waitSeconds(job.error));
    return (await close(runId, failure, detail, 0)) ? { status: "failed", error: failure } : closed();
  }
  const sources = [...(Array.isArray(job.sources) ? job.sources : []), ...(Array.isArray(job.searched) ? job.searched : [])];
  const parsed = readJson(job.text, schema);
  const refined = parsed.ok ? refine(parsed.value, sources) : parsed;
  const won = await close(runId, refined.ok ? null : "invalid", refined.ok ? null : `invalid:${refined.reason}`, job.text.length, tokenUse(job.usage));
  if (!won) return closed();
  if (!refined.ok) return { status: "failed", error: "invalid", reason: refined.reason };
  return { status: "done", value: refined.value, sources };
}
