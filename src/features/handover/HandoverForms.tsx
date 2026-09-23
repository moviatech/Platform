"use client";

import { startTransition, useActionState, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { FileDrop } from "@/components/ui/FileDrop";
import { FieldWrap, Input, Select, Textarea } from "@/components/ui/Field";
import { zonedToUtc } from "@/features/booking/time";
import { damageAckText, onsiteConsentText } from "@/features/claims/consent";
import { SignaturePad } from "@/features/portal/SignaturePad";
import { TeslaReadButton } from "@/features/tesla/TeslaReadButton";
import { formatMoney } from "@/lib/utils/format";
import { acknowledgeDamageOnsite, completePickup, completeReturn, confirmDamageOnsite, createPhotoUploads, createVideoUpload, signOnDevice } from "./actions";
import { computeReturnFees, feeTotal, lateFee, lateMinutes, type FeeLine } from "./fees";
import { maxPhotos, maxVideoBytes, maxVideoSeconds, type AckedDamage, type DamageConfirmState, type HandoverState, type InspectionKind, type PayStage, type ReturnParams, type SignedDamage, type SpecialRequest, type UploadedPhoto, type UploadedVideo } from "./types";

function ErrorText({ code }: { code?: string }) {
  const t = useTranslations("handover");
  const r = useTranslations("reservations");
  if (!code) return null;
  const text = t.has(`errors.${code}`) ? t(`errors.${code}`) : r.has(`errors.${code}`) ? r(`errors.${code}`) : code;
  return (
    <p className="text-[13px] text-status-danger" role="alert">
      {text}
    </p>
  );
}

function Check({ name, label, defaultChecked, required }: { name: string; label: string; defaultChecked?: boolean; required?: boolean }) {
  return (
    <label className="flex items-start gap-2.5 text-[13px] text-charcoal">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} required={required} className="mt-0.5 size-4 shrink-0 accent-[#b58b4b]" />
      {label}
    </label>
  );
}

function Step({ n, title }: { n: number; title: string }) {
  return (
    <p className="flex items-center gap-2 text-xs font-medium tracking-wide text-charcoal">
      <span className="flex size-5 items-center justify-center rounded-full bg-ink text-[11px] text-white">{n}</span>
      {title}
    </p>
  );
}

function videoDuration(file: File) {
  return new Promise<number>((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    const url = URL.createObjectURL(file);
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(video.duration) ? video.duration : 0);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(0);
    };
    video.src = url;
  });
}

function putWithProgress(url: string, file: File, onProgress: (ratio: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.setRequestHeader("content-type", file.type);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error("upload_failed")));
    request.onerror = () => reject(new Error("upload_failed"));
    request.send(file);
  });
}

