import "server-only";
import { z } from "zod";
import { getArticle } from "@/features/blog/articles";
import type { ArticleDraft, LiveArticle } from "@/features/blog/blocks";
import { loadActiveConfig } from "@/features/booking/service";
import { businessFacts } from "@/features/inbox/knowledge";
import { createAdminClient } from "@/lib/supabase/admin";
import { aiMockBase } from "./ai-math";
import { aiScope, askAi, type AiActor, type AiFailure } from "./ai";
import { zoneDay } from "./dates";
import { googleStatus } from "./google/config";
import { loadArticles } from "./overview";
import {
  blockText,
  currentRules,
  plainMarkdown,
  policyFactsLimit,
  policyInstructions,
  policyKey,
  policyPrompt,
  policySchema,
  policySentences,
  refinePolicy,
  refineReview,
  reviewFacts,
  reviewInstructions,
  reviewKey,
  reviewPrompt,
  reviewSchema,
  type PolicyFacts,
  type PolicyIssue,
  type ReviewLang,
  type ReviewQuery,
  type ReviewResult,
} from "./review-math";
import { loadArticleQueries } from "./search";
import { topicArticles } from "./topics-math";

export type ReviewStatus = "created" | "exists" | "missing" | "empty" | AiFailure;

export type StoredReview = { rev: number; createdAt: string; result: ReviewResult };

export type StoredPolicy = { rev: number; pricingVersion: number; createdAt: string; checked: number; issues: PolicyIssue[] };

const langs: ReviewLang[] = ["zh", "en"];

const storedReview = z.object({
  zh: z.object({ titles: z.array(z.string()), seoDescription: z.string().nullable() }),
  en: z.object({ titles: z.array(z.string()), seoDescription: z.string().nullable() }),
  links: z.array(z.object({ locale: z.enum(["zh", "en"]), target: z.string(), anchor: z.string(), reason: z.string() })),
  mismatches: z.array(z.string()),
  brand: z.array(z.object({ locale: z.enum(["zh", "en"]), quote: z.string(), note: z.string() })),
});

const storedIssue = z.object({ locale: z.enum(["zh", "en"]), sentence: z.string(), problem: z.string(), current: z.string() });

const storedPolicy = z.object({ checked: z.number(), issues: z.array(storedIssue) });

const testArticles = () => Boolean(aiMockBase(process.env.MARKETING_AI_BASE));

