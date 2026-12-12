import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { visibleKinds } from "@/features/notifications/audience";
import { countUnreadStaff } from "@/features/notifications/center";
import { countTeamUnread } from "@/features/team/queries";
import { can, type StaffSession } from "@/lib/auth/staff";
import { cn } from "@/lib/utils/cn";

type Props = { session: StaffSession; active: "notifications" | "conversations" | "team"; teamCount?: number };

export const seesNotifications = (session: StaffSession) => visibleKinds(session.permissions)?.length !== 0;

export function messagesHome(session: StaffSession) {
  if (can(session, "inbox.view")) return "/inbox";
  return seesNotifications(session) ? "/inbox?view=notifications" : "/inbox/team";
}

export async function InboxTabs({ session, active, teamCount: fresh }: Props) {
  const showNotifications = seesNotifications(session);
  const [t, notificationCount, teamCount] = await Promise.all([getTranslations("inbox"), showNotifications ? countUnreadStaff(session) : 0, fresh ?? countTeamUnread(session)]);
  const tabs = [
    showNotifications && { key: "notifications" as const, label: t("tabs.notifications"), href: "/inbox?view=notifications", count: notificationCount },
    can(session, "inbox.view") && { key: "conversations" as const, label: t("tabs.conversations"), href: "/inbox", count: 0 },
    { key: "team" as const, label: t("tabs.team"), href: "/inbox/team", count: teamCount },
  ].filter((tab) => tab !== false);

  return (
    <div className="mb-4 flex gap-1.5">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          className={cn(
            "inline-flex items-center gap-2 rounded-pill px-3.5 py-1.5 text-[13px] transition-colors",
            tab.key === active ? "bg-ink text-white" : "bg-white text-charcoal hairline hover:border-ink/20",
          )}
        >
          {tab.label}
          {tab.count > 0 && (
            <span className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-pill px-1.5 text-[11px] font-medium", tab.key === active ? "bg-white/20 text-white" : "bg-gold text-white")}>
              {tab.count}
            </span>
          )}
        </Link>
      ))}
    </div>
  );
}
