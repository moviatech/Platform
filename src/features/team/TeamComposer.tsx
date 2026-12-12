"use client";

import { useActionState, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { sendTeamMessage, type TeamSendState } from "./actions";

export function TeamComposer({ threadId }: { threadId: string }) {
  const t = useTranslations("inbox");
  const [body, setBody] = useState("");
  const [state, action, pending] = useActionState<TeamSendState, FormData>(async (previous, form) => {
    const next = await sendTeamMessage(previous, form);
    if (next.sent) setBody("");
    return next;
  }, {});
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={action} className="flex items-end gap-2 border-t border-ink/[0.07] bg-white p-3 sm:px-5">
      <input type="hidden" name="threadId" value={threadId} />
      <textarea
        name="body"
        required
        maxLength={4000}
        rows={2}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder={t("team.placeholder")}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            if (!pending && body.trim()) form.current?.requestSubmit();
          }
        }}
        className="min-h-11 w-full resize-y rounded-xl border border-ink/10 bg-white px-3.5 py-2.5 text-sm placeholder:text-muted/70 focus:border-gold/60 focus:ring-4 focus:ring-gold/10 focus:outline-none"
      />
      <div className="flex shrink-0 flex-col items-end gap-1">
        {state.error && (
          <span className="text-xs text-status-danger" role="alert">
            {state.error === "failed" ? t("sendFailed") : t("invalid")}
          </span>
        )}
        <Button type="submit" size="sm" variant="primary" disabled={pending}>
          {pending ? t("sending") : t("send")}
        </Button>
      </div>
    </form>
  );
}
