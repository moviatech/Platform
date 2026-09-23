"use client";

import { useActionState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { FieldWrap, Input, Select } from "@/components/ui/Field";
import { useReveal } from "@/components/ui/useReveal";
import { cn } from "@/lib/utils/cn";
import { addRateOverride, saveClassPricing, type PricingFormState } from "./actions";

type ClassRow = { id: string; name: string; model_year: number | null; base_daily_rate_cents: number; security_hold_cents: number; buffer_hours: number; active: boolean };

const toDollars = (cents: number) => (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
export const pricingGrid = "grid grid-cols-2 items-center gap-x-3 gap-y-2 px-5 md:grid-cols-[minmax(8rem,1fr)_4.5rem_5rem_5rem_4.5rem_3rem_4.5rem]";

export function PricingHead() {
  const t = useTranslations("pricing");
  return (
    <div className={cn(pricingGrid, "hidden border-b border-ink/[0.07] bg-pearl/60 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase md:grid")}>
      <span>{t("class")}</span>
      <span>{t("modelYear")}</span>
      <span className="text-right">{t("dailyRate")}</span>
      <span className="text-right">{t("securityHold")}</span>
      <span className="text-right">{t("bufferHours")}</span>
      <span className="text-center">{t("active")}</span>
      <span />
    </div>
  );
}

function Cell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <span className={cn("flex items-center gap-2 tabular-nums", className)}>
      <span className="text-[12px] text-muted md:hidden">{label}</span>
      {children}
    </span>
  );
}

export function ClassPricingForm({ item, editable }: { item: ClassRow; editable: boolean }) {
  const t = useTranslations("pricing");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<PricingFormState, FormData>(saveClassPricing, {});
  const reveal = useReveal(state);

  if (!reveal.open) {
    return (
      <li className={cn(pricingGrid, "py-3 text-sm")}>
        <span className="col-span-2 font-medium md:col-span-1">{item.name}</span>
        <Cell label={t("modelYear")}>{item.model_year ?? "—"}</Cell>
        <Cell label={t("dailyRate")} className="md:justify-end">{toDollars(item.base_daily_rate_cents)}</Cell>
        <Cell label={t("securityHold")} className="md:justify-end">{toDollars(item.security_hold_cents)}</Cell>
        <Cell label={t("bufferHours")} className="md:justify-end">{item.buffer_hours} h</Cell>
        <Cell label={t("active")} className="md:justify-center">{item.active ? "✓" : "—"}</Cell>
        <span className="flex justify-end">
          {editable && (
            <Button type="button" size="sm" variant="secondary" onClick={reveal.show}>
              {common("edit")}
            </Button>
          )}
        </span>
      </li>
    );
  }

  return (
    <li>
      <form action={action} className={cn(pricingGrid, "bg-gold/[0.03] py-3 text-sm")}>
        <input type="hidden" name="id" value={item.id} />
        <span className="col-span-2 font-medium md:col-span-1">{item.name}</span>
        <Input name="modelYear" type="number" min={2015} max={2035} defaultValue={item.model_year ?? ""} aria-label={t("modelYear")} className="h-9" />
        <Input name="dailyRate" inputMode="decimal" defaultValue={toDollars(item.base_daily_rate_cents)} required autoFocus aria-label={t("dailyRate")} className="h-9 text-right" />
        <Input name="securityHold" inputMode="decimal" defaultValue={toDollars(item.security_hold_cents)} required aria-label={t("securityHold")} className="h-9 text-right" />
        <Input name="bufferHours" type="number" min={0} max={72} defaultValue={item.buffer_hours} required aria-label={t("bufferHours")} className="h-9 text-right" />
        <label className="flex items-center gap-2 md:justify-center">
          <input type="checkbox" name="active" defaultChecked={item.active} aria-label={t("active")} className="size-4 accent-[#b58b4b]" />
          <span className="text-[12px] text-muted md:hidden">{t("active")}</span>
        </label>
        <span className="hidden md:block" />
        <span className="col-span-full flex items-center justify-end gap-1.5">
          {state.error && <span className="mr-auto text-xs text-status-danger">{t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : state.error}</span>}
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={reveal.hide}>
            {common("cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={pending}>
            {common("save")}
          </Button>
        </span>
      </form>
    </li>
  );
}

export function OverridesPanel({ classes, today, editable, children }: { classes: Array<{ id: string; name: string }>; today: string; editable: boolean; children: ReactNode }) {
  const t = useTranslations("pricing");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<PricingFormState, FormData>(addRateOverride, {});
  const reveal = useReveal(state);

  return (
    <div className="flex flex-col">
      <div className="mb-2 flex min-h-9 items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t("overrides")}</h2>
        {editable && !reveal.open && (
          <Button type="button" size="sm" variant="secondary" onClick={reveal.show}>
            {t("addOverride")}
          </Button>
        )}
      </div>
      <section className="card p-5">
        {reveal.open && (
          <form action={action} className="mb-4 grid grid-cols-2 gap-3 border-b border-ink/[0.07] pb-4">
            <FieldWrap label={t("class")} htmlFor="classId" className="col-span-2">
              <Select id="classId" name="classId">
                {classes.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </FieldWrap>
            <FieldWrap label={t("from")} htmlFor="dateFrom">
              <Input id="dateFrom" name="dateFrom" type="date" defaultValue={today} required />
            </FieldWrap>
            <FieldWrap label={t("to")} htmlFor="dateTo">
              <Input id="dateTo" name="dateTo" type="date" defaultValue={today} required />
            </FieldWrap>
            <FieldWrap label={t("dailyRate")} htmlFor="overrideRate">
              <Input id="overrideRate" name="dailyRate" inputMode="decimal" required />
            </FieldWrap>
            <FieldWrap label={t("note")} htmlFor="note">
              <Input id="note" name="note" maxLength={120} />
            </FieldWrap>
            <span className="col-span-2 flex items-center gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                {common("save")}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={reveal.hide}>
                {common("cancel")}
              </Button>
              {state.error && <span className="text-xs text-status-danger">{t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : state.error}</span>}
            </span>
          </form>
        )}
        {children}
      </section>
    </div>
  );
}
