"use client";

import { startTransition, useActionState, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { FieldWrap, Input } from "@/components/ui/Field";
import { useReveal } from "@/components/ui/useReveal";
import { correctPickup } from "./actions";
import { useInspectionMedia } from "./InspectionMedia";
import type { CorrectState } from "./types";

export function PickupCorrect({ reservationId, odometer, battery }: { reservationId: string; odometer: number; battery: number }) {
  const t = useTranslations("handover");
  const common = useTranslations("common");
  const formRef = useRef<HTMLFormElement>(null);
  const media = useInspectionMedia({ reservationId, kind: "PICKUP", formRef, fields: [], videoEnabled: false, keep: false });
  const [state, action, pending] = useActionState<CorrectState, FormData>(async (previous, form) => {
    const next = await correctPickup(previous, form);
    if (next.ok) media.reset();
    return next;
  }, {});
  const reveal = useReveal(state);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!reveal.open) {
    return (
      <Button type="button" size="sm" variant="secondary" onClick={reveal.show}>
        {common("edit")}
      </Button>
    );
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (media.busy || media.failed) {
      setLocalError(media.busy ? "media_busy" : "upload_failed");
      return;
    }
    setLocalError(null);
    const form = new FormData(event.currentTarget);
    form.set("photos", JSON.stringify(media.payload().photos));
    startTransition(() => action(form));
  };
  const error = localError ?? state.error;

  return (
    <form ref={formRef} onSubmit={submit} className="mt-3 flex w-full flex-col gap-3 rounded-xl bg-pearl/60 p-3.5">
      <input type="hidden" name="reservationId" value={reservationId} />
      <div className="grid grid-cols-2 gap-3">
        <FieldWrap label={t("odometer")} htmlFor="fixOdometer">
          <Input id="fixOdometer" name="odometer" type="number" inputMode="numeric" min={0} defaultValue={odometer} required />
        </FieldWrap>
        <FieldWrap label={t("battery")} htmlFor="fixBattery">
          <Input id="fixBattery" name="batteryLevel" type="number" inputMode="numeric" min={0} max={100} defaultValue={battery} required />
        </FieldWrap>
      </div>
      {media.photosField(t("media.addPhotos"))}
      <span className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {common("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={reveal.hide} disabled={pending}>
          {common("cancel")}
        </Button>
      </span>
      {error && (
        <p className="text-[13px] text-status-danger" role="alert">
          {t.has(`errors.${error}`) ? t(`errors.${error}`) : error}
        </p>
      )}
    </form>
  );
}
