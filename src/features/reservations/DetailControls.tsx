"use client";

import { SubmitButton } from "@/components/ui/SubmitButton";
import { useActionState, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { FieldWrap, Input, Select, Textarea } from "@/components/ui/Field";
import { useReveal } from "@/components/ui/useReveal";
import { assignVehicle, changeReservationStatus, saveReservationNotes, type ReservationActionState } from "./actions";
import { revertReservationStatus, setLicenseKind, setReadiness } from "./adjust-actions";
import { setDeliveryFee } from "./pricing-actions";
import { transitions, type ReservationStatus } from "./types";
import { InsuranceUpload } from "@/features/drivers/InsuranceUpload";
import { KindSelect } from "@/features/drivers/VerifyPanel";
import { ProtectionChange } from "./ProtectionChange";
import { formatMoney } from "@/lib/utils/format";

function ErrorText({ code }: { code?: string }) {
  const t = useTranslations("reservations");
  if (!code) return null;
  return (
    <p className="text-[13px] text-status-danger" role="alert">
      {t.has(`errors.${code}`) ? t(`errors.${code}`) : code}
    </p>
  );
}

type StatusProps = {
  reservationId: string;
  status: ReservationStatus;
  canEdit: boolean;
  canCancel: boolean;
  canWaive: boolean;
  undo: { from: ReservationStatus } | null;
  fees: { cancel: number; noShow: number };
  primary?: ReactNode;
  secondary?: ReactNode;
};

export function StatusActions({ reservationId, status, canEdit, canCancel, canWaive, undo, fees, primary, secondary }: StatusProps) {
  const t = useTranslations("reservations");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<ReservationActionState, FormData>(changeReservationStatus, {});
  const [undoState, undoAction, undoPending] = useActionState<ReservationActionState, FormData>(revertReservationStatus, {});
  const [waive, setWaive] = useState(false);
  const [closing, setClosing] = useState<{ target: ReservationStatus; at: ReservationActionState } | null>(null);
  const next = transitions[status].filter((item) => item !== "ACTIVE" && item !== "COMPLETED").filter((item) => (item === "CANCELLED" || item === "NO_SHOW" ? canCancel : canEdit));
  const isClosing = (item: ReservationStatus) => item === "CANCELLED" || item === "NO_SHOW";
  const chosen = closing && (closing.at === state || !state.ok) ? closing.target : null;

  const main = next.filter((item) => !isClosing(item));
  const closingNext = next.filter(isClosing);
  const confirmClose = (event: FormEvent<HTMLFormElement>) => {
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const target = submitter?.value;
    if (target === "CANCELLED" && !window.confirm(fees.cancel > 0 && !waive ? t("detail.confirmCancelFee", { amount: formatMoney(fees.cancel) }) : t("detail.confirmCancel"))) event.preventDefault();
    if (target === "NO_SHOW" && !window.confirm(waive ? t("detail.confirmNoShowWaived") : t("detail.confirmNoShow", { amount: formatMoney(fees.noShow) }))) event.preventDefault();
  };
  const nothing = !primary && !secondary && next.length === 0 && !(undo && canEdit);

  return (
    <div className="flex flex-col gap-4">
      {undoState.relink && (
        <p className="text-[13px] text-status-danger" role="status">
          {t("detail.relink")}
        </p>
      )}
      {undo && canEdit && (
        <form action={undoAction} className="flex flex-col gap-1.5 rounded-xl border border-dashed border-ink/15 bg-pearl/60 px-3.5 py-3">
          <input type="hidden" name="reservationId" value={reservationId} />
          <div>
            <Button type="submit" size="sm" variant="secondary" disabled={undoPending}>
              {t("detail.undo")}
            </Button>
          </div>
          <ErrorText code={undoState.error} />
        </form>
      )}
      {nothing && transitions[status].length === 0 && <p className="text-[13px] text-muted">{t("detail.noActions")}</p>}
      {primary ? (
        <div className="flex flex-col gap-2">{primary}</div>
      ) : (
        main.length > 0 && (
          <form action={action} className="flex flex-col gap-2">
            <input type="hidden" name="reservationId" value={reservationId} />
            {main.map((item) => (
              <Button key={item} type="submit" name="status" value={item} size="lg" disabled={pending} className="w-full">
                {t(`action.${item}`)}
              </Button>
            ))}
          </form>
        )
      )}
      {secondary && <div className="flex flex-wrap items-start gap-2">{secondary}</div>}
      {closingNext.length > 0 && (
        <form action={action} onSubmit={confirmClose} className="border-t border-ink/[0.07] pt-4">
          <input type="hidden" name="reservationId" value={reservationId} />
          {chosen ? (
            <div className="flex flex-col gap-3 rounded-xl border border-status-danger/20 bg-status-danger/[0.03] p-3.5">
              <FieldWrap label={t("detail.reason")} htmlFor="reason">
                <Input id="reason" name="reason" maxLength={500} autoFocus />
              </FieldWrap>
              {canWaive && (chosen === "CANCELLED" ? fees.cancel > 0 : fees.noShow > 0) && (
                <label className="flex items-center gap-2 text-[13px] text-charcoal">
                  <input type="checkbox" name="waiveFee" checked={waive} onChange={(event) => setWaive(event.target.checked)} className="size-4 accent-[#b58b4b]" />
                  {t("detail.waiveFee")}
                </label>
              )}
              <span className="flex items-center gap-2">
                <Button type="submit" name="status" value={chosen} size="sm" variant="danger" disabled={pending}>
                  {t(`action.${chosen}`)}
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setClosing(null)}>
                  {common("cancel")}
                </Button>
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {closingNext.map((item) => (
                <Button key={item} type="button" size="sm" variant="danger" disabled={pending} onClick={() => setClosing({ target: item, at: state })}>
                  {t(`action.${item}`)}
                </Button>
              ))}
            </div>
          )}
        </form>
      )}
      {state.collection && (
        <p className={state.collection.error ? "text-[13px] text-status-danger" : "text-[13px] text-charcoal"}>
          {state.collection.error
            ? t("detail.collectFailed", { amount: formatMoney(state.collection.outstandingCents), error: t.has(`errors.${state.collection.error}`) ? t(`errors.${state.collection.error}`) : state.collection.error })
            : state.collection.chargedCents > 0
              ? t("detail.collected", { amount: formatMoney(state.collection.chargedCents) })
              : t("detail.nothingDue")}
        </p>
      )}
      {state.settlement && (
        <p className={state.settlement.error ? "text-[13px] text-status-danger" : "text-[13px] text-charcoal"}>
          {t("detail.settlement", { fee: formatMoney(state.settlement.feeCents), refund: formatMoney(state.settlement.refundedCents), charge: formatMoney(state.settlement.chargedCents) })}
          {state.settlement.uncollectedCents > 0 ? ` · ${t("detail.uncollected", { amount: formatMoney(state.settlement.uncollectedCents) })}` : ""}
          {state.settlement.offlineDueCents > 0 ? ` · ${t("detail.offlineDue", { amount: formatMoney(state.settlement.offlineDueCents) })}` : ""}
          {state.settlement.error ? ` · ${state.settlement.error}` : ""}
        </p>
      )}
      <ErrorText code={state.error} />
    </div>
  );
}

