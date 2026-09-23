import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { CsvLink } from "@/components/ops/CsvLink";
import { PageHeader } from "@/components/ops/PageHeader";
import { zonedParts } from "@/features/booking/time";
import { ExpenseForm, ServiceLink, VoidExpenseForm, type Correction, type ServicePrefill } from "@/features/finance/ExpenseForms";
import { FinanceTabs } from "@/features/finance/FinanceTabs";
import { moved } from "@/features/finance/moved";
import { loadExpenseOwners } from "@/features/finance/owner-charge-queries";
import { OwnerCharge } from "@/features/finance/OwnerChargeForms";
import { Popup } from "@/features/finance/Popup";
import { ReceiptUpload } from "@/features/finance/ReceiptUpload";
import { DueConfirm, DueSkip, RecurringEnd, RecurringForm, SettlementForm, VoidSettlementForm } from "@/features/finance/RecurringForms";
import { VendorEdit, VendorForm } from "@/features/finance/VendorForms";
import { aiUsedThisMonth } from "@/features/finance/ai/context";
import { AI_MONTHLY_CAP } from "@/features/finance/ai/suggest";
import { listExpenses, listLocationPicks, listVehiclePicks } from "@/features/finance/expenses";
import { nextDue, owedBalances, settlementKinds } from "@/features/finance/recurring";
import { listSettlements, loadOwedSources, loadRecurring } from "@/features/finance/recurring-queries";
import { expenseCategories, isMonth, monthRange } from "@/features/finance/report";
import { loadServiceDue, loadServiceLog, type ServiceLogRow } from "@/features/finance/service-queries";
import { listVendorNames, loadVendors } from "@/features/finance/vendor-queries";
import { missingW9 } from "@/features/finance/vendors";
import { aiConfigured } from "@/lib/ai/openai";
import { can, requirePagePermission } from "@/lib/auth/staff";
import { cn } from "@/lib/utils/cn";
import { formatMoney } from "@/lib/utils/format";

