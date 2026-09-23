import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { aiScope, jobStaleMs, readAiJob, startAiJob, type AiActor, type AiFailure } from "./ai";
import { trendsTask } from "./ai-math";
import { zoneDay } from "./dates";
import { googleSettings } from "./google/config";
import { loadArticles } from "./overview";
import { gatherFacts } from "./topics";
import { topicArticles } from "./topics-math";
import { nothingFound, refineTrends, trendsInstructions, trendsPrompt, trendsSchema, type Trend, type TrendFacts } from "./trends-math";

export type TrendsStatus = "started" | "pending" | "created" | "exists" | "none" | "forbidden" | "cooldown" | AiFailure;

const failedAs = (error: AiFailure, reason?: string): TrendsStatus => (error === "invalid" && nothingFound.includes(reason ?? "") ? "none" : error);

export type StoredTrends = { key: string; createdAt: string; trends: Trend[] };

const task = trendsTask;

const reuseMs = 20 * 3600 * 1000;

const cooldownMs = 5 * 60 * 1000;

const savingMs = 30000;

const storedTrend = z.object({
  titleZh: z.string(),
  titleEn: z.string(),
  angle: z.string(),
  why: z.string(),
  keywordsZh: z.array(z.string()),
  keywordsEn: z.array(z.string()),
  source: z.object({ url: z.string(), title: z.string() }),
});

export async function loadTrends(): Promise<StoredTrends | null> {
  const { data, error } = await createAdminClient().from("marketing_ai_outputs").select("key, content, created_at").eq("scope", aiScope()).eq("task", task).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const parsed = z.object({ trends: z.array(storedTrend) }).safeParse(data.content);
  return parsed.success ? { key: String(data.key), createdAt: String(data.created_at), trends: parsed.data.trends } : null;
}

const openWindowMs = 24 * 3600 * 1000;

export async function openTrendRun(now = new Date()): Promise<{ id: string; startedAt: string } | null> {
  const { data, error } = await createAdminClient()
    .from("marketing_ai_runs")
    .select("id, started_at")
    .eq("scope", aiScope())
    .eq("task", task)
    .is("finished_at", null)
    .not("job", "is", null)
    .gte("started_at", new Date(now.getTime() - openWindowMs).toISOString())
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { id: String(data.id), startedAt: String(data.started_at) } : null;
}

async function coolingDown(latest: StoredTrends | null, now: Date) {
  const { data, error } = await createAdminClient().from("marketing_ai_runs").select("started_at").eq("scope", aiScope()).eq("task", task).order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return false;
  const started = Date.parse(String(data.started_at));
  return !(latest !== null && Date.parse(latest.createdAt) >= started) && now.getTime() - started < cooldownMs;
}

async function trendFacts(site: string | null, now: Date): Promise<TrendFacts> {
  const facts = site ? await gatherFacts(site, now) : null;
  const articles = facts?.articles ?? topicArticles(await loadArticles(createAdminClient()), now);
  return {
    today: zoneDay(now),
    region: "Southern California: Irvine, Orange County, Los Angeles",
    articles: articles.map(({ slug, titleZh, titleEn }) => ({ slug, titleZh, titleEn })),
    queries: (facts?.queries ?? []).slice(0, 20).map((item) => item.query),
  };
}

export async function startTrends({ force = false, limited = false, actor = null, now = new Date() }: { force?: boolean; limited?: boolean; actor?: AiActor; now?: Date } = {}): Promise<{ status: TrendsStatus; runId?: string }> {
  const open = await openTrendRun(now);
  if (open && now.getTime() - Date.parse(open.startedAt) < jobStaleMs) return { status: "started", runId: open.id };
  if (open) {
    const old = await checkTrends(open.id, actor, now);
    if (old.status === "pending") return { status: "started", runId: open.id };
    if (old.status === "created") return { status: "created" };
  }
  const latest = await loadTrends();
  if (!force && latest && now.getTime() - Date.parse(latest.createdAt) < reuseMs) return { status: "exists" };
  if (limited && (await coolingDown(latest, now))) return { status: "cooldown" };
  const facts = await trendFacts(googleSettings().site, now);
  const started = await startAiJob({ task, instructions: trendsInstructions, prompt: trendsPrompt(facts), maxTokens: 6000, actor });
  if (!started.ok) return { status: started.error };
  return { status: "started", runId: started.runId };
}

export async function checkTrends(runId: string, actor: AiActor, now = new Date()): Promise<{ status: TrendsStatus }> {
  const read = await readAiJob(runId, task, trendsSchema, refineTrends, now);
  if (read.status === "pending") return { status: "pending" };
  if (read.status === "closed") {
    if (!read.ok) return { status: failedAs(read.error, read.reason) };
    const { data: saved, error } = await createAdminClient().from("marketing_ai_outputs").select("id").eq("scope", aiScope()).eq("task", task).eq("facts->>run", runId).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    if (saved) return { status: "created" };
    return { status: now.getTime() - Date.parse(read.finishedAt) < savingMs ? "pending" : "failed" };
  }
  if (read.status === "failed") return { status: failedAs(read.error, read.reason) };
  const trends = read.value;
  const { error } = await createAdminClient()
    .from("marketing_ai_outputs")
    .upsert({ scope: aiScope(), task, key: zoneDay(now), facts: { run: runId, searched: read.sources.length, sources: trends.map((trend) => trend.source) }, content: { trends }, flags: [], created_at: new Date().toISOString(), created_by: actor?.id ?? null, created_by_name: actor?.name ?? null }, { onConflict: "scope,task,key" });
  if (error) throw new Error(error.message);
  return { status: "created" };
}