type VehicleOption = { id: string; fleetNumber: string; sameClass: boolean; owner?: string };

export function VehicleCard({ reservationId, vehicle, assign }: { reservationId: string; vehicle: { fleetNumber: string; owner?: string; href: string } | null; assign: { currentId: string | null; options: VehicleOption[] } | null }) {
  const t = useTranslations("reservations");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<ReservationActionState, FormData>(assignVehicle, {});
  const reveal = useReveal(state);

  return (
    <section className="card p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t("detail.vehicle")}</h2>
        <span className="flex items-center gap-2">
          {assign && !reveal.open && (
            <Button type="button" size="sm" variant="secondary" onClick={reveal.show}>
              {t("detail.assign")}
            </Button>
          )}
          {vehicle && (
            <ButtonLink href={vehicle.href} size="sm" variant="secondary">
              {t("detail.open")}
            </ButtonLink>
          )}
        </span>
      </div>
      {vehicle ? (
        <div className="mt-2">
          <p className="text-[15px] font-semibold">{vehicle.fleetNumber}</p>
          {vehicle.owner && <p className="mt-0.5 text-[13px] text-muted">{vehicle.owner}</p>}
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted">—</p>
      )}
      {assign && reveal.open && (
        <form action={action} className="mt-3 flex flex-col gap-2.5">
          <input type="hidden" name="reservationId" value={reservationId} />
          <Select name="vehicleId" defaultValue={assign.currentId ?? ""} aria-label={t("detail.vehicle")} autoFocus>
            {assign.options.map((item) => (
              <option key={item.id} value={item.id}>
                {item.fleetNumber}
                {item.owner ? ` · ${item.owner}` : ""}
                {item.sameClass ? "" : ` · ${t("detail.otherClass")}`}
              </option>
            ))}
          </Select>
          <span className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {common("save")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={reveal.hide} disabled={pending}>
              {common("cancel")}
            </Button>
          </span>
          <ErrorText code={state.error} />
        </form>
      )}
    </section>
  );
}

export function NotesForm({ reservationId, notes, editable }: { reservationId: string; notes: string | null; editable: boolean }) {
  const t = useTranslations("reservations");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<ReservationActionState, FormData>(saveReservationNotes, {});
  const reveal = useReveal(state);

  if (!reveal.open) {
    return (
      <div className="flex flex-col items-start gap-3">
        {notes ? <p className="whitespace-pre-wrap text-[13px] text-charcoal">{notes}</p> : !editable && <p className="text-[13px] text-muted">—</p>}
        {editable && (
          <Button type="button" size="sm" variant="secondary" onClick={reveal.show}>
            {common("edit")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="reservationId" value={reservationId} />
      <Textarea name="internalNotes" defaultValue={notes ?? ""} maxLength={4000} autoFocus aria-label={t("detail.internalNotes")} />
      <span className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {common("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={reveal.hide} disabled={pending}>
          {common("cancel")}
        </Button>
      </span>
    </form>
  );
}

const readinessTone = (value: string): BadgeTone =>
  ["PAID", "VERIFIED", "SIGNED", "AUTHORIZED", "RELEASED", "NOT_REQUIRED"].includes(value) ? "success" : ["REJECTED", "FAILED"].includes(value) ? "danger" : "neutral";

type ReadinessProps = {
  reservationId: string;
  agreementHref?: string;
  payment: string;
  verification: string;
  agreement: string;
  hold: string;
  editable: boolean;
  licenseKind: string;
  licenseKindConfirmed: boolean;
  licenseKindDeclared?: string | null;
  insurance: { state: string; proofHref: string | null; proofLabel?: string };
  licensePhotos?: Array<{ label: string; href: string }>;
  insurancePhotos?: Array<{ label: string; href: string }>;
  canChangeProtection?: boolean;
};

const pill = "inline-flex items-center whitespace-nowrap rounded-pill border border-ink/10 bg-white px-2.5 py-0.5 text-[11px] font-medium text-charcoal hover:border-ink/25";
const textAction = "whitespace-nowrap rounded-pill px-2 py-0.5 text-[11px] text-charcoal underline decoration-gold/50 underline-offset-2 hover:decoration-gold disabled:opacity-50";

function ReadyRow({ label, badge, children, tail }: { label: string; badge: ReactNode; children?: ReactNode; tail?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <span className="text-charcoal">{label}</span>
        {badge}
      </div>
      {(children || tail) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {children}
          {tail && <span className="ml-auto">{tail}</span>}
        </div>
      )}
    </div>
  );
}

export function ReadinessControls({ reservationId, agreementHref, payment, verification, agreement, hold, editable, licenseKind, licenseKindConfirmed, licenseKindDeclared, insurance, licensePhotos = [], insurancePhotos = [], canChangeProtection }: ReadinessProps) {
  const t = useTranslations("reservations");
  const [state, action, pending] = useActionState<ReservationActionState, FormData>(setReadiness, {});
  const [, startSaving] = useTransition();
  const [kindError, setKindError] = useState<string | undefined>();
  const [pickingKind, setPickingKind] = useState(false);
  const pickKind = (kind: string) =>
    startSaving(async () => {
      const result = await setLicenseKind(reservationId, kind);
      setKindError(result.error);
      if (!result.error) setPickingKind(false);
    });
  const kindShown = licenseKindConfirmed || licenseKind !== "US" ? licenseKind : licenseKindDeclared;

  const mark = (field: "verification" | "agreement" | "insurance", current: string, done: "VERIFIED" | "SIGNED") =>
    editable && (field !== "insurance" || (Boolean(insurance.proofHref) && ["UPLOADED", "VERIFIED"].includes(current))) ? (
      <form action={action}>
        <input type="hidden" name="reservationId" value={reservationId} />
        <input type="hidden" name="field" value={field} />
        <SubmitButton name="value" value={current === done ? (field === "insurance" ? "UPLOADED" : "PENDING") : done} disabled={pending} className={textAction}>
          {current === done ? t("detail.unmark") : t(field === "verification" ? "detail.markVerified" : field === "insurance" ? "detail.markChecked" : "detail.markSigned")}
        </SubmitButton>
      </form>
    ) : undefined;
  const photoLinks = (photos: Array<{ label: string; href: string }>) =>
    photos.map((photo) => (
      <a key={photo.href} href={photo.href} target="_blank" rel="noreferrer" className={pill}>
        {photo.label}
      </a>
    ));
  const insuranceOpen = !["NOT_REQUIRED", "VERIFIED"].includes(insurance.state);

  return (
    <div className="flex flex-col divide-y divide-ink/[0.06] text-[13px]">
      <ReadyRow label={t("detail.verification")} badge={<Badge tone={readinessTone(verification)}>{t(`state.${verification}`)}</Badge>} tail={mark("verification", verification, "VERIFIED")}>
        {editable &&
          (pickingKind ? (
            <KindSelect licenseKind={licenseKind} confirmed={licenseKindConfirmed} declared={licenseKindDeclared} compact onPick={pickKind} />
          ) : (
            <button type="button" onClick={() => setPickingKind(true)} className={pill}>
              {kindShown ? t(`licenseKind.${kindShown}`) : t("detail.licenseKindPick")}
            </button>
          ))}
        {!editable && kindShown && <span className="text-[12px] text-muted">{t(`licenseKind.${kindShown}`)}</span>}
        {photoLinks(licensePhotos)}
      </ReadyRow>
      <ReadyRow label={t("detail.insurance")} badge={<Badge tone={readinessTone(insurance.state)}>{t(`insuranceState.${insurance.state}`)}</Badge>} tail={mark("insurance", insurance.state, "VERIFIED")}>
        {insurance.proofHref && (
          <a href={insurance.proofHref} target="_blank" rel="noreferrer" className={pill}>
            {insurance.proofLabel ?? t("detail.viewFile")}
          </a>
        )}
        {photoLinks(insurancePhotos)}
        {editable && insurance.state !== "NOT_REQUIRED" && insurance.state !== "UPGRADE" && <InsuranceUpload reservationId={reservationId} replace={Boolean(insurance.proofHref)} />}
        {canChangeProtection && insuranceOpen && <ProtectionChange reservationId={reservationId} compact />}
      </ReadyRow>
      <ReadyRow label={t("detail.agreement")} badge={<Badge tone={readinessTone(agreement)}>{t(`state.${agreement}`)}</Badge>} tail={mark("agreement", agreement, "SIGNED")}>
        {agreementHref && (
          <a href={agreementHref} className={pill}>
            {t("detail.viewAgreement")}
          </a>
        )}
      </ReadyRow>
      <ReadyRow label={t("detail.payment")} badge={<Badge tone={readinessTone(payment)}>{t(`state.${payment}`)}</Badge>} />
      <ReadyRow label={t("detail.hold")} badge={<Badge tone={readinessTone(hold)}>{t(`state.${hold}`)}</Badge>} />
      {(kindError ?? state.error) && (
        <div className="pt-2.5">
          <ErrorText code={kindError ?? state.error} />
        </div>
      )}
    </div>
  );
}

export function DeliveryFeeForm({ reservationId, currentCents, editable }: { reservationId: string; currentCents: number; editable: boolean }) {
  const t = useTranslations("reservations");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<ReservationActionState, FormData>(setDeliveryFee, {});
  const reveal = useReveal(state);

  if (!reveal.open) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink/[0.08] pt-3 text-[13px]">
        <span className="text-charcoal">{t("detail.deliveryFee")}</span>
        <span className="tabular-nums">{formatMoney(currentCents)}</span>
        {editable && (
          <Button type="button" size="sm" variant="secondary" onClick={reveal.show} className="ml-auto">
            {common("edit")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <form action={action} className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink/[0.08] pt-3">
      <input type="hidden" name="reservationId" value={reservationId} />
      <span className="text-[13px] text-charcoal">{t("detail.deliveryFee")}</span>
      <div className="w-28">
        <Input name="amount" inputMode="decimal" defaultValue={(currentCents / 100).toFixed(currentCents % 100 === 0 ? 0 : 2)} required autoFocus className="h-9" aria-label={t("detail.deliveryFee")} />
      </div>
      <Button type="submit" size="sm" disabled={pending}>
        {common("save")}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={reveal.hide} disabled={pending}>
        {common("cancel")}
      </Button>
      <ErrorText code={state.error} />
    </form>
  );
}
