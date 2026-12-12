"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { useReveal } from "@/components/ui/useReveal";
import { paymentAction, type PaymentActionState } from "@/features/payments/actions";
import { offlineMethods } from "@/features/payments/method";
import { formatMoney } from "@/lib/utils/format";
import { pickupPayment } from "./actions";
import { useStaffCard } from "./StaffCardEntry";
import type { PickupPayState } from "./types";

type Props = {
  reservationId: string;
  holdCents: number;
  holdAuthorized: boolean;
  rentDueCents: number;
  hasCard: boolean;
  payNow: boolean;
  canOffline: boolean;
};

const row = "flex flex-wrap items-center justify-between gap-x-4 gap-y-2";

function OfflineForm({ reservationId, dueCents, close }: { reservationId: string; dueCents: number; close: () => void }) {
  const p = useTranslations("payments");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<PaymentActionState, FormData>(async (previous, form) => {
    const next = await paymentAction(previous, form);
    if (next.ok) close();
    return next;
  }, {});
  return (
    <form action={action} className="grid gap-2 rounded-xl bg-pearl/60 p-3 sm:grid-cols-[7rem_minmax(0,1fr)]">
      <input type="hidden" name="intent" value="offline" />
      <input type="hidden" name="kind" value="RENTAL" />
      <input type="hidden" name="reservationId" value={reservationId} />
      <Input name="amount" inputMode="decimal" required defaultValue={(dueCents / 100).toFixed(2)} aria-label={p("amount")} className="h-9" />
      <Select name="method" defaultValue="ZELLE" className="h-9" aria-label={p("offline")}>
        {offlineMethods.map((method) => (
          <option key={method} value={method}>
            {p(`offlineMethod.${method}`)}
          </option>
        ))}
      </Select>
      <Input name="note" maxLength={300} placeholder={p("note")} className="h-9 sm:col-span-2" />
      <span className="flex items-center gap-2 sm:col-span-2">
        <Button type="submit" size="sm" disabled={pending}>
          {p("recordOffline")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={close} disabled={pending}>
          {common("cancel")}
        </Button>
      </span>
      {state.error && (
        <p className="text-[13px] text-status-danger sm:col-span-2" role="alert">
          {p.has(`errors.${state.error}`) ? p(`errors.${state.error}`) : state.error}
        </p>
      )}
    </form>
  );
}

export function PickupPayments({ reservationId, holdCents, holdAuthorized, rentDueCents, hasCard, payNow, canOffline }: Props) {
  const t = useTranslations("handover");
  const r = useTranslations("reservations");
  const p = useTranslations("payments");
  const [state, action] = useActionState<PickupPayState, FormData>(pickupPayment, {});
  const card = useStaffCard(reservationId);
  const offline = useReveal(state);
  const paid = rentDueCents <= 0;
  const text = (code: string) => (t.has(`errors.${code}`) ? t(`errors.${code}`) : p.has(`errors.${code}`) ? p(`errors.${code}`) : r.has(`errors.${code}`) ? r(`errors.${code}`) : code);
  const failure = (intent: PickupPayState["intent"]) =>
    state.error && state.intent === intent ? (
      <p className="w-full text-[13px] text-status-danger" role="alert">
        {text(state.error)}
      </p>
    ) : null;

  return (
    <div className="mt-2.5 flex flex-col gap-2.5">
      <form action={action} className="flex flex-col gap-2.5 text-[13px]">
        <input type="hidden" name="reservationId" value={reservationId} />
        <div className={row}>
          <span className="text-charcoal">{t("hold")}</span>
          <span className="flex items-center gap-2">
            <span className="text-muted">{formatMoney(holdCents)}</span>
            {holdAuthorized ? (
              <Badge tone="success">✓</Badge>
            ) : (
              <Button type="submit" name="intent" value="hold" size="sm" variant="secondary" disabled={!hasCard}>
                {t("authorize")}
              </Button>
            )}
          </span>
          {!holdAuthorized && failure("hold")}
        </div>
        <div className={row}>
          <span className="text-charcoal">{t("rent")}</span>
          <span className="flex items-center gap-2">
            <span className="text-muted">{paid ? r("state.PAID") : formatMoney(rentDueCents)}</span>
            {paid ? (
              <Badge tone="success">✓</Badge>
            ) : (
              <Button type="submit" name="intent" value="charge" size="sm" variant="secondary" disabled={!hasCard}>
                {t("charge")}
              </Button>
            )}
          </span>
          {!paid && failure("charge")}
        </div>
        {(!holdAuthorized || !paid) && (
          <div className="flex flex-col gap-2">
            {!hasCard && <span className="text-muted">{p("noCard")}</span>}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" name="intent" value="link" size="sm" variant="secondary">
                {payNow && !paid ? t("sendPayLink") : hasCard ? t("sendNewCardLink") : t("sendCardLink")}
              </Button>
              {canOffline && !paid && (
                <Button type="button" size="sm" variant={offline.open ? "primary" : "secondary"} onClick={offline.open ? offline.hide : offline.show}>
                  {p("offline")}
                </Button>
              )}
              {card.trigger}
            </div>
            {state.intent === "link" && state.sentTo && <span className="text-muted">{p("linkSent", { email: state.sentTo })}</span>}
            {failure("link")}
            {card.message}
          </div>
        )}
      </form>
      {canOffline && !paid && offline.open && <OfflineForm reservationId={reservationId} dueCents={rentDueCents} close={offline.hide} />}
      {(!holdAuthorized || !paid) && card.panel}
    </div>
  );
}
