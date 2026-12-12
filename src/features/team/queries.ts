import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";

export type TeamViewer = { userId: string; locationIds: string[] | null };

export type TeamThread = {
  id: string;
  kind: "ALL" | "LOCATION" | "DIRECT";
  location_id: string | null;
  members: string[] | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_sender_id: string | null;
  last_sender_name: string | null;
  unread: number;
};

export type TeamMessage = { id: string; thread_id: string; sender_id: string | null; sender_name: string; body: string; created_at: string };

export type Colleague = { user_id: string; display_name: string; active: boolean };

export async function fetchTeamThreads(viewer: TeamViewer): Promise<TeamThread[]> {
  const { data } = await createAdminClient().rpc("staff_chat_threads", { p_user: viewer.userId, p_locations: viewer.locationIds });
  const rows = (data ?? []) as TeamThread[];
  const order = { ALL: 0, LOCATION: 1, DIRECT: 2 };
  return rows
    .filter((row) => row.kind !== "DIRECT" || row.last_message_at)
    .sort((a, b) => (a.kind === "DIRECT" && b.kind === "DIRECT" ? String(b.last_message_at).localeCompare(String(a.last_message_at)) : order[a.kind] - order[b.kind]));
}

export const listTeamThreads = cache(fetchTeamThreads);

export const countTeamUnread = cache(async (viewer: TeamViewer) => (await listTeamThreads(viewer)).reduce((sum, row) => sum + row.unread, 0));

export function threadVisible(viewer: TeamViewer, thread: Pick<TeamThread, "kind" | "location_id" | "members">) {
  if (thread.kind === "ALL") return true;
  if (thread.kind === "DIRECT") return (thread.members ?? []).includes(viewer.userId);
  return viewer.locationIds === null || (Boolean(thread.location_id) && viewer.locationIds.includes(thread.location_id as string));
}

export async function getTeamThread(viewer: TeamViewer, id: string): Promise<TeamThread | null> {
  const { data } = await createAdminClient().from("staff_threads").select("id, kind, location_id, members, last_message_at, last_message_preview, last_sender_id, last_sender_name").eq("id", id).maybeSingle();
  if (!data || !threadVisible(viewer, data as TeamThread)) return null;
  return { ...(data as Omit<TeamThread, "unread">), unread: 0 };
}

export async function listTeamMessages(threadId: string, limit = 300): Promise<TeamMessage[]> {
  const { data } = await createAdminClient().from("staff_chat_messages").select("id, thread_id, sender_id, sender_name, body, created_at").eq("thread_id", threadId).order("created_at", { ascending: false }).limit(limit);
  return ((data ?? []) as TeamMessage[]).reverse();
}

export async function markTeamThreadRead(userId: string, threadId: string) {
  await createAdminClient().from("staff_thread_reads").upsert({ thread_id: threadId, user_id: userId, read_at: new Date().toISOString() }, { onConflict: "thread_id,user_id" });
}

export const listColleagues = cache(async (): Promise<Colleague[]> => {
  const { data } = await createAdminClient().from("staff_members").select("user_id, display_name, active").order("display_name");
  return (data ?? []) as Colleague[];
});

export const directKey = (a: string, b: string) => [a, b].sort().join(":");