function usePhotoSubmit(reservationId: string, kind: InspectionKind, action: (form: FormData) => void) {
  const t = useTranslations("handover");
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const sent = useRef(new Map<string, UploadedPhoto>());
  const sentVideo = useRef<{ id: string; item: UploadedVideo } | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    form.delete("photoFiles");
    form.delete("videoFile");
    const files = Array.from(fileRef.current?.files ?? []).slice(0, maxPhotos);
    const video = videoRef.current?.files?.[0] ?? null;
    setUploading(true);
    setUploadError(false);
    setVideoError(null);
    try {
      const idOf = (file: File) => `${file.name}|${file.size}|${file.lastModified}`;
      const videos: UploadedVideo[] = [];
      if (video && sentVideo.current?.id === idOf(video)) {
        videos.push(sentVideo.current.item);
      } else if (video) {
        const duration = await videoDuration(video);
        if (video.size > maxVideoBytes) throw new Error("video_too_big");
        if (duration > maxVideoSeconds) throw new Error("video_too_long");
        const target = await createVideoUpload(reservationId, kind, { type: video.type, size: video.size });
        if (!target) throw new Error("upload_failed");
        setProgress(0);
        await putWithProgress(target.url, video, setProgress);
        const item = { key: target.key, type: video.type, size: video.size, duration };
        sentVideo.current = { id: idOf(video), item };
        videos.push(item);
      }
      form.set("videos", JSON.stringify(videos));
      const waiting = files.filter((file) => !sent.current.has(idOf(file)));
      const targets = waiting.length ? await createPhotoUploads(reservationId, kind, waiting.map((file) => ({ type: file.type, size: file.size }))) : [];
      for (let index = 0; index < waiting.length; index += 1) {
        const target = targets[index];
        if (!target) continue;
        const response = await fetch(target.url, { method: "PUT", headers: { "content-type": waiting[index].type, "x-upsert": "false" }, body: waiting[index] });
        if (!response.ok) throw new Error("upload_failed");
        sent.current.set(idOf(waiting[index]), { path: target.path, type: waiting[index].type, size: waiting[index].size });
      }
      const uploaded = files.map((file) => sent.current.get(idOf(file))).filter((item): item is UploadedPhoto => Boolean(item));
      form.set("photos", JSON.stringify(uploaded));
      startTransition(() => action(form));
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "upload_failed";
      if (code === "video_too_big" || code === "video_too_long") setVideoError(code);
      else setUploadError(true);
    } finally {
      setUploading(false);
      setProgress(null);
    }
  }

  const videoPicker = (enabled: boolean) =>
    enabled ? (
      <FieldWrap label={t("videoPick")} htmlFor="videoFile">
        <FileDrop id="videoFile" name="videoFile" accept="video/*" ref={videoRef} />
        {progress !== null && <p className="text-xs text-muted">{t("uploading", { percent: Math.round(progress * 100) })}</p>}
        {videoError && <p className="text-[13px] text-status-danger">{t(videoError === "video_too_big" ? "videoTooBig" : "videoTooLong", { seconds: maxVideoSeconds })}</p>}
      </FieldWrap>
    ) : null;

  const picker = (label: string) => (
    <FieldWrap label={label} htmlFor="photoFiles">
      <FileDrop id="photoFiles" name="photoFiles" accept="image/*" multiple max={maxPhotos} ref={fileRef} />
    </FieldWrap>
  );

  return { onSubmit, picker, videoPicker, uploading, uploadError };
}

type PickupProps = {
  reservationId: string;
  hasChildSeat: boolean;
  odometer: number | null;
  battery: number | null;
  canOverride: boolean;
  requests: SpecialRequest[];
  videoEnabled: boolean;
  teslaVin?: string | null;
  canWaiveHold: boolean;
  hold: PayStage;
  rent: PayStage;
};

