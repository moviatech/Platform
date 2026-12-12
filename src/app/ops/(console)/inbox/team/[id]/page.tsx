import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/ops/PageHeader";
import { InboxTabs } from "@/features/inbox/InboxTabs";
import { ScrollToEnd } from "@/features/inbox/ScrollToEnd";
import { LiveRefresh } from "@/features/team/LiveRefresh";
import { loadThreadNames } from "@/features/team/names";
import { fetchTeamThreads, getTeamThread, listTeamMessages, markTeamThreadRead } from "@/features/team/queries";
import { TeamComposer } from "@/features/team/TeamComposer";
import { TeamList, threadTitle } from "@/features/team/TeamList";
import { TeamMessages } from "@/features/team/TeamMessages";
import { getStaffSession } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Team" };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TeamThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getStaffSession();
  const { id } = await params;
  if (!uuid.test(id)) notFound();
  const thread = await getTeamThread(session, id);
  if (!thread) notFound();
  await markTeamThreadRead(session.userId, id);
  const [t, threads, names, messages] = await Promise.all([getTranslations("inbox"), fetchTeamThreads(session), loadThreadNames(), listTeamMessages(id)]);
  const listed = threads.some((item) => item.id === id) ? threads : [{ ...thread, unread: 0 }, ...threads];

  return (
    <>
      <PageHeader title={t("title")} />
      <InboxTabs session={session} active="team" teamCount={threads.reduce((sum, item) => sum + (item.id === id ? 0 : item.unread), 0)} />
      <div className="grid gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="hidden min-h-0 lg:flex lg:h-[70dvh] lg:flex-col">
          <TeamList threads={listed} names={names} userId={session.userId} activeId={id} />
        </div>
        <section className="card flex min-h-[70dvh] min-w-0 flex-col overflow-hidden lg:h-[70dvh] lg:min-h-0">
          <header className="border-b border-ink/[0.07] px-4 py-3.5 sm:px-6">
            <Link href="/inbox/team" className="mb-1 inline-block text-xs text-muted hover:text-ink lg:hidden">
              ← {t("tabs.team")}
            </Link>
            <h1 className="truncate text-base font-semibold">{threadTitle(thread, names, session.userId)}</h1>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto bg-pearl/40">
            <TeamMessages messages={messages} userId={session.userId} />
            <ScrollToEnd dep={messages[messages.length - 1]?.id ?? ""} />
          </div>
          <TeamComposer threadId={id} />
        </section>
      </div>
      <LiveRefresh />
    </>
  );
}
