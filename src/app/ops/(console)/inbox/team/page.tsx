import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/ops/PageHeader";
import { InboxTabs } from "@/features/inbox/InboxTabs";
import { LiveRefresh } from "@/features/team/LiveRefresh";
import { loadThreadNames } from "@/features/team/names";
import { fetchTeamThreads } from "@/features/team/queries";
import { TeamList } from "@/features/team/TeamList";
import { getStaffSession } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const session = await getStaffSession();
  const [t, threads, names] = await Promise.all([getTranslations("inbox"), fetchTeamThreads(session), loadThreadNames()]);

  return (
    <>
      <PageHeader title={t("title")} />
      <InboxTabs session={session} active="team" teamCount={threads.reduce((sum, item) => sum + item.unread, 0)} />
      <div className="grid gap-5 lg:h-[calc(100dvh-14rem)] lg:grid-cols-[20rem_minmax(0,1fr)]">
        <TeamList threads={threads} names={names} userId={session.userId} />
        <div className="card hidden items-center justify-center text-[13px] text-muted lg:flex">{t("pick")}</div>
      </div>
      <LiveRefresh seconds={30} />
    </>
  );
}
