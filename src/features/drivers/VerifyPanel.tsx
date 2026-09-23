"use client";

import { startTransition, useActionState, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useReveal } from "@/components/ui/useReveal";
import { cn } from "@/lib/utils/cn";
import { useInspectionMedia } from "@/features/handover/InspectionMedia";
import { setLicenseKindOnsite, verifyDriverOnsite, verifyInsurance, verifyLicenseOnsite, type VerifyState } from "./ops-actions";
import { driverDone, type DriverRow, type InsuranceGate } from "./types";

type Action = (state: VerifyState, form: FormData) => Promise<VerifyState>;

export function KindSelect({ licenseKind, confirmed, declared, compact, onPick }: { licenseKind: string; confirmed: boolean; declared?: string | null; compact?: boolean; onPick?: (kind: string) => void }) {
  const t = useTranslations("handover");
  const r = useTranslations("reservations");
  const preset = confirmed || licenseKind !== "US" ? licenseKind : (declared ?? "");
  return (
    <select key={preset} name="licenseKind" defaultValue={preset} required onChange={onPick ? (event) => onPick(event.target.value) : undefined} aria-label={t("licenseKind")} className={cn("max-w-full self-start rounded-pill border border-ink/10 bg-white", compact ? "h-7 px-2 text-[12px]" : "h-9 px-3 text-[13px]")}>
      <option value="" disabled>
        {t("licenseKind")}
      </option>
      {(["US", "TRANSLATED", "INTERNATIONAL"] as const).map((kind) => (
        <option key={kind} value={kind}>
          {r(`licenseKind.${kind}`)}
        </option>
      ))}
    </select>
  );
}

const maxOnsitePhotos = 6;

function PhotoForm({ reservationId, action, fields, label, photoOptional, multiple, children }: { reservationId: string; action: Action; fields: Record<string, string>; label: string; photoOptional?: boolean; multiple?: boolean; children?: ReactNode }) {
  const t = useTranslations("handover");
  const formRef = useRef<HTMLFormElement>(null);
  const scope = `verify-${Object.values(fields).join("-") || "license"}`;
  const media = useInspectionMedia({ reservationId, kind: "PICKUP", formRef, fields: "all", videoEnabled: false, scope, limit: multiple ? maxOnsitePhotos : 1 });
  const [state, dispatch, pending] = useActionState<VerifyState, FormData>(async (previous, form) => {
    const next = await action(previous, form);
    if (!next.error) media.clear();
    return next;
  }, {});
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (media.busy) return setError("media_busy");
    if (media.failed) return setError("upload_failed");
    const { photos } = media.payload();
    if (!photos.length && !photoOptional) return setError("photo_required");
    const form = new FormData(event.currentTarget);
    if (photos.length) {
      form.set("photo", photos[0].path);
      form.set("photos", JSON.stringify(photos.map((photo) => photo.path)));
    }
    setError(null);
    startTransition(() => dispatch(form));
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} onChange={media.persist} className="mt-2 flex flex-col gap-2.5">
      <input type="hidden" name="reservationId" value={reservationId} />
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      {media.photosField(label)}
      <Button type="submit" size="sm" variant="secondary" disabled={pending || media.busy} className="self-start">
        {pending ? t("verifying") : t("verifyPass")}
      </Button>
      {(error || state.error) && (
        <p className="text-[13px] text-status-danger" role="alert">
          {t(`errors.${error ?? state.error}`)}
        </p>
      )}
    </form>
  );
}

export function LicenseKindEdit({ reservationId, licenseKind }: { reservationId: string; licenseKind: string }) {
  const t = useTranslations("handover");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<VerifyState, FormData>(setLicenseKindOnsite, {});
  const reveal = useReveal(state);
  if (!reveal.open) {
    return (
      <Button type="button" size="sm" variant="secondary" onClick={reveal.show}>
        {common("edit")}
      </Button>
    );
  }
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="reservationId" value={reservationId} />
      <KindSelect licenseKind={licenseKind} confirmed compact />
      <Button type="submit" size="sm" disabled={pending}>
        {common("save")}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={reveal.hide} disabled={pending}>
        {common("cancel")}
      </Button>
      {state.error && (
        <span className="text-[13px] text-status-danger" role="alert">
          {t(`errors.${state.error}`)}
        </span>
      )}
    </form>
  );
}

export function LicenseFix({ reservationId, licenseKind, confirmed, declared }: { reservationId: string; licenseKind: string; confirmed: boolean; declared?: string | null }) {
  const t = useTranslations("handover");
  return (
    <PhotoForm reservationId={reservationId} action={verifyLicenseOnsite} fields={{}} label={t("licensePhoto")} multiple>
      <KindSelect licenseKind={licenseKind} confirmed={confirmed} declared={declared} />
    </PhotoForm>
  );
}

export function DriverFix({ reservationId, drivers }: { reservationId: string; drivers: DriverRow[] }) {
  const t = useTranslations("handover");
  return (
    <div className="flex flex-col gap-4">
      {drivers.map((driver) => (
        <section key={driver.id}>
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {t("driverSlot", { n: driver.position })}
            {driver.spouse && <Badge tone="info">{t("driverSpouse")}</Badge>}
            {driver.full_name ? <span className="font-normal text-muted">{driver.full_name}</span> : null}
            <Badge tone={driverDone(driver.status) ? "success" : "warning"}>{t(`driverStatus.${driver.status}`)}</Badge>
            {driver.international && <span className="font-normal text-muted">{t("driverInternational")}</span>}
          </p>
          {!driverDone(driver.status) && <PhotoForm reservationId={reservationId} action={verifyDriverOnsite} fields={{ driverId: driver.id }} label={t("driverPhoto")} multiple />}
        </section>
      ))}
    </div>
  );
}

export function InsuranceFix({ reservationId, state, proofPath }: { reservationId: string; state: InsuranceGate; proofPath: string | null }) {
  const t = useTranslations("handover");
  if (state === "NOT_REQUIRED" || state === "VERIFIED" || state === "UPGRADE") return null;
  return (
    <div>
      {proofPath && (
        <a href={`/reservations/${reservationId}/proof?path=${encodeURIComponent(proofPath)}`} target="_blank" rel="noreferrer" className="inline-flex rounded-pill px-3 py-1 text-[12px] font-medium text-charcoal hairline hover:border-ink/25">
          {t("viewFile")}
        </a>
      )}
      <PhotoForm reservationId={reservationId} action={verifyInsurance} fields={{ kind: "insurance" }} label={t("insurancePhoto")} photoOptional={Boolean(proofPath)} multiple />
    </div>
  );
}
