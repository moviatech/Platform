"use client";

import { createContext, useActionState, useContext, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { FieldWrap, Input } from "@/components/ui/Field";
import { useReveal } from "@/components/ui/useReveal";
import { useLocale } from "next-intl";
import { createStaff, resetStaffPassword, setStaffLocations, setStaffRoles, type StaffState } from "./actions";
import { staffRoles, type StaffRole } from "@/lib/auth/permissions";

function RoleChecks({ selected, compact }: { selected: StaffRole[]; compact?: boolean }) {
  const t = useTranslations("staff");
  return (
    <div className={compact ? "flex flex-wrap gap-x-3 gap-y-1.5" : "flex flex-wrap gap-x-4 gap-y-2"}>
      {staffRoles.map((role) => (
        <label key={role} className="flex items-center gap-1.5 text-[13px] text-charcoal">
          <input type="checkbox" name="roles" value={role} defaultChecked={selected.includes(role)} className="size-3.5 accent-[#b58b4b]" />
          {t(`roles.${role}`)}
        </label>
      ))}
    </div>
  );
}

const CloseEdit = createContext<() => void>(() => {});

function useClosingAction(run: (state: StaffState, form: FormData) => Promise<StaffState>) {
  const close = useContext(CloseEdit);
  return useActionState<StaffState, FormData>(async (state, form) => {
    const next = await run(state, form);
    if (next.ok) close();
    return next;
  }, {});
}

export function EditToggle({ children }: { children: ReactNode }) {
  const t = useTranslations("staff");
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="flex md:justify-end">
        <Button type="button" size="sm" variant={open ? "ghost" : "secondary"} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? t("collapse") : t("edit")}
        </Button>
      </span>
      {open && (
        <CloseEdit.Provider value={() => setOpen(false)}>
          <div className="col-span-full rounded-xl bg-pearl/60 p-4">{children}</div>
        </CloseEdit.Provider>
      )}
    </>
  );
}

export type LocationOption = { id: string; name: string; name_zh: string | null };

function LocationChecks({ options, selected, compact }: { options: LocationOption[]; selected: string[]; compact?: boolean }) {
  const locale = useLocale();
  return (
    <div className={compact ? "flex flex-wrap gap-x-3 gap-y-1.5" : "flex flex-wrap gap-x-4 gap-y-2"}>
      {options.map((option) => (
        <label key={option.id} className="flex items-center gap-1.5 text-[13px] text-charcoal">
          <input type="checkbox" name="locations" value={option.id} defaultChecked={selected.includes(option.id)} className="size-3.5 accent-[#b58b4b]" />
          {locale === "zh" ? (option.name_zh ?? option.name) : option.name}
        </label>
      ))}
    </div>
  );
}

export function LocationsForm({ userId, options, selected }: { userId: string; options: LocationOption[]; selected: string[] }) {
  const t = useTranslations("staff");
  const [state, action, pending] = useClosingAction(setStaffLocations);
  return (
    <form action={action} className="flex flex-col gap-1.5">
      <input type="hidden" name="userId" value={userId} />
      <LocationChecks options={options} selected={selected} compact />
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" variant="secondary" disabled={pending}>
          {t("save")}
        </Button>
        <span className="text-[11px] text-muted">{t("allLocationsHint")}</span>
        {state.error && <span className="text-[12px] text-status-danger">{t(`errors.${state.error}`)}</span>}
      </div>
    </form>
  );
}

export function RolesForm({ userId, roles }: { userId: string; roles: StaffRole[] }) {
  const t = useTranslations("staff");
  const [state, action, pending] = useClosingAction(setStaffRoles);
  return (
    <form action={action} className="flex flex-col gap-1.5">
      <input type="hidden" name="userId" value={userId} />
      <RoleChecks selected={roles} compact />
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" variant="secondary" disabled={pending}>
          {t("save")}
        </Button>
        {state.error && <span className="text-[12px] text-status-danger">{t(`errors.${state.error}`)}</span>}
      </div>
    </form>
  );
}

function Credential({ email, password, linked }: { email?: string; password?: string; linked?: boolean }) {
  const t = useTranslations("staff");
  return (
    <div className="rounded-xl bg-status-available/10 px-4 py-3 text-[13px]">
      <p className="font-medium">{t(linked ? "linkedTitle" : "createdTitle")}</p>
      {email && (
        <p className="mt-1">
          {t("email")}: <span className="font-mono">{email}</span>
        </p>
      )}
      {!linked && (
        <>
          <p>
            {t("tempPassword")}: <span className="font-mono text-[15px]">{password}</span>
          </p>
          <p className="mt-1 text-muted">{t("tempPasswordNote")}</p>
        </>
      )}
    </div>
  );
}

export function NewStaffForm({ locations }: { locations: LocationOption[] }) {
  const t = useTranslations("staff");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<StaffState, FormData>(createStaff, {});
  const reveal = useReveal(state);
  const [seen, setSeen] = useState<StaffState | null>(null);
  if (state.ok && seen !== state) {
    return (
      <section className="card max-w-3xl p-6">
        <Credential email={state.email} password={state.password} linked={state.linked} />
        <Button type="button" size="sm" variant="secondary" className="mt-4" onClick={() => setSeen(state)}>
          {common("done")}
        </Button>
      </section>
    );
  }
  if (!reveal.open) {
    return (
      <Button type="button" size="sm" onClick={reveal.show}>
        {t("add")}
      </Button>
    );
  }
  return (
    <section className="card max-w-3xl p-6">
      <h2 className="mb-4 text-base font-semibold">{t("add")}</h2>
      <form action={action} className="grid gap-4 sm:grid-cols-2">
        <FieldWrap label={t("name")} htmlFor="displayName">
          <Input id="displayName" name="displayName" required maxLength={80} />
        </FieldWrap>
        <FieldWrap label={t("email")} htmlFor="email">
          <Input id="email" name="email" type="email" required maxLength={200} />
        </FieldWrap>
        <FieldWrap label={t("jobTitle")} htmlFor="jobTitle">
          <Input id="jobTitle" name="jobTitle" maxLength={80} />
        </FieldWrap>
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-[12px] font-medium text-charcoal">{t("role")}</p>
          <RoleChecks selected={[]} />
        </div>
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-[12px] font-medium text-charcoal">{t("locations")}</p>
          <LocationChecks options={locations} selected={[]} />
          <p className="mt-1 text-[11px] text-muted">{t("allLocationsHint")}</p>
        </div>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={pending}>
            {t("create")}
          </Button>
          <Button type="button" variant="ghost" disabled={pending} onClick={reveal.hide}>
            {common("cancel")}
          </Button>
          {state.error && <span className="text-[13px] text-status-danger">{t(`errors.${state.error}`)}</span>}
        </div>
      </form>
    </section>
  );
}

export function ResetPasswordForm({ userId }: { userId: string }) {
  const t = useTranslations("staff");
  const [state, action, pending] = useActionState<StaffState, FormData>(resetStaffPassword, {});
  if (state.ok) return <Credential password={state.password} />;
  return (
    <form action={action}>
      <input type="hidden" name="userId" value={userId} />
      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
        {t("resetPassword")}
      </Button>
    </form>
  );
}