async function latest(task: "review" | "policy", slug: string) {
  const { data, error } = await createAdminClient()
    .from("marketing_ai_outputs")
    .select("key, content, facts, created_at")
    .eq("scope", aiScope())
    .eq("task", task)
    .like("key", `${slug}:%`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function exists(task: "review" | "policy", key: string) {
  const { data, error } = await createAdminClient().from("marketing_ai_outputs").select("id").eq("scope", aiScope()).eq("task", task).eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

async function save(task: "review" | "policy", key: string, facts: Record<string, unknown>, content: Record<string, unknown>, actor: AiActor) {
  const { error } = await createAdminClient()
    .from("marketing_ai_outputs")
    .upsert({ scope: aiScope(), task, key, facts, content, flags: [], created_at: new Date().toISOString(), created_by: actor?.id ?? null, created_by_name: actor?.name ?? null }, { onConflict: "scope,task,key" });
  if (error) throw new Error(error.message);
}

export async function loadReviewState(slug: string): Promise<{ review: StoredReview | null; policy: StoredPolicy | null }> {
  const [review, policy] = await Promise.all([latest("review", slug), latest("policy", slug)]);
  const reviewContent = review ? storedReview.safeParse(review.content) : null;
  const policyContent = policy ? storedPolicy.safeParse(policy.content) : null;
  const keyParts = (key: unknown) => String(key ?? "").split(":").map(Number);
  const revOf = (task: "review" | "policy", key: unknown) => (currentRules(task, String(key ?? "")) ? (keyParts(key)[1] ?? 0) : -1);
  return {
    review: review && reviewContent?.success ? { rev: revOf("review", review.key), createdAt: String(review.created_at), result: reviewContent.data } : null,
    policy: policy && policyContent?.success ? { rev: revOf("policy", policy.key), pricingVersion: keyParts(policy.key)[2] ?? 0, createdAt: String(policy.created_at), checked: policyContent.data.checked, issues: policyContent.data.issues } : null,
  };
}

async function articleQueries(slug: string, published: boolean): Promise<ReviewQuery[]> {
  if (!published || !googleStatus().search) return [];
  try {
    return (await loadArticleQueries(slug)).value.map((line) => ({ key: line.key, impressions: line.impressions }));
  } catch {
    return [];
  }
}

export async function runReview(slug: string, actor: AiActor, now = new Date()): Promise<{ status: ReviewStatus }> {
  const article = await getArticle(slug);
  if (!article) return { status: "missing" };
  const key = reviewKey(slug, article.rev);
  if (await exists("review", key)) return { status: "exists" };
  const draft = article.draft as ArticleDraft;
  if (!langs.some((lang) => draft[lang].markdown.trim())) return { status: "empty" };
  const [queries, rows] = await Promise.all([articleQueries(slug, article.status === "PUBLISHED"), loadArticles(createAdminClient())]);
  const articles = topicArticles(rows, now).map(({ slug: item, titleZh, titleEn }) => ({ slug: item, titleZh, titleEn }));
  const facts = reviewFacts(slug, draft, queries, articles);
  const result = await askAi({ task: "review", instructions: reviewInstructions, prompt: reviewPrompt(facts), schema: reviewSchema, maxTokens: 2500, actor, refine: (value) => refineReview(value, facts) });
  if (!result.ok) return { status: result.error };
  const cleaned: ReviewResult = result.value;
  await save("review", key, { rev: article.rev, queries: facts.queries.length, articles: facts.articles.length }, cleaned, actor);
  return { status: "created" };
}

function draftText(draft: ArticleDraft, lang: ReviewLang) {
  return [draft[lang].title, draft[lang].excerpt, plainMarkdown(draft[lang].markdown)].join("\n");
}

function liveText(live: LiveArticle, lang: ReviewLang) {
  return [live[lang].title, live[lang].excerpt, blockText(live[lang].blocks ?? [])].join("\n");
}

async function policyText() {
  return (await businessFacts()).slice(0, policyFactsLimit);
}

async function checkText(input: { slug: string; rev: number; text: (lang: ReviewLang) => string; pricingVersion: number; source: "draft" | "live"; actor: AiActor; now: Date }): Promise<{ status: ReviewStatus }> {
  const key = policyKey(input.slug, input.rev, input.pricingVersion);
  if (await exists("policy", key)) return { status: "exists" };
  const sentences = langs.flatMap((lang) => policySentences(input.text(lang), 30).map((text) => ({ locale: lang, text })));
  const facts = { rev: input.rev, pricingVersion: input.pricingVersion, source: input.source, sentences: sentences.length };
  if (!sentences.length) {
    await save("policy", key, facts, { checked: 0, issues: [] }, input.actor);
    return { status: "created" };
  }
  const data: PolicyFacts = { today: zoneDay(input.now), pricingVersion: input.pricingVersion, policy: await policyText(), sentences };
  const result = await askAi({ task: "policy", instructions: policyInstructions, prompt: policyPrompt(data), schema: policySchema, maxTokens: 2000, actor: input.actor, refine: (value, reply) => refinePolicy(value, sentences, reply.alone) });
  if (!result.ok) return { status: result.error };
  const issues: PolicyIssue[] = result.value;
  await save("policy", key, facts, { checked: sentences.length, issues }, input.actor);
  return { status: "created" };
}

export async function runPolicy(slug: string, actor: AiActor, now = new Date()): Promise<{ status: ReviewStatus }> {
  const article = await getArticle(slug);
  if (!article) return { status: "missing" };
  const config = await loadActiveConfig();
  const draft = article.draft as ArticleDraft;
  return checkText({ slug, rev: article.rev, text: (lang) => draftText(draft, lang), pricingVersion: config.version, source: "draft", actor, now });
}

type LiveRow = { slug: string; live_summary: Partial<Record<ReviewLang, { title?: string }>> | null; live_rev: number | null; publish_at: string | null };

async function liveArticles(now: Date): Promise<LiveRow[]> {
  const { data, error } = await createAdminClient()
    .from("blog_articles")
    .select("slug, live_summary, live_rev, publish_at")
    .eq("status", "PUBLISHED")
    .not("live", "is", null)
    .lte("publish_at", now.toISOString())
    .filter("slug", testArticles() ? "like" : "not.like", "zz-mkt-%")
    .order("publish_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as LiveRow[];
}

async function policyKeys(keys: string[]) {
  if (!keys.length) return new Map<string, unknown>();
  const { data, error } = await createAdminClient().from("marketing_ai_outputs").select("key, content, created_at").eq("scope", aiScope()).eq("task", "policy").in("key", keys);
  if (error) throw new Error(error.message);
  return new Map((data ?? []).map((row) => [String(row.key), row]));
}

export async function checkNextLive(actor: AiActor, skip: string[] = [], now = new Date()): Promise<{ status: ReviewStatus | "done"; slug: string | null; left: number }> {
  const config = await loadActiveConfig();
  const rows = (await liveArticles(now)).filter((row) => row.live_rev);
  const done = await policyKeys(rows.map((row) => policyKey(row.slug, row.live_rev as number, config.version)));
  const due = rows.filter((row) => !done.has(policyKey(row.slug, row.live_rev as number, config.version)) && !skip.includes(row.slug));
  const next = due[0];
  if (!next) return { status: "done", slug: null, left: 0 };
  const article = await getArticle(next.slug);
  if (!article?.live || article.live_rev !== next.live_rev) return { status: "failed", slug: next.slug, left: due.length - 1 };
  const live = article.live;
  const { status } = await checkText({ slug: next.slug, rev: next.live_rev as number, text: (lang) => liveText(live, lang), pricingVersion: config.version, source: "live", actor, now });
  return { status, slug: next.slug, left: due.length - 1 };
}

export type StaleArticle = { slug: string; title: string; checkedAt: string; issues: PolicyIssue[] };

export async function staleArticles(locale: ReviewLang, now = new Date()): Promise<StaleArticle[]> {
  const config = await loadActiveConfig();
  const rows = (await liveArticles(now)).filter((row) => row.live_rev);
  const found = await policyKeys(rows.map((row) => policyKey(row.slug, row.live_rev as number, config.version)));
  return rows.flatMap((row) => {
    const stored = found.get(policyKey(row.slug, row.live_rev as number, config.version)) as { content: unknown; created_at: string } | undefined;
    const parsed = stored ? storedPolicy.safeParse(stored.content) : null;
    if (!parsed?.success || !parsed.data.issues.length) return [];
    const summary = row.live_summary ?? {};
    return [{ slug: row.slug, title: summary[locale]?.title || summary.zh?.title || row.slug, checkedAt: String(stored?.created_at), issues: parsed.data.issues }];
  });
}
