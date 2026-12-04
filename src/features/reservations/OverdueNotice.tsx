"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { sendOverdueNotice, type ReservationActionState } from "./actions";

export function OverdueNoticeButton({ reservationId }: { reservationId: string }) {
  const t = useTranslations("reservations");
  const [state, action, pending] = useActionState<ReservationActionState, FormData>(sendOverdueNotice, {});
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="reservationId" value={reservationId} />
      {state.error && <span className="text-[12px] text-status-danger">{t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : state.error}</span>}
      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
        {t("overdue.send")}
      </Button>
    </form>
  );
}
