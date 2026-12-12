import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export type WorkKind = "handover" | "prep";
export type WorkState = { mine: boolean; holderName: string; startedAt: string; minutes: number };

export const workSeconds = 180;

export async function enterWork(kind: WorkKind, entityId: string, user: { userId: string; displayName: string }, take = false): Promise<WorkState & { previous?: string }> {
  const supabase = createAdminClient();
  const previous = take ? (await supabase.from("work_locks").select("holder, holder_name").eq("kind", kind).eq("entity_id", entityId).maybeSingle()).data : null;
  const { data, error } = await supabase.rpc("enter_work", { p_kind: kind, p_entity_id: entityId, p_user_id: user.userId, p_name: user.displayName, p_take: take, p_seconds: workSeconds });
  if (error) throw new Error(error.message);
  const row = ((data ?? []) as Array<{ lock_holder: string; lock_name: string; lock_started: string }>)[0];
  if (!row) return { mine: true, holderName: user.displayName, startedAt: new Date().toISOString(), minutes: 0 };
  return {
    mine: row.lock_holder === user.userId,
    holderName: row.lock_name,
    startedAt: row.lock_started,
    minutes: Math.max(0, Math.floor((Date.now() - Date.parse(row.lock_started)) / 60000)),
    ...(previous && previous.holder !== user.userId ? { previous: previous.holder_name as string } : {}),
  };
}