export const metadata: Metadata = { title: "Expenses" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BooksPage({ searchParams }: Props) {
  const session = await requirePagePermission("finance.view");
  const search = await searchParams;
  if (["from", "to", "review"].some((key) => key in search) && !("month" in search)) return moved("/finance/books/orders", searchParams);
  const today = zonedParts(new Date(), "America/Los_Angeles").date;
  const year = today.slice(0, 4);
  const month = isMonth(search.month) ? search.month : today.slice(0, 7);
  const record = can(session, "finance.review");
  const open = typeof search.open === "string" ? search.open : null;
  const correcting = record && typeof search.correct === "string" && uuid.test(search.correct) ? search.correct.toLowerCase() : null;
  const serviceParam = !correcting && typeof search.serviceLog === "string" && uuid.test(search.serviceLog) ? search.serviceLog.toLowerCase() : null;
  const [t, tf, locale, { expenses, owners }, vehicles, locations, recurring, serviceDue, linked, aiUsed, vendorNames, settlements, owedSources, vendorData] = await Promise.all([
    getTranslations("expenses"),
    getTranslations("fleet"),
    getLocale(),
    listExpenses(month).then(async (rows) => ({ expenses: rows, owners: await loadExpenseOwners(rows, today) })),
    listVehiclePicks(),
    listLocationPicks(),
    loadRecurring(today),
    loadServiceDue(),
    record && serviceParam ? loadServiceLog(serviceParam) : null,
    record ? aiUsedThisMonth(today.slice(0, 7)) : 0,
    record ? listVendorNames() : [],
    listSettlements(),
    loadOwedSources(),
    loadVendors(year),
  ]);
  const activeLocations = locations.filter((location) => location.active);
  const pending = recurring.pending;
  const waiting = new Map<string, number>();
  for (const item of pending) waiting.set(item.row.id, (waiting.get(item.row.id) ?? 0) + 1);
  const owed = owedBalances(owedSources, settlements);
  const baseHref = `/finance/books?month=${month}`;
  const serviceLabel = (log: ServiceLogRow) => `${log.performed_on} · ${log.vehicle?.fleet_number ?? "—"} · ${tf(`service.kinds.${log.kind}`)} · ${formatMoney(log.cost_cents)}`;
  const initial: ServicePrefill | null = linked ? { serviceLogId: linked.id, spentOn: linked.performed_on > today ? today : linked.performed_on, amount: (linked.cost_cents / 100).toFixed(2), vendor: linked.vendor ?? "", vehicleId: linked.vehicle_id, label: serviceLabel(linked) } : null;
  const target = correcting ? expenses.find((item) => item.id === correcting && !item.voided_at) : undefined;
  const correct: Correction | null = target
    ? {
        id: target.id,
        spentOn: target.spent_on,
        category: target.category,
        amount: (target.amount_cents / 100).toFixed(2),
        method: target.method,
        vendor: target.vendor ?? "",
        vehicleId: target.vehicle_id ?? "",
        reference: target.reference ?? "",
        note: target.note ?? "",
        locationId: target.location_id ?? "",
        paidFrom: target.paid_from,
        serviceFrom: target.service_from ?? "",
        serviceTo: target.service_to ?? "",
        capital: target.capital,
        linked: target.recurring_id !== null,
        serviceLocked: target.service_log_id !== null,
      }
    : null;
  const short = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}${date.slice(0, 4) === today.slice(0, 4) ? "" : `/${date.slice(2, 4)}`}`;
  const place = (location: { name: string; name_zh: string | null }) => (locale === "zh" ? (location.name_zh ?? location.name) : location.name);
  const live = expenses.filter((item) => !item.voided_at);
  const total = live.reduce((sum, item) => sum + item.amount_cents, 0);
  const ownerTotal = [...owners.values()].reduce((sum, owner) => sum + owner.chargedCents, 0);
  const byCategory = expenseCategories.map((category) => [category, live.filter((item) => item.category === category).reduce((sum, item) => sum + item.amount_cents, 0)] as const).filter(([, cents]) => cents > 0);
  const range = monthRange(month);
  const firstSettlement = settlements.at(-1)?.paid_on ?? today;
  const w9Alerts = vendorData.vendors.filter((vendor) => missingW9(vendor, vendorData.totals.get(vendor.id) ?? 0)).length;
  const grid = "md:grid-cols-[6.5rem_8rem_minmax(0,1fr)_6rem_6rem_6rem_7rem_10rem]";
  const recurringGrid = "md:grid-cols-[minmax(0,1.3fr)_7rem_6rem_5rem_6.5rem_minmax(0,1fr)_4rem]";
  const settlementGrid = "md:grid-cols-[6.5rem_8rem_minmax(0,1fr)_7rem_7rem_4rem]";
  const vendorGrid = "md:grid-cols-[minmax(0,1.4fr)_9rem_4rem_7rem_9rem_3rem]";
  const head = "hidden gap-4 border-y border-ink/[0.07] bg-pearl/60 px-5 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase md:grid";
  const summary = "flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3.5 text-[14px] hover:bg-pearl/40";
  const caret = <span className="ml-auto text-[12px] text-muted transition-transform group-open:rotate-180">▾</span>;

  return (
    <>
      <PageHeader
        title={t("title")}
        actions={
          <span className="flex items-center gap-2">
            {can(session, "finance.export") && (
              <CsvLink href={`/finance/export?from=${range.from}&to=${range.to}&kind=expenses`}>
                {t("export")}
              </CsvLink>
            )}
            {record && (
              <Popup key={correcting ? `correct:${correcting}` : (initial?.serviceLogId ?? "new")} name="expense" label={t("newExpense")} title={t(correct ? "correctTitle" : "newExpense")} wide defaultOpen={Boolean(correct || initial)} closeHref={correcting || initial ? baseHref : undefined}>
                {initial && <ServiceLink initial={initial} clearHref={baseHref} />}
                <ExpenseForm today={today} vehicles={vehicles} locations={correct ? locations.filter((location) => location.active || location.id === correct.locationId) : activeLocations} serviceLogs={serviceDue.map((log) => ({ id: log.id, label: serviceLabel(log) }))} initial={initial} correct={correct} baseHref={baseHref} ai={{ ready: aiConfigured, used: aiUsed, cap: AI_MONTHLY_CAP }} vendorNames={vendorNames} />
              </Popup>
            )}
          </span>
        }
      />
      <FinanceTabs current="expenses" />
      {pending.length > 0 && (
        <section className="card mb-6 overflow-hidden">
          <h2 className="border-b border-ink/[0.07] bg-pearl/60 px-5 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase">{t("dueCount", { count: pending.length })}</h2>
          <ul className="divide-y divide-ink/[0.06]">
            {pending.map(({ row, dueOn }) => (
              <li key={`${row.id}:${dueOn}`} data-due={`${row.id}:${dueOn}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 text-[13px]">
                <span className="min-w-0">
                  <span className="text-muted">{dueOn}</span> · {row.name}
                  <span className="text-muted">
                    {" "}
                    · {t(`categories.${row.category}`)}
                    {row.paid_from !== "COMPANY_ACCOUNT" && ` · ${t(`paidFromOptions.${row.paid_from}`)}`}
                  </span>
                </span>
                <span className="flex items-center gap-4">
                  <span className="tabular-nums">{formatMoney(row.amount_cents)}</span>
                  {record && (
                    <>
                      <Popup name={`due-${row.id}-${dueOn}`} trigger="link" label={t("confirmDue")} title={`${row.name} · ${dueOn}`}>
                        <DueConfirm recurringId={row.id} dueOn={dueOn} amountCents={row.amount_cents} today={today} />
                      </Popup>
                      <DueSkip recurringId={row.id} dueOn={dueOn} />
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {serviceDue.length > 0 && (
        <section className="card mb-6 overflow-hidden">
          <h2 className="border-b border-ink/[0.07] bg-pearl/60 px-5 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase">{t("serviceDue", { count: serviceDue.length })}</h2>
          <ul className="divide-y divide-ink/[0.06]">
            {serviceDue.map((log) => (
              <li key={log.id} data-service={log.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 text-[13px]">
                <span className="min-w-0">
                  {serviceLabel(log)}
                  {log.vendor && <span className="text-muted"> · {log.vendor}</span>}
                </span>
                {record && (
                  <Link href={`${baseHref}&serviceLog=${log.id}`} scroll={false} className="text-[12px] text-gold hover:underline">
                    {t("book")}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <form className="mb-5 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[12px] text-muted">
          {t("month")}
          <Input type="month" name="month" defaultValue={month} max={today.slice(0, 7)} className="h-9" />
        </label>
        <Button type="submit" size="sm" variant="secondary">
          {t("apply")}
        </Button>
      </form>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card px-5 py-4">
          <p className="text-xs text-muted">{t("total")}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{formatMoney(total)}</p>
        </div>
        {byCategory.map(([category, cents]) => (
          <div key={category} className="card px-5 py-4">
            <p className="text-xs text-muted">{t(`categories.${category}`)}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{formatMoney(cents)}</p>
          </div>
        ))}
        {ownerTotal > 0 && (
          <div className="card px-5 py-4">
            <p className="text-xs text-muted">{t("owner.share")}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{formatMoney(ownerTotal)}</p>
          </div>
        )}
      </div>
      <div className="card overflow-hidden">
        <div className={`hidden gap-4 border-b border-ink/[0.07] bg-pearl/60 px-5 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase md:grid ${grid}`}>
          <span>{t("date")}</span>
          <span>{t("category")}</span>
          <span>{t("vendor")}</span>
          <span>{t("vehicle")}</span>
          <span>{t("method")}</span>
          <span>{t("by")}</span>
          <span className="text-right">{t("amount")}</span>
          <span />
        </div>
        {expenses.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted">{t("empty")}</p>
        ) : (
          <ul className="divide-y divide-ink/[0.06]">
            {expenses.map((item) => (
              <li key={item.id} data-expense={item.id} className={cn(`grid grid-cols-2 gap-x-4 gap-y-1 px-5 py-3 text-[13px] md:items-center ${grid}`, item.voided_at && "opacity-50")}>
                <span className="text-muted">{item.spent_on}</span>
                <span>{t(`categories.${item.category}`)}</span>
                <span className="min-w-0 break-words">
                  {item.vendor ?? "—"}
                  {item.recurring && <span className="text-muted"> · {item.recurring.name === item.vendor ? t(`everyOptions.${item.recurring.every_months}`) : item.recurring.name}</span>}
                  {item.service_log && <span className="text-muted"> · {t("serviceTag", { date: short(item.service_log.performed_on) })}</span>}
                  {item.location && <span className="text-muted"> · {place(item.location)}</span>}
                  {item.paid_from !== "COMPANY_ACCOUNT" && <span className="text-muted"> · {t(`paidFromOptions.${item.paid_from}`)}</span>}
                  {item.capital && <span className="text-muted"> · {t("capital")}</span>}
                  {item.service_from && item.service_to && <span className="text-muted"> · {t("spread", { from: short(item.service_from), to: short(item.service_to) })}</span>}
                  {item.reference && <span className="text-muted"> · {item.reference}</span>}
                  {item.note && <span className="text-muted"> · {item.note}</span>}
                  {item.void_reason && <span className="text-status-danger"> · {item.void_reason}</span>}
                  {item.receipts.map((receipt, index) => (
                    <a key={receipt.id} href={`/finance/books/expenses/receipts/${receipt.id}`} target="_blank" rel="noreferrer" className="ml-2 whitespace-nowrap text-gold hover:underline">
                      {t("receipt")}
                      {index + 1}
                    </a>
                  ))}
                </span>
                {item.vehicle_id ? (
                  <span className="flex flex-col items-start">
                    <Link href={`/fleet/${item.vehicle_id}`} className="hover:text-gold">
                      {item.vehicle?.fleet_number ?? "—"}
                    </Link>
                    {owners.has(item.id) && <OwnerCharge id={item.id} amountCents={item.amount_cents} voided={item.voided_at !== null} memo={`${t(`categories.${item.category}`)} ${short(item.spent_on)}`} owner={owners.get(item.id)!} manage={can(session, "investor.finance")} />}
                  </span>
                ) : (
                  <span>—</span>
                )}
                <span className="text-muted">{t(`methods.${item.method}`)}</span>
                <span className="truncate text-muted">{item.author?.display_name ?? "—"}</span>
                <span className={cn("font-medium tabular-nums md:text-right", item.voided_at && "line-through")}>{formatMoney(item.amount_cents)}</span>
                <span className="flex items-center gap-3 md:justify-end">
                  {item.voided_at ? (
                    <Badge tone="neutral">{t("voided")}</Badge>
                  ) : record ? (
                    <>
                      <ReceiptUpload expenseId={item.id} />
                      <Link href={`${baseHref}&correct=${item.id}`} scroll={false} data-correct={item.id} className="text-[12px] text-muted hover:text-gold">
                        {t("correct")}
                      </Link>
                      <Popup name={`void-${item.id}`} trigger="quiet" label={t("void")} title={t("voidTitle")}>
                        <VoidExpenseForm id={item.id} />
                      </Popup>
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-6 grid gap-4">
        <details open={open === "recurring"} data-section="recurring" className="card group overflow-hidden">
          <summary className={summary}>
            <span className="font-medium">{t("sections.recurring", { count: recurring.templates.length })}</span>
            {pending.length > 0 && <Badge tone="warning">{t("dueCount", { count: pending.length })}</Badge>}
            {caret}
          </summary>
          {record && (
            <div className="flex justify-end px-5 pb-3">
              <Popup name="recurring" trigger="secondary" wide label={t("new")} title={t("recurringNew")}>
                <RecurringForm today={today} vehicles={vehicles} locations={activeLocations} />
              </Popup>
            </div>
          )}
          <div className={cn(head, recurringGrid)}>
            <span>{t("recurringName")}</span>
            <span>{t("category")}</span>
            <span className="text-right">{t("amount")}</span>
            <span>{t("every")}</span>
            <span>{t("nextDue")}</span>
            <span>{t("paidFrom")}</span>
            <span />
          </div>
          {recurring.templates.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">{t("recurringEmpty")}</p>
          ) : (
            <ul className="divide-y divide-ink/[0.06]">
              {recurring.templates.map((row) => {
                const next = nextDue(row, today);
                const count = waiting.get(row.id) ?? 0;
                const ended = !next && count === 0;
                return (
                  <li key={row.id} data-template={row.id} className={cn(`grid grid-cols-2 gap-x-4 gap-y-1 px-5 py-3 text-[13px] md:items-center ${recurringGrid}`, ended && "opacity-50")}>
                    <span className="min-w-0 truncate">
                      {row.name}
                      {row.vendor && row.vendor !== row.name && <span className="text-muted"> · {row.vendor}</span>}
                      {count > 0 && (
                        <span className="ml-2">
                          <Badge tone="warning">{t("dueCount", { count })}</Badge>
                        </span>
                      )}
                    </span>
                    <span>{t(`categories.${row.category}`)}</span>
                    <span className="font-medium tabular-nums md:text-right">{formatMoney(row.amount_cents)}</span>
                    <span>{t(`everyOptions.${row.every_months}`)}</span>
                    <span className="text-muted">{next ?? (row.ends_on ? t("endedOn", { date: row.ends_on }) : "—")}</span>
                    <span className="min-w-0 truncate text-muted">
                      {t(`paidFromOptions.${row.paid_from}`)}
                      {row.vehicle && ` · ${row.vehicle.fleet_number}`}
                      {row.location && ` · ${place(row.location)}`}
                      {row.spread && ` · ${t("spreadCycle")}`}
                      {row.note && ` · ${row.note}`}
                    </span>
                    <span className="flex md:justify-end">{record && !ended && <RecurringEnd id={row.id} used={recurring.used.has(row.id)} />}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </details>
        <details open={open === "settlements"} data-section="settlements" className="card group overflow-hidden">
          <summary className={summary}>
            <span className="font-medium">{t("sections.settlements")}</span>
            {settlementKinds.map((kind) => (
              <span key={kind} className={cn("text-[13px] text-muted", owed[kind] < 0 && "text-status-danger")}>
                · {t(`owed.${kind}`)} <span className="tabular-nums">{formatMoney(owed[kind])}</span>
              </span>
            ))}
            {caret}
          </summary>
          {(record || (can(session, "finance.export") && settlements.length > 0)) && (
            <div className="flex justify-end gap-2 px-5 pb-3">
              {can(session, "finance.export") && settlements.length > 0 && (
                <CsvLink href={`/finance/export?from=${firstSettlement}&to=${today}&kind=settlements`}>
                  {t("export")}
                </CsvLink>
              )}
              {record && (
                <Popup name="settlement" trigger="secondary" label={t("settlementAdd")} title={t("settlementNew")}>
                  <SettlementForm today={today} />
                </Popup>
              )}
            </div>
          )}
          <div className={cn(head, settlementGrid)}>
            <span>{t("date")}</span>
            <span>{t("settlementKind")}</span>
            <span>{t("reference")}</span>
            <span>{t("by")}</span>
            <span className="text-right">{t("amount")}</span>
            <span />
          </div>
          {settlements.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">{t("settlementEmpty")}</p>
          ) : (
            <ul className="divide-y divide-ink/[0.06]">
              {settlements.map((item) => (
                <li key={item.id} data-settlement={item.id} className={cn(`grid grid-cols-2 gap-x-4 gap-y-1 px-5 py-3 text-[13px] md:items-center ${settlementGrid}`, item.voided_at && "opacity-50")}>
                  <span className="text-muted">{item.paid_on}</span>
                  <span>{t(`settlementKinds.${item.kind}`)}</span>
                  <span className="min-w-0 truncate">
                    {item.reference ?? "—"}
                    {item.note && <span className="text-muted"> · {item.note}</span>}
                    {item.void_reason && <span className="text-status-danger"> · {item.void_reason}</span>}
                  </span>
                  <span className="truncate text-muted">{item.author?.display_name ?? "—"}</span>
                  <span className={cn("font-medium tabular-nums md:text-right", item.voided_at && "line-through")}>{formatMoney(item.amount_cents)}</span>
                  <span className="flex items-center md:justify-end">
                    {item.voided_at ? (
                      <Badge tone="neutral">{t("voided")}</Badge>
                    ) : record ? (
                      <Popup name={`void-settlement-${item.id}`} trigger="quiet" label={t("void")} title={t("voidSettlementTitle")}>
                        <VoidSettlementForm id={item.id} />
                      </Popup>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </details>
        <details open={open === "vendors"} data-section="vendors" className="card group overflow-hidden">
          <summary className={summary}>
            <span className="font-medium">{t("sections.vendors", { count: vendorData.vendors.length })}</span>
            {w9Alerts > 0 && <Badge tone="danger">{`${t("vendors.missingW9")} ${w9Alerts}`}</Badge>}
            {caret}
          </summary>
          {record && (
            <div className="flex justify-end px-5 pb-3">
              <Popup name="vendor" trigger="secondary" label={t("new")} title={t("vendorNew")}>
                <VendorForm today={today} />
              </Popup>
            </div>
          )}
          <div className={cn(head, vendorGrid)}>
            <span>{t("vendors.name")}</span>
            <span>{t("vendors.taxClass")}</span>
            <span>1099</span>
            <span>W-9</span>
            <span className="text-right">{t("vendors.yearPaid", { year })}</span>
            <span />
          </div>
          {vendorData.vendors.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">{t("vendors.empty")}</p>
          ) : (
            <ul className="divide-y divide-ink/[0.06]">
              {vendorData.vendors.map((vendor) => {
                const paid = vendorData.totals.get(vendor.id) ?? 0;
                const alert = missingW9(vendor, paid);
                return (
                  <li key={vendor.id} data-vendor={vendor.id} className={cn(`grid grid-cols-2 gap-x-4 gap-y-1 px-5 py-3 text-[13px] md:items-center ${vendorGrid}`, !vendor.active && "opacity-60")}>
                    <span className="min-w-0 truncate">
                      {vendor.name}
                      {!vendor.active && <span className="text-muted"> · {t("vendors.inactive")}</span>}
                      {vendor.note && <span className="text-muted"> · {vendor.note}</span>}
                    </span>
                    <span className="text-muted">{t(`vendors.taxClasses.${vendor.tax_class}`)}</span>
                    <span>{vendor.needs_1099 ? <Badge tone="gold">1099</Badge> : <span className="text-muted">—</span>}</span>
                    <span className={cn(vendor.w9_received_on ? "" : "text-muted")}>{vendor.w9_received_on ?? t("vendors.w9Missing")}</span>
                    <span className={cn("tabular-nums md:text-right", alert && "font-medium text-status-danger")}>
                      {formatMoney(paid)}
                      {alert && <span className="ml-1 text-[11px]">{t("vendors.missingW9")}</span>}
                    </span>
                    <span className="flex md:justify-end">
                      {record && (
                        <Popup name={`vendor-${vendor.id}`} trigger="link" label={t("edit")} title={t("vendorEdit")}>
                          <VendorEdit vendor={vendor} today={today} canDelete={!vendorData.used.has(vendor.id)} />
                        </Popup>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {vendorData.unlinked.length > 0 && (
            <>
              <h3 className="border-y border-ink/[0.07] bg-pearl/60 px-5 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase">{t("vendors.unlinked", { year })}</h3>
              <ul className="divide-y divide-ink/[0.06]">
                {vendorData.unlinked.map((payee) => (
                  <li key={payee.name} data-payee className="flex items-center justify-between gap-4 px-5 py-2.5 text-[13px]">
                    <span className="min-w-0 truncate">{payee.name}</span>
                    <span className="tabular-nums">{formatMoney(payee.cents)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </details>
      </div>
    </>
  );
}
