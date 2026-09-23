"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { FieldWrap, Input, Textarea } from "@/components/ui/Field";
import type { DamageState } from "./damage-actions";
import { consentDamageLink, disputeDamageLink } from "./damage-link-actions";

type Props = { token: string; amountCents: number; lang: "zh" | "en"; consentText: string };

export function DamageLinkForm({ token, amountCents, lang, consentText }: Props) {
  const t = useTranslations("portal.trip.damage");
  const d = useTranslations("portal.damageLink");
  const [consent, consentAction, consenting] = useActionState<DamageState, FormData>(consentDamageLink, {});
  const [dispute, disputeAction, disputing] = useActionState<DamageState, FormData>(disputeDamageLink, {});
  const [mode, setMode] = useState<"consent" | "dispute">("consent");
  if (consent.ok) return <p className="rounded-xl bg-status-available/10 px-4 py-3 text-sm">{consent.charged ? t("charged") : t("consented")}</p>;
  if (dispute.ok) return <p className="rounded-xl bg-status-info/10 px-4 py-3 text-sm">{t("disputed")}</p>;
  const error = mode === "consent" ? consent.error : dispute.error;
  return (
    <div className="flex flex-col gap-3">
      {mode === "consent" ? (
        <form action={consentAction} className="flex flex-col gap-4">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="amountCents" value={amountCents} />
          <input type="hidden" name="lang" value={lang} />
          <label className="flex items-start gap-2.5 text-[13px] text-charcoal">
            <input type="checkbox" name="agree" required className="mt-0.5 size-4 shrink-0 accent-[#b58b4b]" />
            {consentText}
          </label>
          <FieldWrap label={d("name")} htmlFor="damageName">
            <Input id="damageName" name="name" required minLength={2} maxLength={120} autoComplete="name" />
          </FieldWrap>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="gold" disabled={consenting}>
              {t("confirm")}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setMode("dispute")}>
              {t("disputeButton")}
            </Button>
          </div>
        </form>
      ) : (
        <form action={disputeAction} className="flex flex-col gap-3">
          <input type="hidden" name="token" value={token} />
          <Textarea name="note" required maxLength={2000} placeholder={t("disputePlaceholder")} className="min-h-24" />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" disabled={disputing}>
              {t("sendDispute")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setMode("consent")}>
              {t("back")}
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p className="text-[13px] text-status-danger" role="alert">
          {d.has(`errors.${error}`) ? d(`errors.${error}`) : t.has(`errors.${error}`) ? t(`errors.${error}`) : error}
        </p>
      )}
    </div>
  );
}
