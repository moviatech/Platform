import { getTranslations } from "next-intl/server";
import { formatFullDateTime } from "@/lib/utils/format";
import { cn } from "@/lib/utils/cn";
import type { TeamMessage } from "./queries";

export async function TeamMessages({ messages, userId }: { messages: TeamMessage[]; userId: string }) {
  const t = await getTranslations("inbox.team");
  if (messages.length === 0) return <p className="px-6 py-12 text-center text-[13px] text-muted">{t("empty")}</p>;
  return (
    <ol className="flex flex-col gap-3 px-4 py-5 sm:px-6">
      {messages.map((message) => {
        const mine = message.sender_id === userId;
        return (
          <li key={message.id} className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
            {!mine && <p className="mb-1 px-1 text-[11px] text-muted">{message.sender_name}</p>}
            <p className={cn("max-w-[36rem] rounded-2xl px-4 py-2.5 text-sm break-words whitespace-pre-wrap", mine ? "bg-ink text-white" : "border border-ink/[0.08] bg-white")}>{message.body}</p>
            <p className="mt-1 px-1 text-[11px] text-muted">{formatFullDateTime(message.created_at)}</p>
          </li>
        );
      })}
    </ol>
  );
}
