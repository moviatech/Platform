import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { formatDateTime } from "@/lib/utils/format";
import { cn } from "@/lib/utils/cn";
import { startDirect } from "./actions";
import type { Colleague, TeamThread } from "./queries";

export type ThreadNames = { all: string; colleagues: Colleague[]; locations: Array<{ id: string; name: string }> };

export function threadTitle(thread: Pick<TeamThread, "kind" | "location_id" | "members">, names: ThreadNames, userId: string) {
  if (thread.kind === "ALL") return names.all;
  if (thread.kind === "LOCATION") return names.locations.find((item) => item.id === thread.location_id)?.name ?? "—";
  const other = (thread.members ?? []).find((id) => id !== userId);
  return names.colleagues.find((item) => item.user_id === other)?.display_name ?? "—";
}

type Props = { threads: TeamThread[]; names: ThreadNames; userId: string; activeId?: string };

export async function TeamList({ threads, names, userId, activeId }: Props) {
  const t = await getTranslations("inbox.team");
  const others = names.colleagues.filter((item) => item.active && item.user_id !== userId);
  return (
    <div className="card flex min-h-0 flex-col overflow-hidden">
      {others.length > 0 && (
        <form action={startDirect} className="flex gap-2 border-b border-ink/[0.07] p-3">
          <select name="userId" required defaultValue="" aria-label={t("pick")} className="h-9 min-w-0 flex-1 rounded-xl border border-ink/10 bg-white px-3 text-[13px] text-charcoal focus:border-gold/60 focus:outline-none">
            <option value="" disabled>
              {t("pick")}
            </option>
            {others.map((item) => (
              <option key={item.user_id} value={item.user_id}>
                {item.display_name}
              </option>
            ))}
          </select>
          <SubmitButton className="h-9 shrink-0 rounded-pill bg-ink px-3.5 text-[13px] font-medium text-white disabled:opacity-50">{t("direct")}</SubmitButton>
        </form>
      )}
      <ul className="min-h-0 flex-1 divide-y divide-ink/[0.06] overflow-y-auto">
        {threads.map((thread) => {
          const active = thread.id === activeId;
          const unread = !active && thread.unread > 0;
          const preview = thread.last_message_preview ? t("preview", { name: thread.last_sender_id === userId ? t("you") : (thread.last_sender_name ?? ""), text: thread.last_message_preview }) : t("empty");
          return (
            <li key={thread.id}>
              <Link href={`/inbox/team/${thread.id}`} aria-current={active ? "page" : undefined} className={cn("relative block py-3 pr-4 pl-4 transition-colors", active ? "bg-gold/[0.07]" : "hover:bg-ink/[0.025]")}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className={cn("truncate text-sm", unread ? "font-semibold" : "font-medium")}>{threadTitle(thread, names, userId)}</span>
                  {thread.last_message_at && <span className="shrink-0 text-[11px] text-muted">{formatDateTime(thread.last_message_at)}</span>}
                </div>
                <p className="mt-1 flex items-center gap-2 text-[13px]">
                  <span className={cn("min-w-0 flex-1 truncate", unread ? "text-ink" : "text-charcoal", !thread.last_message_preview && "text-muted")}>{preview}</span>
                  {unread && <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-pill bg-gold px-1.5 text-[11px] font-medium text-white">{thread.unread}</span>}
                </p>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
