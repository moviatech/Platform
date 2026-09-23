"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { createClassPhotoUploads, saveClassPhotos, saveClassVideo, type ClassVideoState } from "./class-photo-actions";
import { createPhotoUploads, savePhotos, saveVehicleVideo, type PhotoAdd, type PhotoBatch } from "./photo-actions";
import { flawSlot, type PhotoSlot } from "./photo-slots";

export type PhotoOwner = { kind: "vehicle" | "class"; id: string };
type Photo = { id: string; slot: string; url: string; note: string | null };
type Draft = { key: string; slot: string; file: File; preview: string; note?: string };

const accept = "image/jpeg,image/png,image/webp";

async function shrink(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size < 1500000) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
  return blob ?? file;
}

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}

export function PhotoSlots({ owner, slots, photos, editable: allowed, title, notice, video }: { owner: PhotoOwner; slots: PhotoSlot[]; photos: Photo[]; editable: boolean; title?: string; notice?: string; video?: { url: string | null; editable?: boolean } }) {
  const t = useTranslations("fleet.photos");
  const fleet = useTranslations("fleet");
  const common = useTranslations("common");
  const [editing, setEditing] = useState(false);
  const [videoDraft, setVideoDraft] = useState(video?.url ?? "");
  const [videoError, setVideoError] = useState<string | null>(null);
  const videoEditable = video !== undefined && video.editable !== false;
  const videoChanged = videoEditable && videoDraft.trim() !== (video?.url ?? "");
  const editable = allowed && editing;
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [removals, setRemovals] = useState<string[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState("");
  const flawInput = useRef<HTMLInputElement>(null);
  const saving = progress !== null;
  const bySlot = new Map(photos.filter((photo) => photo.slot !== flawSlot).map((photo) => [photo.slot, photo]));
  const draftOf = new Map(drafts.filter((draft) => draft.slot !== flawSlot).map((draft) => [draft.slot, draft]));
  const flaws = photos.filter((photo) => photo.slot === flawSlot);
  const flawDrafts = drafts.filter((draft) => draft.slot === flawSlot);
  const done = slots.filter((slot) => (bySlot.has(slot.key) && !removals.includes(bySlot.get(slot.key)!.id)) || draftOf.has(slot.key)).length;
  const shared = owner.kind === "class";
  const groups = (["showcase", "archive"] as const).filter((group) => slots.some((slot) => slot.group === group));
  const changes = drafts.length + removals.length;

  const add = (slot: string, file: File | undefined, flawNote?: string) => {
    if (!file) return;
    const draft: Draft = { key: crypto.randomUUID(), slot, file, preview: URL.createObjectURL(file), note: flawNote };
    setDrafts((list) => {
      const replaced = slot === flawSlot ? null : list.find((item) => item.slot === slot);
      if (replaced) URL.revokeObjectURL(replaced.preview);
      return [...list.filter((item) => item !== replaced), draft];
    });
    setFailed((list) => list.filter((key) => key !== slot));
    if (slot === flawSlot) setNote("");
  };

  const drop = (key: string) =>
    setDrafts((list) => {
      const gone = list.find((item) => item.key === key);
      if (gone) URL.revokeObjectURL(gone.preview);
      return list.filter((item) => item.key !== key);
    });

  const toggleRemoval = (photoId: string) => setRemovals((list) => (list.includes(photoId) ? list.filter((id) => id !== photoId) : [...list, photoId]));

  const reset = () => {
    for (const draft of drafts) URL.revokeObjectURL(draft.preview);
    setDrafts([]);
    setRemovals([]);
    setFailed([]);
    setNote("");
  };

  const cancel = () => {
    reset();
    setVideoDraft(video?.url ?? "");
    setVideoError(null);
    setEditing(false);
  };

  const save = async () => {
    if (!changes && !videoChanged) {
      cancel();
      return;
    }
    setProgress({ done: 0, total: drafts.length });
    setFailed([]);
    let videoOk = true;
    if (videoChanged) {
      const form = new FormData();
      form.set(shared ? "classId" : "vehicleId", owner.id);
      form.set("videoUrl", videoDraft.trim());
      const result = await (shared ? saveClassVideo({}, form) : saveVehicleVideo({}, form)).catch((): ClassVideoState => ({ error: "failed" }));
      videoOk = Boolean(result.ok);
      setVideoError(result.ok ? null : result.error === "video" || result.error === "invalid" ? result.error : "failed");
    }
    if (!changes) {
      setProgress(null);
      if (videoOk) setEditing(false);
      return;
    }
    const blobs = await Promise.all(drafts.map((draft) => shrink(draft.file).catch(() => draft.file as Blob)));
    const files = drafts.map((draft, index) => ({ slot: draft.slot, type: blobs[index].type || draft.file.type, size: blobs[index].size }));
    const targets = files.length ? await (shared ? createClassPhotoUploads(owner.id, files) : createPhotoUploads(owner.id, files)).catch(() => files.map(() => null)) : [];
    const uploaded: Array<PhotoAdd & { key: string }> = [];
    let count = 0;
    await pool(
      drafts.map((draft, index) => ({ draft, index })),
      4,
      async ({ draft, index }) => {
        const target = targets[index];
        if (target) {
          const response = await fetch(target.url, { method: "PUT", headers: { "content-type": files[index].type, "x-upsert": "false" }, body: blobs[index] }).catch(() => null);
          if (response?.ok) uploaded.push({ key: draft.key, slot: draft.slot, path: target.path, type: files[index].type, size: files[index].size, note: draft.note });
        }
        count += 1;
        setProgress({ done: count, total: drafts.length });
      },
    );
    const add = uploaded.map(({ slot, path, type, size, note: flawNote }) => ({ slot, path, type, size, note: flawNote }));
    const result = await (shared ? saveClassPhotos({ classId: owner.id, add, remove: removals }) : savePhotos({ vehicleId: owner.id, add, remove: removals })).catch((): PhotoBatch => ({ error: "failed" }));
    const rejected = new Set(result.ok ? [] : (result.failed ?? [...add.map((item) => item.path), ...removals]));
    const savedKeys = new Set(uploaded.filter((item) => !rejected.has(item.path)).map((item) => item.key));
    const left = drafts.filter((draft) => !savedKeys.has(draft.key));
    for (const draft of drafts) if (savedKeys.has(draft.key)) URL.revokeObjectURL(draft.preview);
    setDrafts(left);
    setRemovals(removals.filter((id) => rejected.has(id)));
    setFailed(left.map((draft) => (draft.slot === flawSlot ? draft.key : draft.slot)).concat(removals.filter((id) => rejected.has(id))));
    setProgress(null);
    if (videoOk && !left.length && !removals.some((id) => rejected.has(id))) setEditing(false);
  };

  const tile = (slot: PhotoSlot) => {
    const photo = bySlot.get(slot.key);
    const draft = draftOf.get(slot.key);
    const removing = Boolean(photo && removals.includes(photo.id));
    const src = draft?.preview ?? (removing ? undefined : photo?.url);
    return (
      <li key={slot.key}>
        <label className={cn("group relative block aspect-[4/3] overflow-hidden rounded-xl", src ? "bg-pearl" : "border border-dashed border-ink/20 bg-pearl/50", draft && "ring-2 ring-gold/70", editable && !saving && "cursor-pointer hover:border-gold/60")}>
          {src ? <Image src={src} alt="" fill unoptimized sizes="12rem" className="object-cover" /> : <span className="absolute inset-0 flex items-center justify-center text-[20px] text-muted">+</span>}
          {editable && <input type="file" accept={accept} className="sr-only" disabled={saving} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; add(slot.key, file); }} />}
        </label>
        <p className="mt-1 flex items-center justify-between gap-2 text-[12px]">
          <span className={cn("truncate", src ? "text-charcoal" : "text-muted")}>{t(`slots.${slot.key}`)}</span>
          {failed.includes(slot.key) || (photo && failed.includes(photo.id)) ? (
            <span className="text-status-danger">{t("failed")}</span>
          ) : draft ? (
            editable && (
              <button type="button" disabled={saving} onClick={() => drop(draft.key)} className="shrink-0 text-muted hover:text-ink">
                {t("undo")}
              </button>
            )
          ) : photo ? (
            <span className="flex shrink-0 items-center gap-2">
              {!removing && (
                <a href={photo.url} target="_blank" rel="noreferrer" className="text-muted hover:text-ink">
                  {t("view")}
                </a>
              )}
              {editable && (
                <button type="button" disabled={saving} onClick={() => toggleRemoval(photo.id)} className={cn("text-muted", removing ? "hover:text-ink" : "hover:text-status-danger")}>
                  {removing ? t("undo") : t("remove")}
                </button>
              )}
            </span>
          ) : null}
        </p>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2.5 text-sm font-semibold">
          {title ?? t("title")}
          <span className={cn("rounded-pill px-2.5 py-0.5 text-[12px] font-medium tabular-nums", done === slots.length ? "bg-status-available/12 text-status-available" : "bg-status-limited/15 text-[#a87415]")}>
            {done} / {slots.length}
          </span>
          {notice && <span className="text-[12px] font-normal text-muted">{notice}</span>}
        </h2>
        {allowed &&
          (editing ? (
            <span className="flex shrink-0 items-center gap-2">
              <Button type="button" size="sm" disabled={saving} onClick={() => void save()}>
                {progress?.total ? t("saving", progress) : common("save")}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={cancel}>
                {common("cancel")}
              </Button>
            </span>
          ) : (
            <Button type="button" size="sm" variant="secondary" onClick={() => { setVideoDraft(video?.url ?? ""); setEditing(true); }}>
              {common("edit")}
            </Button>
          ))}
      </div>
      {video !== undefined &&
        (editable && videoEditable ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium tracking-wide text-charcoal">{fleet("fields.video")}</span>
            <input value={videoDraft} onChange={(event) => setVideoDraft(event.target.value)} type="url" inputMode="url" maxLength={200} placeholder="https://vimeo.com/..." aria-label={fleet("fields.video")} disabled={saving} className="h-9 max-w-sm flex-1 rounded-xl border border-ink/10 bg-white px-3 text-[13px] placeholder:text-muted/70 focus:border-gold/60 focus:outline-none" />
            {videoError && (
              <span className="text-[13px] text-status-danger" role="alert">
                {fleet(`errors.${videoError}`)}
              </span>
            )}
          </div>
        ) : video.url ? (
          <p className="flex items-center gap-2 text-[13px]">
            <span className="text-xs font-medium tracking-wide text-charcoal">{fleet("fields.video")}</span>
            <a href={video.url} target="_blank" rel="noreferrer" className="truncate text-muted hover:text-ink">
              {video.url}
            </a>
          </p>
        ) : null)}
      {groups.map((group) => (
        <div key={group}>
          {!shared && <p className="mb-2 text-[11px] font-medium tracking-[0.12em] text-muted uppercase">{t(`groups.${group}`)}</p>}
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{slots.filter((slot) => slot.group === group).map(tile)}</ul>
        </div>
      ))}
      {!shared && (
        <div>
          <p className="mb-2 text-[11px] font-medium tracking-[0.12em] text-muted uppercase">{t("groups.flaws")}</p>
          {(flaws.length > 0 || flawDrafts.length > 0) && (
            <ul className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {flaws.map((photo) => {
                const removing = removals.includes(photo.id);
                return (
                  <li key={photo.id}>
                    <a href={photo.url} target="_blank" rel="noreferrer" className={cn("relative block aspect-[4/3] overflow-hidden rounded-xl bg-pearl", removing && "opacity-30")}>
                      <Image src={photo.url} alt="" fill unoptimized sizes="12rem" className="object-cover" />
                    </a>
                    <p className="mt-1 flex items-center justify-between gap-2 text-[12px]">
                      <span className="truncate text-charcoal">{photo.note}</span>
                      {failed.includes(photo.id) ? (
                        <span className="shrink-0 text-status-danger">{t("failed")}</span>
                      ) : (
                        editable && (
                          <button type="button" disabled={saving} onClick={() => toggleRemoval(photo.id)} className={cn("shrink-0 text-muted", removing ? "hover:text-ink" : "hover:text-status-danger")}>
                            {removing ? t("undo") : t("remove")}
                          </button>
                        )
                      )}
                    </p>
                  </li>
                );
              })}
              {flawDrafts.map((draft) => (
                <li key={draft.key}>
                  <span className="relative block aspect-[4/3] overflow-hidden rounded-xl bg-pearl ring-2 ring-gold/70">
                    <Image src={draft.preview} alt="" fill unoptimized sizes="12rem" className="object-cover" />
                  </span>
                  <p className="mt-1 flex items-center justify-between gap-2 text-[12px]">
                    <span className="truncate text-charcoal">{draft.note}</span>
                    {failed.includes(draft.key) ? (
                      <span className="shrink-0 text-status-danger">{t("failed")}</span>
                    ) : (
                      editable && (
                        <button type="button" disabled={saving} onClick={() => drop(draft.key)} className="shrink-0 text-muted hover:text-ink">
                          {t("undo")}
                        </button>
                      )
                    )}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {editable && (
            <div className="flex flex-wrap items-center gap-2">
              <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} placeholder={t("flawNote")} aria-label={t("flawNote")} className="h-9 w-56 rounded-xl border border-ink/10 bg-white px-3 text-[13px] placeholder:text-muted/70 focus:border-gold/60 focus:outline-none" />
              <Button type="button" size="sm" variant="secondary" disabled={saving || !note.trim()} onClick={() => flawInput.current?.click()}>
                {t("addFlaw")}
              </Button>
              <input ref={flawInput} type="file" accept={accept} className="sr-only" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; add(flawSlot, file, note.trim()); }} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
