"use client";

import { useEffect, useEffectEvent, useRef, useState, type ChangeEvent, type RefObject } from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils/cn";
import { createPhotoUploads, createVideoUpload, inspectionPhotoUrls } from "./actions";
import { maxPhotoBytes, maxPhotos, maxVideoBytes, maxVideoSeconds, type InspectionKind, type UploadedPhoto, type UploadedVideo } from "./types";

type Shot = { key: string; path: string | null; type: string; size: number; preview: string | null; status: "uploading" | "done" | "failed"; file?: File };
type Clip = { name: string; item: UploadedVideo | null; progress: number | null; error: string | null };
type Draft = { fields?: Record<string, string | boolean>; photos?: UploadedPhoto[]; video?: { name: string; item: UploadedVideo } | null };

const imageType = /^image\/(jpeg|png|webp|heic|heif)$/;

function readDraft(key: string): Draft | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

function writeDraft(key: string, draft: Draft) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {}
}

function dropDraft(key: string) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {}
}

const draftKey = (kind: InspectionKind, reservationId: string, scope?: string) => `movia.handover.${kind}.${reservationId}${scope ? `.${scope}` : ""}`;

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

function snapshot(form: HTMLFormElement | null, names: string[] | "all") {
  const fields: Record<string, string | boolean> = {};
  if (!form) return fields;
  for (const element of Array.from(form.elements)) {
    if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) || !element.name) continue;
    if (element instanceof HTMLInputElement && ["hidden", "file", "submit", "button"].includes(element.type)) continue;
    if (names !== "all" && !names.includes(element.name)) continue;
    fields[element.name] = element instanceof HTMLInputElement && element.type === "checkbox" ? element.checked : element.value;
  }
  return fields;
}

function restore(form: HTMLFormElement | null, fields: Record<string, string | boolean>) {
  if (!form) return;
  for (const [name, value] of Object.entries(fields)) {
    const element = form.elements.namedItem(name);
    if (element instanceof HTMLInputElement) {
      if (element.type === "checkbox") element.checked = Boolean(value);
      else if (!["hidden", "file"].includes(element.type)) element.value = String(value);
    } else if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
      element.value = String(value);
    }
  }
}

type Options = { reservationId: string; kind: InspectionKind; formRef: RefObject<HTMLFormElement | null>; fields: string[] | "all"; videoEnabled: boolean; onRestore?: () => void; keep?: boolean; scope?: string; limit?: number };

