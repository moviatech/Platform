import { SubmitButton } from "@/components/ui/SubmitButton";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/ops/PageHeader";
import { ButtonLink } from "@/components/ui/Button";
import { ConversationList } from "@/features/inbox/ConversationList";
import { InboxTabs, messagesHome, seesNotifications } from "@/features/inbox/InboxTabs";
import { listConversations, listStaffDirectory, type InboxFilters } from "@/features/inbox/queries";
import { countUnreadStaff, listStaffNotifications } from "@/features/notifications/center";
import { seesInvestorConversations } from "@/lib/auth/scope";
import { NotificationList } from "@/features/notifications/NotificationList";
import { can, getStaffSession } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Inbox" };

type Props = { searchParams: Promise<InboxFilters & { view?: string }> };

export default async function InboxPage({ searchParams }: Props) {
  const session = await getStaffSession();
  const { view, ...filters } = await searchParams;
  const notifications = view === "notifications";
  if (notifications ? !seesNotifications(session) : !can(session, "inbox.view")) redirect(messagesHome(session));
  const t = await getTranslations("inbox");

  const [conversations, notificationRows, unreadNotifications, staff] = await Promise.all([
    notifications ? Promise.resolve([]) : listConversations(filters, session.userId, seesInvestorConversations(session)),
    notifications ? listStaffNotifications(session) : Promise.resolve([]),
    notifications ? countUnreadStaff(session) : 0,
    notifications ? Promise.resolve([]) : listStaffDirectory(),
  ]);

  return (
    <>
      <PageHeader
        title={t("title")}
        actions={
          notifications ? (
            unreadNotifications > 0 ? (
              <form action="/inbox/notifications/read-all" method="post">
                <SubmitButton className="rounded-pill px-3 py-1.5 text-[13px] text-charcoal hairline hover:border-ink/25">
                  {t("tabs.readAll")}
                </SubmitButton>
              </form>
            ) : undefined
          ) : (
            <div className="flex items-center gap-2">
              {conversations.some((item) => item.unread) && (
                <form action="/inbox/read-all" method="post">
                  <SubmitButton className="rounded-pill px-3 py-1.5 text-[13px] text-charcoal hairline hover:border-ink/25">
                    {t("tabs.readAll")}
                  </SubmitButton>
                </form>
              )}
              {can(session, "inbox.reply") && (
                <ButtonLink href="/inbox/new" size="sm">
                  {t("outreach.new")}
                </ButtonLink>
              )}
            </div>
          )
        }
      />
      <InboxTabs session={session} active={notifications ? "notifications" : "conversations"} />
      {notifications ? (
        <NotificationList items={notificationRows} />
      ) : (
        <div className="grid gap-5 lg:h-[calc(100dvh-14rem)] lg:grid-cols-[20rem_minmax(0,1fr)]">
          <ConversationList conversations={conversations} filters={filters} staff={staff} canManage={can(session, "inbox.manage")} />
          <div className="card hidden items-center justify-center text-[13px] text-muted lg:flex">{t("pick")}</div>
        </div>
      )}
    </>
  );
}
