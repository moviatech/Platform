"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { can, requirePermission } from "@/lib/auth/staff";
import { createAdminClient } from "@/lib/supabase/admin";
import { aiScope, aiSettingsKey } from "./ai";
import { maxMonthlyCalls } from "./ai-math";
import { slugPattern } from "@/features/blog/blocks";
import { runBrief, type BriefStatus } from "./brief";
import { checkNextLive, loadReviewState, runPolicy, runReview, type ReviewStatus, type StoredPolicy, type StoredReview } from "./review";
import { runTopics, type TopicsStatus } from "./topics";
import { checkTrends, startTrends, type TrendsStatus } from "./trends";

const limitInput = z.union([z.number(), z.string().trim().regex(/^\d{1,4}$/).transform(Number)]).pipe(z.number().int().min(1).max(maxMonthlyCalls));

const limitsInput = z.object({ monthlyCalls: limitInput, trendsCalls: limitInput });

export async function saveAiLimits(input: unknown): Promise<{ status: "saved" | "badLimit" | "failed" }> {
  const session = await requirePermission("marketing.manage");
  const parsed = limitsInput.safeParse(input);
  if (!parsed.success) return { status: "badLimit" };
  const scope = aiScope();
  const { error } = await createAdminClient()
    .from("marketing_sync_state")
    .upsert({ key: aiSettingsKey(scope), value: parsed.data, updated_at: new Date().toISOString() });
  if (error) return { status: "failed" };
  await audit({ actorUserId: session.userId, actorType: "STAFF", action: "marketing.ai_settings_updated", entityType: "marketing_ai", entityId: null, metadata: { ...parsed.data, scope, by: session.displayName } });
  revalidatePath("/ops/marketing/insights");
  return { status: "saved" };
}

export async function regenerateBrief(): Promise<{ status: BriefStatus }> {
  const session = await requirePermission("marketing.manage");
  let status: BriefStatus = "failed";
  try {
    status = (await runBrief({ force: true, actor: { id: session.userId, name: session.displayName } })).status;
  } catch {
    status = "failed";
  }
  await audit({ actorUserId: session.userId, actorType: "STAFF", action: "marketing.brief_regenerated", entityType: "marketing_ai", entityId: null, metadata: { status, scope: aiScope(), by: session.displayName } });
  revalidatePath("/ops/marketing/insights");
  revalidatePath("/ops/marketing/overview");
  return { status };
}

export async function generateTopics(force: unknown): Promise<{ status: TopicsStatus }> {
  const session = await requirePermission("marketing.view");
  const redo = force === true;
  if (redo && !can(session, "marketing.manage")) return { status: "forbidden" };
  let status: TopicsStatus = "failed";
  try {
    status = (await runTopics({ force: redo, limited: !can(session, "marketing.manage"), actor: { id: session.userId, name: session.displayName } })).status;
  } catch {
    status = "failed";
  }
  if (status !== "exists" && status !== "cooldown") await audit({ actorUserId: session.userId, actorType: "STAFF", action: "marketing.topics_generated", entityType: "marketing_ai", entityId: null, metadata: { status, force: redo, scope: aiScope(), by: session.displayName } });
  revalidatePath("/ops/marketing/insights");
  return { status };
}

export async function findTrends(force: unknown): Promise<{ status: TrendsStatus; runId?: string }> {
  const session = await requirePermission("marketing.view");
  const redo = force === true;
  const manage = can(session, "marketing.manage");
  if (redo && !manage) return { status: "forbidden" };
  try {
    const result = await startTrends({ force: redo, limited: !manage, actor: { id: session.userId, name: session.displayName } });
    if (result.status !== "exists" && result.status !== "cooldown") await audit({ actorUserId: session.userId, actorType: "STAFF", action: "marketing.trends_started", entityType: "marketing_ai", entityId: result.runId ?? null, metadata: { status: result.status, force: redo, scope: aiScope(), by: session.displayName } });
    return result;
  } catch {
    return { status: "failed" };
  }
}

const runIdInput = z.uuid();

export async function pollTrends(runId: unknown): Promise<{ status: TrendsStatus }> {
  const session = await requirePermission("marketing.view");
  const parsed = runIdInput.safeParse(runId);
  if (!parsed.success) return { status: "failed" };
  try {
    const result = await checkTrends(parsed.data, { id: session.userId, name: session.displayName });
    if (result.status !== "pending") revalidatePath("/ops/marketing/insights");
    return result;
  } catch {
    return { status: "failed" };
  }
}

const slugInput = z.string().max(120).regex(slugPattern);

type ReviewState = { review: StoredReview | null; policy: StoredPolicy | null };

export async function articleReview(slug: unknown): Promise<ReviewState | null> {
  await requirePermission("blog.manage");
  const parsed = slugInput.safeParse(slug);
  if (!parsed.success) return null;
  try {
    return await loadReviewState(parsed.data);
  } catch {
    return null;
  }
}

async function reviewStep(kind: "review" | "policy", slug: unknown): Promise<{ status: ReviewStatus; state: ReviewState | null }> {
  const session = await requirePermission("blog.manage");
  const parsed = slugInput.safeParse(slug);
  if (!parsed.success) return { status: "missing", state: null };
  const actor = { id: session.userId, name: session.displayName };
  let status: ReviewStatus = "failed";
  try {
    status = (kind === "review" ? await runReview(parsed.data, actor) : await runPolicy(parsed.data, actor)).status;
  } catch {
    status = "failed";
  }
  if (status !== "exists" && status !== "missing") await audit({ actorUserId: session.userId, actorType: "STAFF", action: kind === "review" ? "marketing.article_reviewed" : "marketing.policy_checked", entityType: "blog_article", entityId: parsed.data, metadata: { status, scope: aiScope(), by: session.displayName } });
  if (kind === "policy" && status === "created") revalidatePath("/ops/marketing/insights");
  return { status, state: await loadReviewState(parsed.data).catch(() => null) };
}

export async function reviewArticle(slug: unknown) {
  return reviewStep("review", slug);
}

export async function checkPolicy(slug: unknown) {
  return reviewStep("policy", slug);
}

const skipInput = z.array(slugInput).max(200).catch([]);

export async function checkNextArticle(skip?: unknown): Promise<{ status: ReviewStatus | "done"; slug: string | null; left: number }> {
  const session = await requirePermission("blog.manage");
  try {
    const result = await checkNextLive({ id: session.userId, name: session.displayName }, skipInput.parse(skip ?? []));
    if (result.slug && result.status !== "exists") await audit({ actorUserId: session.userId, actorType: "STAFF", action: "marketing.policy_checked", entityType: "blog_article", entityId: result.slug, metadata: { status: result.status, source: "live", scope: aiScope(), by: session.displayName } });
    if (result.status === "created" || result.status === "done") revalidatePath("/ops/marketing/insights");
    return result;
  } catch {
    return { status: "failed", slug: null, left: 0 };
  }
}
