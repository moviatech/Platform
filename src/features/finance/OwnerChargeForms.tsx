"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { FieldWrap, Input } from "@/components/ui/Field";
import { MoneyInput } from "@/components/ui/FormattedInput";
import { formatMoney } from "@/lib/utils/format";
import { chargeOwner, releaseOwner, type OwnerChargeState } from "./owner-charge-actions";
import { Popup, usePopupClose } from "./Popup";

type Owner = { name: string; number: string; chargedCents: number };

function useClosing(run: (previous: OwnerChargeState, form: FormData) => Promise<OwnerChargeState>) {
  const close = usePopupClose();
  return useActionState<OwnerChargeState, FormData>(async (previous, form) => {
    const next = await run(previous, form);
    if (next.ok) close();
    return next;
  }, {});
}

function OwnerName({ owner }: { owner: Owner }) {
  return (
    <p className="text-[14px]">
      {owner.name}
      <span className="ml-2 text-[12px] text-muted">{owner.number}</span>
    </p>
  );
}

function Failure({ state }: { state: OwnerChargeState }) {
  const t = useTranslations("expenses.errors");
  return state.error ? <span className="text-[13px] text-status-danger">{t(state.error)}</span> : null;
}

function ChargeForm({ id, amountCents, memo, owner }: { id: string; amountCents: number; memo: string; owner: Owner }) {
  const t = useTranslations("expenses");
  const [note, setNote] = useState(memo);
  const [state, action, pending] = useClosing(chargeOwner);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="id" value={id} />
      <OwnerName owner={owner} />
      <FieldWrap label={t("amount")} htmlFor={`owner-amount-${id}`}>
        <MoneyInput id={`owner-amount-${id}`} name="amount" required defaultValue={(amountCents / 100).toFixed(2)} />
      </FieldWrap>
      <FieldWrap label={t("owner.memo")} htmlFor={`owner-memo-${id}`}>
        <Input id={`owner-memo-${id}`} name="memo" required minLength={2} maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} />
      </FieldWrap>
      <div className="flex items-center gap-4">
        <Button type="submit" size="sm" disabled={pending}>
          {t("owner.charge")}
        </Button>
        <Failure state={state} />
      </div>
    </form>
  );
}

function ReleaseForm({ id, owner }: { id: string; owner: Owner }) {
  const t = useTranslations("expenses.owner");
  const [state, action, pending] = useClosing(releaseOwner);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="id" value={id} />
      <OwnerName owner={owner} />
      <p className="text-xl font-semibold tabular-nums">{formatMoney(owner.chargedCents)}</p>
      <div className="flex items-center gap-4">
        <Button type="submit" size="sm" variant="danger" disabled={pending}>
          {t("release")}
        </Button>
        <Failure state={state} />
      </div>
    </form>
  );
}

export function OwnerCharge({ id, amountCents, voided, memo, owner, manage }: { id: string; amountCents: number; voided: boolean; memo: string; owner: Owner; manage: boolean }) {
  const t = useTranslations("expenses.owner");
  const charged = owner.chargedCents !== 0;
  const label = t(charged ? "charged" : "charge", { amount: formatMoney(owner.chargedCents) });
  if (!manage) return charged ? <span className="text-[12px] text-muted">{label}</span> : null;
  if (!charged && voided) return null;
  return (
    <Popup name={`owner-${id}`} trigger="link" label={label} title={t(charged ? "share" : "charge")}>
      {charged ? <ReleaseForm id={id} owner={owner} /> : <ChargeForm id={id} amountCents={amountCents} memo={memo} owner={owner} />}
    </Popup>
  );
}
