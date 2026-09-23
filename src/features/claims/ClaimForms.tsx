"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { useReveal } from "@/components/ui/useReveal";
import { addDamageClaim, chargeDamageClaim, resendClaimEmail, setClaimAmount, type ClaimState } from "./actions";

export function AddClaimForm({ reservationId }: { reservationId: string }) {
  const t = useTranslations("damage");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<ClaimState, FormData>(addDamageClaim, {});
  const reveal = useReveal(state);
  if (!reveal.open) {
    return (
      <Button type="button" size="sm" variant="secondary" onClick={reveal.show}>
        {t("open")}
      </Button>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="reservationId" value={reservationId} />
      <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2">
        <Input name="damageAmount" inputMode="decimal" required autoFocus placeholder={t("amount")} aria-label={t("amount")} className="h-9 text-[13px]" />
        <Input name="damageDescription" required minLength={3} maxLength={2000} placeholder={t("description")} aria-label={t("description")} className="h-9 text-[13px]" />
      </div>
      {state.error && <span className="text-[12px] text-status-danger">{t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : state.error}</span>}
      <span className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {t("add")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={reveal.hide} disabled={pending}>
          {common("cancel")}
        </Button>
      </span>
    </form>
  );
}

export function SetAmountForm({ claimId }: { claimId: string }) {
  const t = useTranslations("damage");
  const [state, action, pending] = useActionState<ClaimState, FormData>(setClaimAmount, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="claimId" value={claimId} />
      <Input name="damageAmount" inputMode="decimal" required placeholder={t("amount")} aria-label={t("amount")} className="h-8 w-28 text-[13px]" />
      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
        {t("add")}
      </Button>
      {state.error && <span className="text-[12px] text-status-danger">{t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : state.error}</span>}
    </form>
  );
}

export function ResendClaimButton({ claimId }: { claimId: string }) {
  const t = useTranslations("damage");
  const [state, action, pending] = useActionState<ClaimState, FormData>(resendClaimEmail, {});
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="claimId" value={claimId} />
      <Button type="submit" size="sm" variant="ghost" disabled={pending}>
        {t("resend")}
      </Button>
      {state.ok && <span className="text-[12px] text-status-available">{t("resent")}</span>}
      {state.error && <span className="text-[12px] text-status-danger">{t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : state.error}</span>}
    </form>
  );
}

export function ChargeClaimButton({ claimId }: { claimId: string }) {
  const t = useTranslations("damage");
  const p = useTranslations("payments");
  const [state, action, pending] = useActionState<ClaimState, FormData>(chargeDamageClaim, {});
  if (state.ok) return <p className="text-[12px] text-status-available">{state.pending ? p("pendingApproval") : t("charged")}</p>;
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="claimId" value={claimId} />
      <Button type="submit" size="sm" disabled={pending}>
        {t("charge")}
      </Button>
      {state.error && <span className="text-[12px] text-status-danger">{p.has(`errors.${state.error}`) ? p(`errors.${state.error}`) : t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : state.error}</span>}
    </form>
  );
}
