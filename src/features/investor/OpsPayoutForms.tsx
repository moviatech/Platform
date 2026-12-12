"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { FieldWrap, Input, Select } from "@/components/ui/Field";
import { MoneyInput } from "@/components/ui/FormattedInput";
import { markWithdrawalPaid, recordPayout, revealBankAccount, reviewBankRequest, reviewWithdrawal, type BankReviewState, type PayoutState } from "./ops-payout-actions";
import { payoutMethods } from "./ui";

function Feedback({ state }: { state: PayoutState }) {
  const t = useTranslations("investors.payouts");
  if (state.error) return <span className="text-[12px] text-status-danger">{t(`errors.${state.error}`)}</span>;
  return null;
}

export function ReviewWithdrawalForm({ id }: { id: string }) {
  const t = useTranslations("investors.payouts");
  const [state, action, pending] = useActionState<PayoutState, FormData>(reviewWithdrawal, {});
  if (state.ok) return <span className="text-[12px] text-status-available">{state.awaiting ? t("awaitingSecond") : t("approved")}</span>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Input name="note" maxLength={1000} placeholder={t("note")} className="h-8 w-44 text-[12px]" />
      <Button type="submit" name="decision" value="approve" size="sm" variant="gold" className="h-8" disabled={pending}>
        {t("approve")}
      </Button>
      <Button type="submit" name="decision" value="decline" size="sm" variant="danger" className="h-8" disabled={pending} onClick={(event) => !confirm(t("confirmDecline")) && event.preventDefault()}>
        {t("decline")}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function MarkPaidForm({ id }: { id: string }) {
  const t = useTranslations("investors.payouts");
  const [state, action, pending] = useActionState<PayoutState, FormData>(markWithdrawalPaid, {});
  if (state.ok) return <span className="text-[12px] text-status-available">{t("paid")}</span>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      {state.error === "negative" && <input type="hidden" name="negative" value="1" />}
      <Input name="reference" required maxLength={120} defaultValue={state.reference} placeholder={t("reference")} className="h-8 w-48 text-[12px]" />
      <Button type="submit" size="sm" className="h-8" disabled={pending} onClick={(event) => !confirm(t("confirmPaid")) && event.preventDefault()}>
        {t("markPaid")}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function RecordPayoutForm({ investorId, availableCents, today }: { investorId: string; availableCents: number; today: string }) {
  const t = useTranslations("investors.payouts");
  const [state, action, pending] = useActionState<PayoutState, FormData>(recordPayout, {});
  const [method, setMethod] = useState<string>("ZELLE");
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState("");
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-[9rem_8rem_10rem_minmax(0,1fr)]">
      <input type="hidden" name="investorId" value={investorId} />
      <FieldWrap label={t("amount")} htmlFor="payoutAmount">
        <MoneyInput id="payoutAmount" name="amount" required defaultValue={availableCents > 0 ? (availableCents / 100).toFixed(2) : ""} placeholder="$" />
      </FieldWrap>
      <FieldWrap label={t("method")} htmlFor="payoutMethod">
        <Select id="payoutMethod" name="method" value={method} onChange={(event) => setMethod(event.target.value)}>
          {payoutMethods.map((item) => (
            <option key={item} value={item}>
              {t(`methods.${item}`)}
            </option>
          ))}
        </Select>
      </FieldWrap>
      <FieldWrap label={t("paidOn")} htmlFor="payoutDate">
        <Input id="payoutDate" name="paidOn" type="date" required max={today} value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />
      </FieldWrap>
      <FieldWrap label={t("reference")} htmlFor="payoutReference">
        <Input id="payoutReference" name="reference" maxLength={120} value={reference} onChange={(event) => setReference(event.target.value)} />
      </FieldWrap>
      <div className="flex items-center gap-2 sm:col-span-4">
        <Button type="submit" size="sm" variant="secondary" disabled={pending} onClick={(event) => !confirm(t("confirmRecord")) && event.preventDefault()}>
          {t("recordSubmit")}
        </Button>
        {state.ok ? <span className="text-[13px] text-status-available">✓</span> : <Feedback state={state} />}
      </div>
    </form>
  );
}

export function ReviewBankRequestForm({ id, request }: { id: string; request: "add" | "remove" }) {
  const t = useTranslations("investors.payouts");
  const c = useTranslations("investors.company.bank");
  const [state, action, pending] = useActionState<BankReviewState, FormData>(reviewBankRequest, {});
  if (state.ok) return <span className="text-[12px] text-status-available">✓</span>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="request" value={request} />
      <Input name="note" maxLength={1000} placeholder={t("note")} aria-label={t("note")} className="h-8 w-44 text-[12px]" />
      <Button type="submit" name="decision" value="approve" size="sm" variant="gold" className="h-8" disabled={pending} onClick={(event) => request === "remove" && !confirm(c("confirmRemove")) && event.preventDefault()}>
        {t("approve")}
      </Button>
      <Button type="submit" name="decision" value="decline" size="sm" variant="danger" className="h-8" disabled={pending} onClick={(event) => request === "add" && !confirm(c("confirmDecline")) && event.preventDefault()}>
        {t("decline")}
      </Button>
      {state.error && <span className="text-[12px] text-status-danger">{t(`errors.${state.error}`)}</span>}
    </form>
  );
}

export function RevealAccountForm({ id }: { id: string }) {
  const t = useTranslations("investors.payouts");
  const [state, action, pending] = useActionState<PayoutState, FormData>(revealBankAccount, {});
  if (state.ok) {
    return (
      <span className="font-mono text-[12px] text-ink">
        {t("routing")} {state.routing} · {t("accountNumber")} {state.account}
      </span>
    );
  }
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" size="sm" variant="secondary" className="h-8" disabled={pending}>
        {t("reveal")}
      </Button>
      <Feedback state={state} />
    </form>
  );
}
