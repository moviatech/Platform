import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Field";
import { CsvLink } from "@/components/ops/CsvLink";
import { PageHeader } from "@/components/ops/PageHeader";
import { zonedParts } from "@/features/booking/time";
import { LedgerStatus, LedgerTabs } from "@/features/finance/ledger/LedgerChrome";
import { loadOwnerYear } from "@/features/finance/owner-queries";
import { isYear } from "@/features/finance/owners";
import { firstPeriodDate, parsePeriod, periodKinds, switchPeriod } from "@/features/finance/sales-tax";
import { loadSalesTax } from "@/features/finance/sales-tax-queries";
import { ratePercent } from "@/features/pricing/quote";
import { can, requirePagePermission } from "@/lib/auth/staff";
import { cn } from "@/lib/utils/cn";
import { formatMoney } from "@/lib/utils/format";

export const metadata: Metadata = { title: "Tax" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function TaxPage({ searchParams }: Props) {
  const session = await requirePagePermission("finance.view");
  const search = await searchParams;
  const today = zonedParts(new Date(), "America/Los_Angeles").date;
  const thisYear = Number(today.slice(0, 4));
  const period = parsePeriod(search.period, today);
  const year = isYear(search.year) && Number(search.year) <= thisYear ? Number(search.year) : thisYear;
  const [t, tl, to, i, locale] = await Promise.all([getTranslations("finance.taxTable"), getTranslations("finance.ledger"), getTranslations("finance.owners"), getTranslations("investors"), getLocale()]);
  const [report, owners] = await Promise.all([loadSalesTax(period, locale), loadOwnerYear(year)]);
  const exportable = can(session, "finance.export");
  const periodHref = (key: string) => `/finance/reports/tax?period=${key}&year=${year}`;
  const taxGrid = "grid min-w-[58rem] grid-cols-[minmax(0,1fr)_5rem_4rem_7rem_7rem_7rem_6rem_6rem_7rem] gap-4 px-5";
  const ownerGrid = "grid min-w-[54rem] grid-cols-[minmax(0,1.4fr)_7rem_7rem_7rem_7rem_7rem_7rem] gap-4 px-5";
  const head = "border-b border-ink/[0.07] bg-pearl/60 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase";
  const pill = "rounded-pill px-3.5 py-1.5 text-[13px] hairline hover:border-ink/25";
  const money = (cents: number) => (cents === 0 ? "—" : formatMoney(cents));
  const columns = ["sales", "taxable", "exempt", "tax", "refundTax", "due"] as const;
  const cells = (row: { salesCents: number; taxableCents: number; exemptCents: number; taxCents: number; refundTaxCents: number; dueCents: number }) => [row.salesCents, row.taxableCents, row.exemptCents, row.taxCents, -row.refundTaxCents, row.dueCents];
  const years = Array.from({ length: thisYear - 2025 }, (_, index) => thisYear - index);
  const sum = (pick: (row: (typeof owners)[number]) => number) => owners.reduce((total, row) => total + pick(row), 0);

  return (
    <>
      <PageHeader title={tl("titles.reports")} actions={<LedgerStatus />} />
      <LedgerTabs group="reports" current="tax" />
      <section data-section="sales-tax" className="mb-10">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold">
            {t("title")}
            <span className="ml-2 text-[12px] font-normal text-muted">{t("basis")}</span>
          </h2>
          {exportable && <CsvLink href={`/finance/export?kind=tax&period=${period.key}`}>{t("export")}</CsvLink>}
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {periodKinds.map((kind) => (
            <Link key={kind} href={periodHref(switchPeriod(period, kind, today).key)} aria-current={kind === period.kind ? "page" : undefined} className={cn(pill, kind === period.kind && "bg-ink text-white")}>
              {t(`kinds.${kind}`)}
            </Link>
          ))}
          <span className="mx-1 h-5 w-px bg-ink/10" />
          {period.from > firstPeriodDate && (
            <Link href={periodHref(period.previous)} className={pill}>
              ← {period.previous}
            </Link>
          )}
          <span className="px-1 text-[15px] font-semibold tabular-nums">{period.key}</span>
          {period.to < today && (
            <Link href={periodHref(period.next)} className={pill}>
              {period.next} →
            </Link>
          )}
        </div>
        <div className="card overflow-x-auto">
          <div className={cn(taxGrid, head)}>
            <span>{t("location")}</span>
            <span className="text-right">{t("rate")}</span>
            <span className="text-right">{t("orders")}</span>
            {columns.map((column) => (
              <span key={column} className="text-right">
                {t(column)}
              </span>
            ))}
          </div>
          {report.rows.length === 0 ? (
            <p className="px-5 py-8 text-center text-[13px] text-muted">{t("empty")}</p>
          ) : (
            <ul className="divide-y divide-ink/[0.06]">
              {report.rows.map((row) => (
                <li key={`${row.locationId}:${row.rateBps}`} className={cn(taxGrid, "py-2.5 text-[13px]")}>
                  <span className="truncate font-medium">{row.location}</span>
                  <span className="text-right tabular-nums">{ratePercent(row.rateBps)}</span>
                  <span className="text-right tabular-nums">{row.orders}</span>
                  {cells(row).map((cents, index) => (
                    <span key={columns[index]} className={cn("text-right tabular-nums", columns[index] === "due" && "font-medium")}>
                      {money(cents)}
                    </span>
                  ))}
                </li>
              ))}
              <li className={cn(taxGrid, "bg-pearl/60 py-2.5 text-[13px] font-semibold")}>
                <span>{t("total")}</span>
                <span />
                <span className="text-right tabular-nums">{report.total.orders}</span>
                {cells(report.total).map((cents, index) => (
                  <span key={columns[index]} className="text-right tabular-nums">
                    {money(cents)}
                  </span>
                ))}
              </li>
            </ul>
          )}
          {report.cancellationCents !== 0 && (
            <div className="flex justify-between border-t border-ink/[0.07] px-5 py-2.5 text-[13px] text-charcoal">
              <span>
                {t("cancelled")} · {report.cancelled}
              </span>
              <span className="tabular-nums">{formatMoney(report.cancellationCents)}</span>
            </div>
          )}
        </div>
      </section>
      <section data-section="owners">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold">{to("title")}</h2>
          {exportable && <CsvLink href={`/finance/export?kind=owners&year=${year}`}>{to("export")}</CsvLink>}
        </div>
        <form className="mb-4 flex flex-wrap items-end gap-3">
          <input type="hidden" name="period" value={period.key} />
          <label className="flex flex-col gap-1 text-[12px] text-muted">
            {to("year")}
            <Select name="year" defaultValue={String(year)} className="h-9 w-28">
              {years.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </Select>
          </label>
          <Button type="submit" size="sm" variant="secondary">
            {to("apply")}
          </Button>
        </form>
        <div className="card overflow-x-auto">
          <div className={cn(ownerGrid, head)}>
            <span>{to("owner")}</span>
            <span>{to("mode")}</span>
            <span className="text-right">{to("earnings")}</span>
            <span className="text-right">{to("charged")}</span>
            <span className="text-right">{to("capitalReturned")}</span>
            <span className="text-right">{to("paid")}</span>
            <span className="text-right">{to("owed")}</span>
          </div>
          {owners.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-muted">{to("empty")}</p>
          ) : (
            <ul className="divide-y divide-ink/[0.06]">
              {owners.map((row) => (
                <li key={row.id} className={cn(ownerGrid, "py-2.5 text-[13px]")}>
                  <Link href={`/investors/${row.id}`} className="min-w-0 truncate font-medium hover:text-gold">
                    {row.legal_name}
                    <span className="ml-2 text-[11px] font-normal text-muted">{row.investor_number}</span>
                  </Link>
                  <span className="text-muted">{i(`compensation.${row.compensation}`)}</span>
                  <span className="text-right tabular-nums">{formatMoney(row.earningsCents)}</span>
                  <span className="text-right tabular-nums">{money(row.chargedCents)}</span>
                  <span className="text-right tabular-nums">{row.capitalReturnedCents ? formatMoney(row.capitalReturnedCents) : "—"}</span>
                  <span className="text-right tabular-nums">{formatMoney(row.paidCents)}</span>
                  <span className="text-right tabular-nums">{formatMoney(row.owedCents)}</span>
                </li>
              ))}
              <li className={cn(ownerGrid, "py-2.5 text-[13px] font-semibold")}>
                <span>{to("total")}</span>
                <span />
                <span className="text-right tabular-nums">{formatMoney(sum((row) => row.earningsCents))}</span>
                <span className="text-right tabular-nums">{money(sum((row) => row.chargedCents))}</span>
                <span className="text-right tabular-nums">{formatMoney(sum((row) => row.capitalReturnedCents))}</span>
                <span className="text-right tabular-nums">{formatMoney(sum((row) => row.paidCents))}</span>
                <span className="text-right tabular-nums">{formatMoney(sum((row) => row.owedCents))}</span>
              </li>
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
