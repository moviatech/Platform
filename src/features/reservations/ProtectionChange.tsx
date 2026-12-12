"use client";

import { useActionState, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { useReveal } from "@/components/ui/useReveal";
import { formatMoney } from "@/lib/utils/format";
import type { ReservationActionState } from "./actions";
import { changeProtection, protectionQuotes, type ProtectionQuote } from "./protection-actions";

export function ProtectionChange({ reservationId, compact }: { reservationId: string; compact?: boolean }) {
  const t = useTranslations("reservations");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<ReservationActionState, FormData>(changeProtection, {});
  const reveal = useReveal(state);
  const [quotes, setQuotes] = useState<ProtectionQuote[] | null>(null);
  const [loading, start] = useTransition();
  const [chosen, setChosen] = useState<string | null>(null);

  const open = () =>
    start(async () => {
      const list = await protectionQuotes(reservationId).catch(() => []);
      setQuotes(list);
      setChosen(list[0]?.id ?? null);
      reveal.show();
    });

  if (!reveal.open) {
    return compact ? (
      <button type="button" onClick={open} disabled={loading} className="inline-flex items-center whitespace-nowrap rounded-pill border border-ink/10 bg-white px-2.5 py-0.5 text-[11px] font-medium text-charcoal hover:border-ink/25 disabled:opacity-50">
        {t("protectionChange.open")}
      </button>
    ) : (
      <Button type="button" size="sm" variant="secondary" onClick={open} disabled={loading} className="self-start">
        {t("protectionChange.open")}
      </Button>
    );
  }

  return (
    <form action={action} className="flex w-full basis-full flex-col gap-2.5 text-[13px]">
      <input type="hidden" name="reservationId" value={reservationId} />
      {quotes && quotes.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {quotes.map((quote) => (
            <label key={quote.id} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 hairline has-[:checked]:border-gold has-[:checked]:bg-gold/5">
              <span className="flex items-center gap-2.5">
                <input type="radio" name="protection" value={quote.id} checked={chosen === quote.id} onChange={() => setChosen(quote.id)} className="size-4 accent-[#b58b4b]" />
                {t(`protection.${quote.id}`)}
              </span>
              <span className="shrink-0 tabular-nums text-charcoal">{quote.deltaCents >= 0 ? "+" : "−"}{formatMoney(Math.abs(quote.deltaCents))}</span>
            </label>
          ))}
        </div>
      ) : (
        <p className="text-muted">{t("protectionChange.none")}</p>
      )}
      <span className="flex items-center gap-2">
        {quotes && quotes.length > 0 && (
          <Button type="submit" size="sm" disabled={pending || !chosen}>
            {t("protectionChange.apply")}
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={reveal.hide} disabled={pending}>
          {common("cancel")}
        </Button>
      </span>
      {state.error && (
        <p className="text-status-danger" role="alert">
          {t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : state.error}
        </p>
      )}
    </form>
  );
}
