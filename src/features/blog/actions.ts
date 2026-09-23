"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth/staff";
import { createAdminClient } from "@/lib/supabase/admin";
import { maxFeatured } from "./queries";

const slugInput = z.string().regex(/^[a-z0-9-]{1,120}$/);

type Patch = { featured: boolean; featured_at: string | null };

async function apply(rawSlug: string, action: string, patch: Patch) {
  const session = await requirePermission("blog.manage");
  const parsed = slugInput.safeParse(rawSlug);
  if (!parsed.success) return;
  const slug = parsed.data;
  const supabase = createAdminClient();
  if (patch.featured) {
    const { count } = await supabase.from("blog_posts").select("slug", { count: "exact", head: true }).eq("featured", true).eq("hidden", false).eq("source", "cms").neq("slug", slug);
    if ((count ?? 0) >= maxFeatured) return;
  }
  const update = supabase.from("blog_posts").update(patch).eq("slug", slug);
  const { data, error } = await (patch.featured ? update.eq("hidden", false) : update).select("slug");
  if (error || !data?.length) return;
  await audit({
    actorUserId: session.userId,
    actorType: "STAFF",
    action,
    entityType: "blog_post",
    entityId: slug,
    metadata: { by: session.displayName },
  });
  revalidatePath("/ops/marketing/blog", "layout");
}

export async function setFeatured(slug: string) {
  await apply(slug, "blog.featured", { featured: true, featured_at: new Date().toISOString() });
}

export async function clearFeatured(slug: string) {
  await apply(slug, "blog.unfeatured", { featured: false, featured_at: null });
}
