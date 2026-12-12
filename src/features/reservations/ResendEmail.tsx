"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { resendReservationEmail, type ReservationActionState } from "./actions";

function SendButton({ reservationId, kind }: { reservationId: string; kind: "confirmed" | "updated" }) {
  const t = useTranslations("reservations");
  const [state, action, pending] = useActionState<ReservationActionState, FormData>(resendReservationEmail, {});
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="reservationId" value={reservationId} />
      <input type="hidden" name="kind" value={kind} />
      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
        {t(kind === "confirmed" ? "emails.resendConfirmed" : "emails.sendUpdated")}
      </Button>
      {state.ok && <span className="text-[12px] text-muted">{t("emails.sent")}</span>}
      {state.error && <span className="text-[12px] text-status-danger">{t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : state.error}</span>}
    </form>
  );
}

export function ResendEmailButtons({ reservationId, confirmed }: { reservationId: string; confirmed: boolean }) {
  return (
    <>
      {confirmed && <SendButton reservationId={reservationId} kind="confirmed" />}
      <SendButton reservationId={reservationId} kind="updated" />
    </>
  );
}
