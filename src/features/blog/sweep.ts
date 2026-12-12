import "server-only";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { mediaBucket } from "./media";

const minAgeDays = 7;

const perRun = 100;

export async function sweepMedia() {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("blog_media_orphans", { p_days: minAgeDays, p_limit: perRun });
  if (error) throw new Error(error.message);
  const paths = ((data ?? []) as Array<{ name?: unknown }>).map((row) => row.name).filter((name): name is string => typeof name === "string" && name.length > 0);
  if (!paths.length) return 0;
  const { data: removed, error: failed } = await supabase.storage.from(mediaBucket).remove(paths);
  if (failed) throw new Error(failed.message);
  const count = removed?.length ?? 0;
  if (count) await audit({ actorType: "SYSTEM", action: "blog.media_swept", entityType: "blog_media", entityId: null, metadata: { removed: count, paths: paths.slice(0, 20) } });
  return count;
}
