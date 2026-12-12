import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { Logo } from "@/components/ui/Logo";
import { linkConsentText } from "@/features/claims/consent";
import { claimPhotos, resolveClaimLink } from "@/features/claims/link";
import { DamageLinkForm } from "@/features/portal/DamageLinkForm";
import { defaultLocale, isLocale, locales, type Locale } from "@/i18n/config";
import { loadMessages } from "@/i18n/messages";
import { websiteOrigin } from "@/lib/env";
import { cn } from "@/lib/utils/cn";
import { formatFullDateTime, formatMoney } from "@/lib/utils/format";

export const metadata: Metadata = { title: "Movia", robots: { index: false, follow: false } };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const languageNames: Record<Locale, string> = { zh: "中文", en: "English" };

export default async function DamageLinkPage({ params, searchParams }: Props) {
  const [{ token }, search, uiLocale] = await Promise.all([params, searchParams, getLocale()]);
  const link = await resolveClaimLink(token);
  if (!link) notFound();
  const asked = typeof search.lang === "string" ? search.lang : undefined;
  const preferred = link.claim.customer?.preferred_language ?? undefined;
  const lang: Locale = isLocale(asked) ? asked : isLocale(preferred) ? preferred : isLocale(uiLocale) ? uiLocale : defaultLocale;
  const [messages, photos] = await Promise.all([loadMessages(lang), link.state === "open" ? claimPhotos(link.claim) : Promise.resolve([])]);
  const t = createTranslator({ locale: lang, messages, namespace: "portal.trip.damage" });
  const d = createTranslator({ locale: lang, messages, namespace: "portal.damageLink" });
  const amount = formatMoney(link.claim.amount_cents);

  return (
    <div className="min-h-dvh bg-[#fafaf8] px-4 py-10">
      <div className="mx-auto w-full max-w-xl">
        <div className="mb-6 flex justify-center">
          <Logo />
        </div>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow">{link.number}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{t("title")}</h1>
          </div>
          <nav className="flex gap-2">
            {locales.map((code) => (
              <Link key={code} href={`/damage/${token}?lang=${code}`} aria-current={code === lang ? "page" : undefined} className={cn("rounded-pill px-3.5 py-1.5 text-[13px] hairline hover:border-ink/25", code === lang && "bg-ink text-white")}>
                {languageNames[code]}
              </Link>
            ))}
          </nav>
        </div>
        <section className="card flex flex-col gap-4 p-6 sm:p-8" lang={lang}>
          {link.state === "expired" ? (
            <p className="text-sm">{d("expired")}</p>
          ) : link.state === "decided" ? (
            <p className="text-sm text-charcoal">{t(`state.${link.claim.status}`, { amount })}</p>
          ) : (
            <>
              <p className="text-3xl font-semibold tracking-tight tabular-nums">{amount}</p>
              <p className="text-sm text-charcoal">{d(link.claim.ack_at ? "introAcked" : "intro", { amount })}</p>
              {link.claim.description && <p className="rounded-xl bg-pearl px-3.5 py-2.5 text-[13px] whitespace-pre-wrap text-charcoal">{link.claim.description}</p>}
              {photos.length > 0 && (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {photos.map((url) => (
                    <a key={url} href={url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg bg-pearl">
                      <Image src={url} alt="" width={240} height={240} unoptimized className="aspect-square w-full object-cover" />
                    </a>
                  ))}
                </div>
              )}
              <NextIntlClientProvider locale={lang} messages={messages}>
                <DamageLinkForm token={token} amountCents={link.claim.amount_cents} lang={lang} consentText={linkConsentText(link.claim.amount_cents, link.claim.description)[lang]} />
              </NextIntlClientProvider>
            </>
          )}
        </section>
        {link.state === "open" && link.expiresAt && <p className="mt-5 text-center text-[12px] text-muted">{d("validUntil", { at: formatFullDateTime(link.expiresAt) })}</p>}
        <p className="mt-3 text-center text-[12px]">
          <a href={`${websiteOrigin}/contact`} className="underline decoration-gold/50 underline-offset-4 hover:decoration-gold">
            contact@moviatech.ai
          </a>
        </p>
      </div>
    </div>
  );
}
