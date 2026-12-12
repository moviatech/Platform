"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe, type StripeElementLocale } from "@stripe/stripe-js";
import { Button } from "@/components/ui/Button";
import { stripeAppearance } from "@/features/payments/PaymentForm";
import { finishStaffCard, startStaffCard } from "./card-actions";

function useErrorText() {
  const t = useTranslations("handover");
  const p = useTranslations("payments");
  const r = useTranslations("reservations");
  return (code: string) => (t.has(`errors.${code}`) ? t(`errors.${code}`) : p.has(`errors.${code}`) ? p(`errors.${code}`) : r.has(`errors.${code}`) ? r(`errors.${code}`) : t("errors.card_failed"));
}

function CardForm({ reservationId, onDone, onCancel }: { reservationId: string; onDone: () => void; onCancel: () => void }) {
  const t = useTranslations("handover");
  const common = useTranslations("common");
  const text = useErrorText();
  const stripe = useStripe();
  const elements = useElements();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    const result = await stripe.confirmSetup({ elements, confirmParams: { return_url: `${window.location.origin}${window.location.pathname}` }, redirect: "if_required" });
    if (result.error) {
      setError(result.error.message ?? text("card_failed"));
      setBusy(false);
      return;
    }
    const saved = await finishStaffCard(reservationId, result.setupIntent.id);
    if (saved.error) {
      setError(text(saved.error));
      setBusy(false);
      return;
    }
    onDone();
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <PaymentElement options={{ layout: "tabs", wallets: { applePay: "never", googlePay: "never", link: "never" } }} onReady={() => setReady(true)} />
      {error && (
        <p className="text-[13px] text-status-danger" role="alert">
          {error}
        </p>
      )}
      <span className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={!stripe || !ready || busy}>
          {busy ? t("savingCard") : t("saveCard")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          {common("cancel")}
        </Button>
      </span>
    </form>
  );
}

export function useStaffCard(reservationId: string) {
  const t = useTranslations("handover");
  const locale = useLocale();
  const router = useRouter();
  const text = useErrorText();
  const [setup, setSetup] = useState<{ clientSecret: string; publishableKey: string } | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const publishableKey = setup?.publishableKey;
  const stripeLocale = (locale === "zh" ? "zh" : "en") as StripeElementLocale;
  const stripePromise = useMemo(() => (publishableKey ? loadStripe(publishableKey, { locale: stripeLocale }) : null), [publishableKey, stripeLocale]);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const returned = query.get("setup_intent");
    if (!returned || query.get("redirect_status") !== "succeeded") return;
    finishStaffCard(reservationId, returned).then((saved) => {
      router.replace(window.location.pathname);
      if (saved.error) setError(saved.error);
      else router.refresh();
    });
  }, [reservationId, router]);

  const open = async () => {
    setOpening(true);
    setError(null);
    const started = await startStaffCard(reservationId);
    setOpening(false);
    if (started.clientSecret && started.publishableKey) setSetup({ clientSecret: started.clientSecret, publishableKey: started.publishableKey });
    else setError(started.error ?? "card_failed");
  };

  const trigger = (
    <Button type="button" size="sm" variant="secondary" onClick={open} disabled={opening || Boolean(setup)}>
      {t("enterCard")}
    </Button>
  );

  const message = error ? (
    <p className="text-[13px] text-status-danger" role="alert">
      {text(error)}
    </p>
  ) : null;

  const panel =
    setup && stripePromise ? (
      <div className="rounded-xl border border-ink/10 bg-white p-4">
        <Elements stripe={stripePromise} options={{ clientSecret: setup.clientSecret, appearance: stripeAppearance, locale: stripeLocale }}>
          <CardForm
            reservationId={reservationId}
            onCancel={() => setSetup(null)}
            onDone={() => {
              setSetup(null);
              router.refresh();
            }}
          />
        </Elements>
      </div>
    ) : null;

  return { trigger, message, panel };
}
