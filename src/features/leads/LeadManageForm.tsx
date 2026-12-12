"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { FieldWrap, Select, Textarea } from "@/components/ui/Field";
import { useReveal } from "@/components/ui/useReveal";
import { updateLead, type LeadFormState } from "./actions";
import { leadStatuses, type Lead } from "./types";

export function LeadManageForm({ lead, editable }: { lead: Pick<Lead, "id" | "status" | "internal_notes">; editable: boolean }) {
  const t = useTranslations("leads");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<LeadFormState, FormData>(updateLead, {});
  const reveal = useReveal(state);

  if (!reveal.open) {
    return (
      <div className="flex flex-col gap-4 text-[13px]">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium tracking-wide text-charcoal">{t("detail.status")}</span>
          <span className="text-sm">{t(`status.${lead.status}`)}</span>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium tracking-wide text-charcoal">{t("detail.notes")}</span>
          <p className="whitespace-pre-wrap text-sm">{lead.internal_notes || "—"}</p>
        </div>
        {editable && (
          <Button type="button" size="sm" variant="secondary" className="self-start" onClick={reveal.show}>
            {common("edit")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={lead.id} />
      <FieldWrap label={t("detail.status")} htmlFor="status">
        <Select id="status" name="status" defaultValue={lead.status}>
          {leadStatuses.map((status) => (
            <option key={status} value={status}>
              {t(`status.${status}`)}
            </option>
          ))}
        </Select>
      </FieldWrap>
      <FieldWrap label={t("detail.notes")} htmlFor="notes" hint={t("detail.notesHint")}>
        <Textarea id="notes" name="notes" defaultValue={lead.internal_notes ?? ""} maxLength={4000} />
      </FieldWrap>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {common("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={reveal.hide}>
          {common("cancel")}
        </Button>
        {state.error && <span className="text-[13px] text-status-danger">!</span>}
      </div>
    </form>
  );
}
