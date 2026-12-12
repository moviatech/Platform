"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { useReveal } from "@/components/ui/useReveal";
import type { ReservationActionState } from "./actions";
import { addAdjustment } from "./edit-actions";

export function AdjustmentForm({ reservationId }: { reservationId: string }) {
  const t = useTranslations("reservations");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<ReservationActionState, FormData>(addAdjustment, {});
  const reveal = useReveal(state);
  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-ink/[0.08] pt-3">
      {reveal.open ? (
        <form action={action} className="flex flex-col gap-2">
          <input type="hidden" name="reservationId" value={reservationId} />
          <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2">
            <Select name="kind" defaultValue="fee" className="h-9" aria-label={t("edit.kind")}>
              <option value="fee">{t("edit.fee")}</option>
              <option value="discount">{t("edit.discount")}</option>
            </Select>
            <Input name="amount" inputMode="decimal" required placeholder={t("edit.amount")} className="h-9" />
          </div>
          <Input name="description" required minLength={2} maxLength={120} placeholder={t("edit.description")} className="h-9 w-full" />
          {state.error && (
            <p className="text-[12px] text-status-danger" role="alert">
              {t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : state.error}
            </p>
          )}
          <span className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {t("edit.add")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={reveal.hide} disabled={pending}>
              {common("cancel")}
            </Button>
          </span>
        </form>
      ) : (
        <span className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" variant="secondary" onClick={reveal.show}>
            {t("edit.adjustOpen")}
          </Button>
          {state.pending && <span className="text-[12px] text-status-available">{t("edit.pendingApproval")}</span>}
        </span>
      )}
    </div>
  );
}
