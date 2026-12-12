"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getStaffSession } from "@/lib/auth/staff";
import { createAdminClient } from "@/lib/supabase/admin";
import { directKey, getTeamThread, markTeamThreadRead } from "./queries";

export type TeamSendState = { error?: "invalid" | "failed"; sent?: number };

const messageInput = z.object({ threadId: z.uuid(), body: z.string().trim().min(1).max(4000) });

export async function sendTeamMessage(previous: TeamSendState, form: FormData): Promise<TeamSendState> {
  const session = await getStaffSession();
  const parsed = messageInput.safeParse({ threadId: form.get("threadId"), body: form.get("body") });
  if (!parsed.success) return { error: "invalid" };
  const thread = await getTeamThread(session, parsed.data.threadId);
  if (!thread) return { error: "invalid" };
  const admin = createAdminClient();
  const { data, error } = await admin.from("staff_chat_messages").insert({ thread_id: thread.id, sender_id: session.userId, sender_name: session.displayName, body: parsed.data.body }).select("created_at").single();
  if (error || !data) return { error: "failed" };
  await admin
    .from("staff_threads")
    .update({ last_message_at: data.created_at, last_message_preview: parsed.data.body.replace(/\s+/g, " ").slice(0, 140), last_sender_id: session.userId, last_sender_name: session.displayName })
    .eq("id", thread.id);
  await markTeamThreadRead(session.userId, thread.id);
  revalidatePath("/ops/inbox", "layout");
  return { sent: (previous.sent ?? 0) + 1 };
}

const directInput = z.object({ userId: z.uuid() });

export async function startDirect(form: FormData) {
  const session = await getStaffSession();
  const parsed = directInput.safeParse({ userId: form.get("userId") });
  if (!parsed.success || parsed.data.userId === session.userId) redirect("/inbox/team");
  const admin = createAdminClient();
  const { data: colleague } = await admin.from("staff_members").select("user_id").eq("user_id", parsed.data.userId).eq("active", true).maybeSingle();
  if (!colleague) redirect("/inbox/team");
  const key = directKey(session.userId, parsed.data.userId);
  await admin.from("staff_threads").upsert({ kind: "DIRECT", direct_key: key, members: [session.userId, parsed.data.userId].sort() }, { onConflict: "direct_key", ignoreDuplicates: true });
  const { data: thread } = await admin.from("staff_threads").select("id").eq("direct_key", key).maybeSingle();
  redirect(thread ? `/inbox/team/${thread.id}` : "/inbox/team");
}