export function useInspectionMedia({ reservationId, kind, formRef, fields, videoEnabled, onRestore, keep = true, scope, limit = maxPhotos }: Options) {
  const t = useTranslations("handover");
  const key = draftKey(kind, reservationId, scope);
  const [shots, setShots] = useState<Shot[]>([]);
  const [clip, setClip] = useState<Clip | null>(null);
  const shotsRef = useRef<Shot[]>([]);
  const clipRef = useRef<Clip | null>(null);
  const previews = useRef(new Set<string>());

  const persist = () => {
    if (!keep) return;
    const current = clipRef.current;
    writeDraft(key, {
      fields: snapshot(formRef.current, fields),
      photos: shotsRef.current.filter((shot) => shot.status === "done" && shot.path).map((shot) => ({ path: shot.path as string, type: shot.type, size: shot.size })),
      video: current?.item ? { name: current.name, item: current.item } : null,
    });
  };

  const update = (change: (list: Shot[]) => Shot[]) => {
    shotsRef.current = change(shotsRef.current);
    setShots(shotsRef.current);
  };

  const loadDraft = useEffectEvent(() => {
    const draft = keep ? readDraft(key) : null;
    if (!draft) return;
    if (draft.fields) restore(formRef.current, draft.fields);
    const photos = (draft.photos ?? []).slice(0, limit);
    if (photos.length) {
      update(() => photos.map((photo) => ({ key: photo.path, path: photo.path, type: photo.type, size: photo.size, preview: null, status: "done" as const })));
      void inspectionPhotoUrls(reservationId, kind, photos.map((photo) => photo.path))
        .then((urls) => update((list) => list.map((shot) => (shot.path && urls[shot.path] && !shot.preview ? { ...shot, preview: urls[shot.path] } : shot))))
        .catch(() => null);
    }
    if (draft.video?.item) {
      clipRef.current = { name: draft.video.name, item: draft.video.item, progress: null, error: null };
      setClip(clipRef.current);
    }
    onRestore?.();
  });

  useEffect(() => {
    queueMicrotask(() => loadDraft());
    const made = previews.current;
    return () => {
      for (const url of made) URL.revokeObjectURL(url);
      made.clear();
    };
  }, []);

  const upload = async (items: Shot[]) => {
    const targets = await createPhotoUploads(reservationId, kind, items.map((item) => ({ type: item.type, size: item.size }))).catch(() => items.map(() => null));
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(3, items.length) }, async () => {
        while (next < items.length) {
          const index = next++;
          const item = items[index];
          const target = targets[index];
          const response = target && item.file ? await fetch(target.url, { method: "PUT", headers: { "content-type": item.type, "x-upsert": "false" }, body: item.file }).catch(() => null) : null;
          const ok = Boolean(target && response?.ok);
          update((list) => list.map((shot) => (shot.key === item.key ? { ...shot, status: ok ? "done" : "failed", path: ok && target ? target.path : null } : shot)));
        }
      }),
    );
    persist();
  };

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const room = limit - shotsRef.current.length;
    const files = Array.from(event.currentTarget.files ?? [])
      .filter((file) => imageType.test(file.type) && file.size <= maxPhotoBytes)
      .slice(0, Math.max(0, room));
    event.currentTarget.value = "";
    if (!files.length) return;
    const items: Shot[] = files.map((file, index) => {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      return { key: `${Date.now()}-${index}-${file.name}`, path: null, type: file.type, size: file.size, preview, status: "uploading", file };
    });
    update((list) => [...list, ...items]);
    void upload(items);
  };

  const retry = (item: Shot) => {
    update((list) => list.map((shot) => (shot.key === item.key ? { ...shot, status: "uploading" } : shot)));
    void upload([{ ...item, status: "uploading" }]);
  };

  const remove = (item: Shot) => {
    update((list) => list.filter((shot) => shot.key !== item.key));
    persist();
  };

  const pickVideo = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (!file) return;
    const set = (value: Clip | null) => {
      clipRef.current = value;
      setClip(value);
    };
    const duration = await videoDuration(file);
    if (file.size > maxVideoBytes) return set({ name: file.name, item: null, progress: null, error: t("videoTooBig") });
    if (duration > maxVideoSeconds) return set({ name: file.name, item: null, progress: null, error: t("videoTooLong", { seconds: maxVideoSeconds }) });
    set({ name: file.name, item: null, progress: 0, error: null });
    try {
      const target = await createVideoUpload(reservationId, kind, { type: file.type, size: file.size });
      if (!target) throw new Error("upload_failed");
      await putWithProgress(target.url, file, (ratio) => set({ name: file.name, item: null, progress: ratio, error: null }));
      set({ name: file.name, item: { key: target.key, type: file.type, size: file.size, duration }, progress: null, error: null });
    } catch {
      set({ name: file.name, item: null, progress: null, error: t("errors.upload_failed") });
    }
    persist();
  };

  const busy = shots.some((shot) => shot.status === "uploading") || (clip !== null && clip.progress !== null);
  const failed = shots.some((shot) => shot.status === "failed");

  const photosField = (label: string) => (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium tracking-wide text-charcoal">{label}</span>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
        {shots.map((shot) => (
          <div key={shot.key} className={cn("relative aspect-square overflow-hidden rounded-lg bg-pearl", shot.status === "failed" && "ring-2 ring-status-danger/60")}>
            {shot.preview && <Image src={shot.preview} alt="" fill unoptimized sizes="120px" className="object-cover" />}
            {shot.status === "uploading" && <span className="absolute inset-0 flex items-center justify-center bg-white/60 text-[11px] text-charcoal">{t("media.uploading")}</span>}
            {shot.status === "failed" && (
              <button type="button" onClick={() => retry(shot)} className="absolute inset-0 flex items-center justify-center bg-white/70 text-[11px] font-medium text-status-danger">
                {t("media.retry")}
              </button>
            )}
            <button type="button" onClick={() => remove(shot)} aria-label={t("media.remove")} className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-ink/70 text-[13px] leading-none text-white">
              ×
            </button>
          </div>
        ))}
        {shots.length < limit && (
          <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-ink/20 bg-pearl/60 text-[12px] text-charcoal hover:border-gold/60 hover:bg-gold/5">
            <span className="text-lg leading-none">+</span>
            {t("media.add")}
            <input type="file" accept="image/*" multiple={limit > 1} onChange={pick} className="sr-only" />
          </label>
        )}
      </div>
    </div>
  );

  const videoField = videoEnabled ? (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium tracking-wide text-charcoal">{t("videoPick")}</span>
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        {clip && (clip.item || clip.progress !== null) ? (
          <>
            <span className="min-w-0 truncate text-charcoal">▶ {clip.name}</span>
            {clip.progress !== null ? (
              <span className="text-muted">{t("uploading", { percent: Math.round(clip.progress * 100) })}</span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  clipRef.current = null;
                  setClip(null);
                  persist();
                }}
                className="rounded-pill px-2.5 py-1 text-[12px] text-status-danger hairline hover:bg-status-danger/10"
              >
                {t("media.remove")}
              </button>
            )}
          </>
        ) : (
          <label className="cursor-pointer rounded-pill px-3.5 py-1.5 text-[13px] font-medium text-charcoal hairline hover:border-ink/25">
            {t("media.pickVideo")}
            <input type="file" accept="video/*" onChange={(event) => void pickVideo(event)} className="sr-only" />
          </label>
        )}
      </div>
      {clip?.error && <p className="text-[13px] text-status-danger">{clip.error}</p>}
    </div>
  ) : null;

  const payload = () => ({
    photos: shotsRef.current.filter((shot) => shot.status === "done" && shot.path).map((shot) => ({ path: shot.path as string, type: shot.type, size: shot.size })),
    videos: clipRef.current?.item ? [clipRef.current.item] : [],
  });

  const reset = () => {
    update(() => []);
    clipRef.current = null;
    setClip(null);
  };

  return { photosField, videoField, busy, failed, payload, persist, reset, clear: () => (keep ? dropDraft(key) : undefined) };
}
