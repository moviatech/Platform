import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { CsvLink } from "@/components/ops/CsvLink";
import { PageHeader } from "@/components/ops/PageHeader";
import { zonedParts } from "@/features/booking/time";
import { LedgerStatus, LedgerTabs } from "@/features/finance/ledger/LedgerChrome";
import { loadChecks } from "@/features/finance/ledger/views";
import { loadOffsiteStatus } from "@/features/finance/offsite-run";
import { isMonth, monthRange } from "@/features/finance/report";
import { StripeSyncButton } from "@/features/finance/StripeSyncButton";
import { loadStripeMonth } from "@/features/finance/stripe-sync";
import { can, requirePagePermission } from "@/lib/auth/staff";
import { cn } from "@/lib/utils/cn";
import { formatDate, formatDateTime, formatMoney } from "@/lib/utils/format";

export const metadata: Metadata = { title: "Checks" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ChecksPage({ searchParams }: Props) {
  const session = await requirePagePermission("finance.view");
  const search = await searchParams;
  const thisMonth = zonedParts(new Date(), "America/Los_Angeles").date.slice(0, 7);
  const month = isMonth(search.month) ? search.month : thisMonth;
  const [t, ts, tabs, data, offsite, stripe] = await Promise.all([getTranslations("finance.ledger"), getTranslations("finance.stripe"), getTranslations("finance.tabs"), loadChecks(), loadOffsiteStatus(), loadStripeMonth(month)]);
  const range = monthRange(month);
  const latest = data.runs[0];
  const grid = "grid min-w-[40rem] grid-cols-[10rem_5rem_5rem_5rem_5rem_minmax(0,1fr)] gap-4 px-5";
  const head = "border-y border-ink/[0.07] bg-pearl/60 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase";
  const summary = "flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3.5 text-[14px] hover:bg-pearl/40";
  const caret = <span className="ml-auto text-[12px] text-muted transition-transform group-open:rotate-180">▾</span>;
  const tiles: Array<[string, string]> = [
    [ts("charges"), formatMoney(stripe.summary.chargesCents)],
    [ts("refunds"), formatMoney(stripe.summary.refundsCents)],
    [ts("fees"), formatMoney(stripe.summary.feesCents)],
    [ts("net"), formatMoney(stripe.summary.netCents)],
    [ts("paidOut"), formatMoney(stripe.summary.payoutsCents)],
    [ts("balance"), stripe.balance ? formatMoney(stripe.balance.availableCents + stripe.balance.pendingCents) : "—"],
  ];
  const fees = stripe.ownerFees;
  const feeRows: Array<[string, number, number]> = [
    [ts("share"), fees.grossCents, fees.feeCents],
    ["Stripe", fees.chargedCents, fees.stripeFeeCents],
  ];
  const rateOf = (fee: number, amount: number) => (amount > 0 ? `${((fee / amount) * 100).toFixed(2)}%` : "—");
  const feeGrid = "grid min-w-[32rem] grid-cols-[minmax(0,1fr)_8rem_8rem_6rem] gap-4 px-5";
  const payoutGrid = "grid grid-cols-[minmax(0,1fr)_8rem_7rem_6rem] gap-4 px-5";
  const diffGrid = "grid min-w-[40rem] grid-cols-[9rem_minmax(0,1fr)_8rem_8rem_8rem] gap-4 px-5";

  return (
    <>
      <PageHeader title={t("titles.reports")} actions={<LedgerStatus />} />
      <LedgerTabs group="reports" current="checks" />
      <section className="card mb-6 p-5">
        <p className="mb-3 text-[13px] text-muted">{data.checks.date ? t("checks.date", { date: data.checks.date }) : t("checks.none")}</p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {data.checks.results.map((result) => (
            <li key={result.name} className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 hairline">
              <span className="text-[13px]">{t.has(`checks.names.${result.name}`) ? t(`checks.names.${result.name}`) : result.name}</span>
              <Badge tone={result.ok ? "success" : "danger"}>{result.ok ? t("checks.ok") : t("checks.failed", { count: result.count })}</Badge>
            </li>
          ))}
          <li className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 hairline" data-offsite={`${offsite.copied}/${offsite.total}/${offsite.late}`}>
            <span className="text-[13px]">{t("checks.offsite")}</span>
            <Badge tone={offsite.late ? "danger" : offsite.copied === offsite.total ? "success" : "info"}>{offsite.late ? t("checks.offsiteLate", { count: offsite.late }) : `${offsite.copied}/${offsite.total}`}</Badge>
          </li>
        </ul>
      </section>
      <div className="grid gap-4">
        <details open={"month" in search} data-section="stripe" className="card group overflow-hidden">
          <summary className={summary}>
            <span className="font-medium">{tabs("stripe")}</span>
            <span className="text-[13px] text-muted">· {month}</span>
            {stripe.configured && !stripe.live && <Badge tone="warning">{ts("testMode")}</Badge>}
            {stripe.mismatches.length > 0 && <Badge tone="danger">{`${ts("differences")} ${stripe.mismatches.length}`}</Badge>}
            {caret}
          </summary>
          <div className="px-5 pb-5">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <form className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-[12px] text-muted">
                  {ts("month")}
                  <Input type="month" name="month" defaultValue={month} max={thisMonth} className="h-9" />
                </label>
                <Button type="submit" size="sm" variant="secondary">
                  {ts("apply")}
                </Button>
              </form>
              <span className="flex flex-wrap items-center gap-2">
                {stripe.syncedAt && <span className="text-[12px] text-muted">{`${ts("synced")} ${formatDateTime(stripe.syncedAt)}`}</span>}
                {can(session, "finance.export") && (
                  <CsvLink href={`/finance/export?from=${range.from}&to=${range.to}&kind=stripe`}>
                    {ts("export")}
                  </CsvLink>
                )}
                {can(session, "finance.review") && <StripeSyncButton full={!stripe.syncedAt} />}
              </span>
            </div>
            {!stripe.configured ? (
              <p className="py-8 text-center text-sm text-muted">{ts("errors.not_configured")}</p>
            ) : (
              <>
                <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {tiles.map(([label, value]) => (
                    <div key={label} className="rounded-lg px-4 py-3 hairline">
                      <p className="text-xs text-muted">{label}</p>
                      <p className="mt-1 text-[17px] font-semibold tabular-nums">{value}</p>
                    </div>
                  ))}
                </div>
                <div className="mb-4 overflow-x-auto rounded-lg hairline" data-owner-fees={fees.orders}>
                  <div className={cn(feeGrid, "border-b border-ink/[0.07] bg-pearl/60 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase")}>
                    <span>{`${ts("ownerFees")} · ${ts("orderCount", { count: fees.orders })}`}</span>
                    <span className="text-right">{ts("amount")}</span>
                    <span className="text-right">{ts("fees")}</span>
                    <span className="text-right">{ts("rate")}</span>
                  </div>
                  <ul className="divide-y divide-ink/[0.06]">
                    {feeRows.map(([label, amount, fee]) => (
                      <li key={label} className={cn(feeGrid, "py-2.5 text-[13px]")}>
                        <span>{label}</span>
                        <span className="text-right tabular-nums">{formatMoney(amount)}</span>
                        <span className="text-right tabular-nums">{formatMoney(fee)}</span>
                        <span className="text-right tabular-nums">{rateOf(fee, amount)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="mb-4 overflow-hidden rounded-lg hairline">
                  <div className={cn(payoutGrid,"border-b border-ink/[0.07] bg-pearl/60 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase")}>
                    <span>{ts("payouts")}</span>
                    <span className="text-right">{ts("amount")}</span>
                    <span className="text-right">{ts("items")}</span>
                    <span className="text-right">{ts("status")}</span>
                  </div>
                  {stripe.payouts.length === 0 ? (
                    <p className="px-5 py-6 text-center text-sm text-muted">{ts("noPayouts")}</p>
                  ) : (
                    <ul className="divide-y divide-ink/[0.06]">
                      {stripe.payouts.map((payout) => (
                        <li key={payout.id} className={cn(payoutGrid, "py-2.5 text-[13px]")}>
                          <span>{payout.arrival_date ? formatDate(payout.arrival_date) : "—"}</span>
                          <span className="text-right font-medium tabular-nums">{formatMoney(payout.amount_cents)}</span>
                          <span className="text-right tabular-nums">{payout.transactions || "—"}</span>
                          <span className="text-right">
                            <Badge tone={payout.status === "paid" ? "success" : payout.status === "failed" || payout.status === "canceled" ? "danger" : "warning"}>{payout.status}</Badge>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="overflow-x-auto rounded-lg hairline">
                  <div className={cn(diffGrid, "border-b border-ink/[0.07] bg-pearl/60 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase")}>
                    <span>
                      {ts("differences")} · {stripe.mismatches.length}
                    </span>
                    <span>{ts("reference")}</span>
                    <span>{ts("order")}</span>
                    <span className="text-right">Stripe</span>
                    <span className="text-right">{ts("system")}</span>
                  </div>
                  {stripe.mismatches.length === 0 ? (
                    <p className="px-5 py-6 text-center text-sm text-muted">{ts("allMatched", { count: stripe.matched })}</p>
                  ) : (
                    <ul className="divide-y divide-ink/[0.06]">
                      {stripe.mismatches.slice(0, 100).map((item) => (
                        <li key={`${item.kind}:${item.reference}`} className={cn(diffGrid, "py-2.5 text-[13px]")}>
                          <span>
                            <Badge tone={item.kind === "AMOUNT" ? "danger" : "warning"}>{ts(`kinds.${item.kind}`)}</Badge>
                          </span>
                          <span className="truncate text-muted">{item.reference}</span>
                          <span>{item.number ?? "—"}</span>
                          <span className="text-right tabular-nums">{item.stripeCents === null ? "—" : formatMoney(item.stripeCents)}</span>
                          <span className="text-right tabular-nums">{item.systemCents === null ? "—" : formatMoney(item.systemCents)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {stripe.mismatches.length > 0 && (
                  <p className="mt-3 text-[12px] text-muted">
                    {ts("matched", { count: stripe.matched })}
                    {stripe.mismatches.length > 100 ? ` · ${ts("more", { count: stripe.mismatches.length - 100 })}` : ""}
                  </p>
                )}
              </>
            )}
          </div>
        </details>
        <details data-section="runs" className="card group overflow-hidden">
          <summary className={summary}>
            <span className="font-medium">{t("runs.title")}</span>
            {latest && (
              <>
                <span className="text-[13px] text-muted tabular-nums">· {formatDateTime(latest.started_at)}</span>
                {latest.finished_at === null ? <Badge tone="info">…</Badge> : <Badge tone={latest.ok ? "success" : "danger"}>{latest.ok ? t("checks.ok") : t("runs.failed")}</Badge>}
              </>
            )}
            {caret}
          </summary>
          <div className="overflow-x-auto">
            <div className={cn(grid, head)}>
              <span>{t("runs.started")}</span>
              <span>{t("runs.status")}</span>
              <span className="text-right">{t("runs.ms")}</span>
              <span className="text-right">{t("runs.posted")}</span>
              <span className="text-right">{t("runs.unchanged")}</span>
              <span>{t("runs.error")}</span>
            </div>
            <ul className="divide-y divide-ink/[0.06]">
              {data.runs.map((run) => {
                const ledger = run.counts.steps?.find((step) => step.name === "ledger")?.result as { posted?: number; unchanged?: number } | undefined;
                return (
                  <li key={run.id} className={cn(grid, "py-2.5 text-[13px]")}>
                    <span className="tabular-nums">{formatDateTime(run.started_at)}</span>
                    <span>{run.finished_at === null ? <Badge tone="info">…</Badge> : <Badge tone={run.ok ? "success" : "danger"}>{run.ok ? t("checks.ok") : t("runs.failed")}</Badge>}</span>
                    <span className="text-right tabular-nums">{run.counts.ms ?? ""}</span>
                    <span className="text-right tabular-nums">{ledger?.posted ?? ""}</span>
                    <span className="text-right tabular-nums">{ledger?.unchanged ?? ""}</span>
                    <span className="min-w-0 truncate text-muted">{run.error ?? ""}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </details>
      </div>
    </>
  );
}