export function PickupForm({ reservationId, hasChildSeat, odometer, battery, canOverride, canWaiveHold, hold, rent, requests, videoEnabled, teslaVin }: PickupProps) {
  const t = useTranslations("handover");
  const [state, action, pending] = useActionState<HandoverState, FormData>(
    async (previous, form) => {
      const next = await completePickup(previous, form);
      return { ...next, early: previous.early || next.error === "early_pickup", holdFailed: previous.holdFailed || next.holdFailed, collection: next.collection ?? previous.collection };
    },
    {},
  );
  const unpaid = Boolean(state.collection && state.collection.outstandingCents > state.collection.chargedCents);
  const photo = usePhotoSubmit(reservationId, "PICKUP", action);

  return (
    <form onSubmit={photo.onSubmit} className="flex flex-col gap-5">
      <input type="hidden" name="reservationId" value={reservationId} />
      <input type="hidden" name="requestIds" value={requests.map((item) => item.id).join("|")} />
      <Step n={4} title={t("stepCapture")} />
      <div className="grid grid-cols-2 gap-3">
        <FieldWrap label={t("odometer")} htmlFor="odometer">
          <Input id="odometer" name="odometer" type="number" inputMode="numeric" min={0} defaultValue={odometer ?? ""} required />
        </FieldWrap>
        <FieldWrap label={t("battery")} htmlFor="batteryLevel">
          <Input id="batteryLevel" name="batteryLevel" type="number" inputMode="numeric" min={0} max={100} defaultValue={battery ?? ""} required />
        </FieldWrap>
      </div>
      {teslaVin && <TeslaReadButton reservationId={reservationId} />}
      {photo.picker(t("photosPickup"))}
      {photo.videoPicker(videoEnabled)}
      <Step n={5} title={t("stepRequests")} />
      <div className="flex flex-col gap-2.5">
        {requests.length === 0 && <p className="text-[13px] text-muted">{t("noRequests")}</p>}
        {requests.map((item) => (
          <Check key={item.id} name={`req_${item.id}`} label={item.label} required />
        ))}
      </div>
      <Step n={6} title={t("stepHandover")} />
      <div className="flex flex-col gap-2.5">
        <Check name="chk_fsd" label={t("chkFsd")} />
        <Check name="chk_returnRules" label={t("chkReturnRules")} />
        <Check name="chk_access" label={t("chkAccess")} required />
      </div>
      <FieldWrap label={t("accessAccount")} htmlFor="accessAccount">
        <Input id="accessAccount" name="accessAccount" maxLength={120} autoComplete="off" />
      </FieldWrap>
      <div className="flex flex-col gap-2.5">
        <p className="text-xs font-medium tracking-wide text-charcoal">{t("accessories")}</p>
        <Check name="acc_keyCard" label={t("keyCard")} defaultChecked />
        <Check name="acc_charger" label={t("charger")} defaultChecked />
        {hasChildSeat && <Check name="acc_childSeat" label={t("childSeat")} defaultChecked />}
      </div>
      <FieldWrap label={t("damageNotes")} htmlFor="damageNotes">
        <Textarea id="damageNotes" name="damageNotes" maxLength={2000} className="min-h-20" />
      </FieldWrap>
      <FieldWrap label={t("renterRemarks")} htmlFor="renterRemarks">
        <Textarea id="renterRemarks" name="renterRemarks" maxLength={2000} className="min-h-16" />
      </FieldWrap>
      {canOverride && rent !== "done" && (rent === "blocked" || unpaid) && <Check name="allowUnpaid" label={t("allowUnpaid")} />}
      {canWaiveHold && hold !== "done" && (hold === "blocked" || state.holdFailed) && (
        <div className="flex flex-col gap-2">
          <Check name="allowNoHold" label={t("allowNoHold")} />
          <Input name="holdNote" maxLength={120} placeholder={t("holdNote")} aria-label={t("holdNote")} autoComplete="off" />
        </div>
      )}
      {state.early && <Check name="allowEarly" label={t("allowEarly")} />}
      <div>
        <Button type="submit" size="lg" disabled={pending || photo.uploading}>
          {t("start")}
        </Button>
      </div>
      <ErrorText code={photo.uploadError ? "upload_failed" : state.error} />
    </form>
  );
}

type ReturnProps = { reservationId: string; params: ReturnParams; hasChildSeat: boolean; videoEnabled: boolean; customerName: string; signedDamage: SignedDamage | null; ackedDamage: AckedDamage | null; returnedAt?: string };

const cleaningPresets: Record<string, number> = { none: 0, special: 10000, smoke: 40000 };

