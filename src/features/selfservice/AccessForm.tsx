"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Field";
import { useReveal } from "@/components/ui/useReveal";
import { saveSelfServiceAccessAction, type AccessState } from "./actions";

type Props = { reservationId: string; link: string; note: string };

export function AccessForm({ reservationId, link, note }: Props) {
  const t = useTranslations("selfService");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<AccessState, FormData>(saveSelfServiceAccessAction, {});
  const reveal = useReveal(state);

  if (!reveal.open) {
    return (
      <div className="mt-4 flex flex-col items-start gap-2 border-t border-ink/[0.08] pt-4 text-[13px]">
        {link && <p className="max-w-full truncate text-charcoal">{link}</p>}
        {note && <p className="whitespace-pre-wrap text-charcoal">{note}</p>}
        <Button type="button" size="sm" variant="secondary" onClick={reveal.show}>
          {common("edit")}
        </Button>
      </div>
    );
  }

  return (
    <form action={action} className="mt-4 flex flex-col gap-2 border-t border-ink/[0.08] pt-4">
      <input type="hidden" name="reservationId" value={reservationId} />
      <Input name="link" type="url" defaultValue={link} placeholder={t("linkPlaceholder")} maxLength={500} autoFocus className="h-9 text-[13px]" />
      <Textarea name="note" defaultValue={note} placeholder={t("accessNotePlaceholder")} maxLength={1000} className="min-h-14 text-[13px]" />
      {state.error && !pending && <span className="text-xs text-status-danger">{t("accessError")}</span>}
      <span className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {common("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={reveal.hide} disabled={pending}>
          {common("cancel")}
        </Button>
      </span>
    </form>
  );
}