export function ReturnForm({ reservationId, params, hasChildSeat, videoEnabled, customerName, signedDamage, ackedDamage, returnedAt }: ReturnProps) {
  const t = useTranslations("handover");
  const [state, action, pending] = useActionState<HandoverState, FormData>(completeReturn, {});
  const photo = usePhotoSubmit(reservationId, "RETURN", action);
  const [estimate, setEstimate] = useState<FeeLine[] | null>(null);
  const [late, setLate] = useState<{ minutes: number; cents: number; at: string } | null>(null);
  const [cleaning, setCleaning] = useState("none");
  const [damage, setDamage] = useState({ cents: signedDamage?.cents ?? 0, notes: signedDamage?.notes ?? ackedDamage?.notes ?? "" });
  const [onsite, setOnsite] = useState(false);
  const [signedText, setSignedText] = useState("");
  const [confirmed, confirm, confirming] = useActionState<DamageConfirmState, FormData>(confirmDamageOnsite, {});
  const consentText = onsiteConsentText(damage.cents, damage.notes);
  const settled: SignedDamage | null = signedDamage ?? (confirmed.ok ? { cents: confirmed.amountCents ?? damage.cents, notes: damage.notes, unpaidCents: confirmed.charged ? 0 : (confirmed.amountCents ?? damage.cents) } : null);
  const [ackOpen, setAckOpen] = useState(false);
  const [ack, acknowledge, acknowledging] = useActionState<DamageConfirmState, FormData>(acknowledgeDamageOnsite, {});
  const ackText = damageAckText(damage.notes);
  const acked = Boolean(ackedDamage) || Boolean(ack.ok);
  const canAck = damage.cents === 0 && damage.notes.trim().length >= 3 && !settled && !acked;

  function sendDamage(run: (payload: FormData) => void) {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    const payload = new FormData();
    for (const name of ["reservationId", "damageCents", "damageNotes", "damageSigner", "signature", "consentMark"]) payload.set(name, String(data.get(name) ?? ""));
    startTransition(() => run(payload));
  }
  const formRef = useRef<HTMLFormElement>(null);

  function recompute() {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    const num = (name: string) => Number(data.get(name) ?? 0) || 0;
    const wall = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(data.get("returnedAt") ?? ""));
    setDamage({ cents: Math.round(num("damageCents") * 100), notes: String(data.get("damageNotes") ?? "") });
    const actualReturnAt = (wall ? zonedToUtc(wall[1], wall[2], params.timeZone) : new Date()).toISOString();
    const fee = lateFee({ ...params, actualReturnAt });
    setLate(fee ? { minutes: lateMinutes(params.scheduledReturnAt, actualReturnAt), cents: fee.amountCents, at: actualReturnAt } : null);
    setEstimate(
      computeReturnFees({
        ...params,
        endOdometer: num("odometer"),
        batteryLevel: num("batteryLevel"),
        actualReturnAt,
        superchargingCents: params.superchargingCents,
        cleaningCents: Math.round(num("cleaningCents") * 100),
        otherCents: Math.round(num("otherCents") * 100),
        chargeLate: Boolean(fee) && data.get("chargeLate") === "on",
      }),
    );
  }

  return (
    <form ref={formRef} onSubmit={photo.onSubmit} onChange={recompute} className="flex flex-col gap-5">
      <input type="hidden" name="reservationId" value={reservationId} />
      <div className="grid grid-cols-2 gap-3">
        <FieldWrap label={t("odometer")} htmlFor="odometer">
          <Input id="odometer" name="odometer" type="number" inputMode="numeric" min={params.startOdometer} defaultValue={params.startOdometer} required />
        </FieldWrap>
        <FieldWrap label={t("battery")} htmlFor="batteryLevel">
          <Input id="batteryLevel" name="batteryLevel" type="number" inputMode="numeric" min={0} max={100} required />
        </FieldWrap>
      </div>
      {params.vin && <TeslaReadButton reservationId={reservationId} />}
      <FieldWrap label={t("returnedAt")} htmlFor="returnedAt">
        <Input id="returnedAt" name="returnedAt" type="datetime-local" defaultValue={returnedAt} />
      </FieldWrap>
      {late && <input type="hidden" name="lateAt" value={late.at} />}
      {late && <Check name="chargeLate" label={t("chargeLate", { duration: t("lateDuration", { hours: Math.floor(late.minutes / 60), minutes: late.minutes % 60 }), amount: formatMoney(late.cents) })} />}
      {photo.picker(t("photosReturn"))}
      {photo.videoPicker(videoEnabled)}
      <div className="grid grid-cols-2 gap-3">
        <FieldWrap label={t("cleaning")} htmlFor="cleaning">
          <Select
            id="cleaning"
            value={cleaning}
            onChange={(event) => {
              setCleaning(event.target.value);
              const input = formRef.current?.elements.namedItem("cleaningCents") as HTMLInputElement | null;
              if (input) input.value = String(cleaningPresets[event.target.value] / 100);
            }}
          >
            <option value="none">{t("cleaningNone")}</option>
            <option value="special">{t("cleaningSpecial")}</option>
            <option value="smoke">{t("cleaningSmoke")}</option>
          </Select>
        </FieldWrap>
        <FieldWrap label={t("amount")} htmlFor="cleaningCents">
          <Input id="cleaningCents" name="cleaningCents" inputMode="decimal" defaultValue="0" />
        </FieldWrap>
        <FieldWrap label={t("otherLabel")} htmlFor="otherLabel">
          <Input id="otherLabel" name="otherLabel" maxLength={120} />
        </FieldWrap>
        <FieldWrap label={t("amount")} htmlFor="otherCents">
          <Input id="otherCents" name="otherCents" inputMode="decimal" defaultValue="0" />
        </FieldWrap>
      </div>
      <FieldWrap label={t("damageNotes")} htmlFor="damageNotes">
        <Textarea id="damageNotes" name="damageNotes" maxLength={2000} className="min-h-20" defaultValue={signedDamage?.notes ?? ackedDamage?.notes ?? ""} readOnly={Boolean(settled) || acked} />
      </FieldWrap>
      <FieldWrap label={t("damageAmount")} htmlFor="damageCents">
        <Input id="damageCents" name="damageCents" inputMode="decimal" defaultValue={signedDamage ? String(signedDamage.cents / 100) : ""} readOnly={Boolean(settled) || acked} />
      </FieldWrap>
      {damage.cents > 0 && !settled && (
        <label className="flex items-start gap-2.5 text-[13px] text-charcoal">
          <input type="checkbox" checked={onsite} onChange={(event) => setOnsite(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#b58b4b]" />
          {t("damageOnsite")}
        </label>
      )}
      {damage.cents > 0 && onsite && !settled && (
        <section className="flex flex-col gap-3 rounded-xl border border-ink/10 px-4 py-3">
          <input type="hidden" name="damageOnsite" value="pending" />
          <p className="text-[13px] text-charcoal">{consentText.zh}</p>
          <p className="text-[13px] text-charcoal">{consentText.en}</p>
          <SignaturePad key={consentText.en} onChange={(inked) => setSignedText(inked ? consentText.en : "")} />
          <input type="hidden" name="consentMark" value={signedText} />
          <FieldWrap label={t("damageSigner")} htmlFor="damageSigner">
            <Input id="damageSigner" name="damageSigner" defaultValue={customerName} maxLength={120} autoComplete="off" />
          </FieldWrap>
          <div>
            <Button type="button" variant="secondary" disabled={confirming || signedText !== consentText.en} onClick={() => sendDamage(confirm)}>
              {t("damageConfirm", { amount: formatMoney(damage.cents) })}
            </Button>
          </div>
          <ErrorText code={confirmed.error} />
        </section>
      )}
      {canAck && (
        <label className="flex items-start gap-2.5 text-[13px] text-charcoal">
          <input type="checkbox" checked={ackOpen} onChange={(event) => setAckOpen(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#b58b4b]" />
          {t("damageAck")}
        </label>
      )}
      {canAck && ackOpen && (
        <section className="flex flex-col gap-3 rounded-xl border border-ink/10 px-4 py-3">
          <input type="hidden" name="damageOnsite" value="ack" />
          <p className="text-[13px] text-charcoal">{ackText.zh}</p>
          <p className="text-[13px] text-charcoal">{ackText.en}</p>
          <SignaturePad key={ackText.en} onChange={(inked) => setSignedText(inked ? ackText.en : "")} />
          <input type="hidden" name="consentMark" value={signedText} />
          <FieldWrap label={t("damageSigner")} htmlFor="damageSigner">
            <Input id="damageSigner" name="damageSigner" defaultValue={customerName} maxLength={120} autoComplete="off" />
          </FieldWrap>
          <div>
            <Button type="button" variant="secondary" disabled={acknowledging || signedText !== ackText.en} onClick={() => sendDamage(acknowledge)}>
              {t("damageAckConfirm")}
            </Button>
          </div>
          <ErrorText code={ack.error} />
        </section>
      )}
      {acked && !settled && <p className="rounded-xl bg-pearl px-4 py-3 text-[13px] text-charcoal">{t("damageAcked")}</p>}
      {settled && (
        <div className="flex flex-col gap-1 rounded-xl bg-pearl px-4 py-3">
          <p className="text-[13px] text-charcoal">{settled.unpaidCents > 0 ? t("damageSignedUnpaid", { amount: formatMoney(settled.cents) }) : t("damageSignedPaid", { amount: formatMoney(settled.cents) })}</p>
          {settled.unpaidCents > 0 && <ErrorText code={confirmed.failure} />}
        </div>
      )}
      <div className="flex flex-col gap-2.5">
        <p className="text-xs font-medium tracking-wide text-charcoal">{t("returned")}</p>
        <Check name="acc_keyCard" label={t("keyCard")} defaultChecked />
        <Check name="acc_charger" label={t("charger")} defaultChecked />
        {hasChildSeat && <Check name="acc_childSeat" label={t("childSeat")} defaultChecked />}
        <Check name="chk_accessRevoked" label={t("chkAccessRevoked")} required />
        {!params.tollIncluded && <Check name="tollPending" label={t("tollPending")} />}
      </div>
      <FieldWrap label={t("renterRemarks")} htmlFor="renterRemarks">
        <Textarea id="renterRemarks" name="renterRemarks" maxLength={2000} className="min-h-16" />
      </FieldWrap>
      <section className="rounded-xl bg-pearl px-4 py-3">
        <p className="text-xs font-medium tracking-wide text-charcoal">{t("estimate")}</p>
        {estimate ? <FeeList lines={estimate} /> : <p className="mt-1 text-[13px] text-muted">—</p>}
        {params.superchargingUnknown && <p className="mt-1.5 text-[12px] text-status-danger">{t("superchargingUnknown")}</p>}
      </section>
      <div>
        <Button type="submit" size="lg" disabled={pending || photo.uploading || confirming || acknowledging}>
          {t("complete")}
        </Button>
      </div>
      <ErrorText code={photo.uploadError ? "upload_failed" : (state.error === "damage_confirm_pending" && (settled || !onsite)) || (state.error === "damage_ack_pending" && (acked || !ackOpen)) ? undefined : state.error} />
    </form>
  );
}

export function FeeList({ lines }: { lines: FeeLine[] }) {
  const t = useTranslations("handover");
  if (!lines.length) return <p className="mt-1 text-[13px] text-charcoal">{t("noFees")}</p>;
  return (
    <dl className="mt-1 flex flex-col gap-1 text-[13px]">
      {lines.map((line) => (
        <div key={line.code} className="flex justify-between gap-4">
          <dt className="text-charcoal">
            {t(`fee.${line.code}`)}
            {line.quantity > 1 ? <span className="text-muted"> · {line.quantity} × {formatMoney(line.unitCents)}</span> : null}
          </dt>
          <dd className="tabular-nums">{formatMoney(line.amountCents)}</dd>
        </div>
      ))}
      <div className="mt-1 flex justify-between border-t border-ink/[0.08] pt-1.5 font-semibold">
        <dt>{t("total")}</dt>
        <dd className="tabular-nums">{formatMoney(feeTotal(lines))}</dd>
      </div>
    </dl>
  );
}

export function OpsSignForm({ reservationId, lang, defaultName, longTerm, mark }: { reservationId: string; lang: string; defaultName: string; longTerm: boolean; mark: string }) {
  const t = useTranslations("portal.agreement");
  const h = useTranslations("handover");
  const [state, action, pending] = useActionState<HandoverState, FormData>(signOnDevice, {});
  const [signed, setSigned] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="reservationId" value={reservationId} />
      <input type="hidden" name="lang" value={lang} />
      <input type="hidden" name="termsMark" value={mark} />
      <SignaturePad onChange={setSigned} />
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <FieldWrap label={t("signerName")} htmlFor="signerName">
          <Input id="signerName" name="signerName" defaultValue={defaultName} required minLength={2} maxLength={120} autoComplete="off" />
        </FieldWrap>
        <FieldWrap label={t("initials")} htmlFor="initials">
          <Input id="initials" name="initials" required maxLength={6} autoCapitalize="characters" autoComplete="off" />
        </FieldWrap>
      </div>
      <Check name="waiverAck" label={t("waiverAck")} required />
      <Check name="locationAck" label={t("locationAck")} required />
      {longTerm && <Check name="longTermAck" label={t("longTermAck")} required />}
      <Check name="electronicComms" label={t("electronic")} defaultChecked />
      <label className="flex items-start gap-2.5 text-[13px] text-charcoal">
        <input type="checkbox" name="agree" required className="mt-0.5 size-4 shrink-0 accent-[#b58b4b]" />
        {t("agree")}
      </label>
      <div>
        <Button type="submit" size="lg" disabled={pending || !signed}>
          {h("customerSigns")}
        </Button>
      </div>
      <ErrorText code={state.error} />
    </form>
  );
}
