"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { can, requirePermission } from "@/lib/auth/staff";
import { scopeAllows } from "@/lib/auth/scope";
import { createAdminClient } from "@/lib/supabase/admin";
import { flawSlot, slotsFor, slotVisibility } from "./photo-slots";
import { privateBucket, publicBucket } from "./photos";
import { videoLink, videoRef } from "./video";

const maxBytes = 20 * 1024 * 1024;
const allowed = /^image\/(jpeg|png|webp)$/;
const uuid = z.uuid();

export type PhotoTarget = { path: string; url: string } | null;
export type PhotoResult = { ok?: boolean; error?: "invalid" | "forbidden" | "failed" };
export type PhotoFile = { slot: string; type: string; size: number };
export type PhotoAdd = { slot: string; path: string; type: string; size: number; note?: string };
export type PhotoBatch = { ok?: boolean; error?: "invalid" | "forbidden" | "failed"; failed?: string[] };
const maxBatch = 60;

export type VehicleVideoState = { ok?: boolean; error?: "invalid" | "forbidden" | "video" | "failed"; value?: string };

export async function saveVehicleVideo(_: VehicleVideoState, form: FormData): Promise<VehicleVideoState> {
  const parsed = z.object({ vehicleId: uuid, videoUrl: z.string().trim().max(200) }).safeParse({ vehicleId: form.get("vehicleId"), videoUrl: form.get("videoUrl") ?? "" });
  if (!parsed.success) return { error: "invalid" };
  const session = await requirePermission("vehicle.edit");
  if (!(await scopeAllows(session, { vehicle: parsed.data.vehicleId }))) return { error: "forbidden" };
  const ref = parsed.data.videoUrl ? videoRef(parsed.data.videoUrl) : null;
  const link = ref ? videoLink(ref) : null;
  if (parsed.data.videoUrl && !link) return { error: "video", value: parsed.data.videoUrl };
  const { data, error } = await createAdminClient().from("vehicles").update({ video_url: link }).eq("id", parsed.data.vehicleId).select("id");
  if (error || !data?.length) return { error: "failed", value: parsed.data.videoUrl };
  await audit({ actorUserId: session.userId, actorType: "STAFF", action: "vehicle.video_updated", entityType: "vehicle", entityId: parsed.data.vehicleId, metadata: { by: session.displayName, video: link } });
  revalidatePath("/ops/fleet", "layout");
  return { ok: true };
}

async function photographer(vehicleId: string) {
  const session = await requirePermission("vehicle.view");
  if (!can(session, "vehicle.edit") && !can(session, "vehicle.inspect") && !can(session, "prep.manage")) return null;
  if (!uuid.safeParse(vehicleId).success || !(await scopeAllows(session, { vehicle: vehicleId }))) return null;
  return session;
}

async function slotsOf(vehicleId: string) {
  const { data } = await createAdminClient().from("vehicles").select("vehicle_class:vehicle_classes(model, slug)").eq("id", vehicleId).maybeSingle();
  return slotsFor((data as unknown as { vehicle_class: { model: string; slug: string } | null } | null)?.vehicle_class);
}

const bucketFor = (visibility: string) => (visibility === "CUSTOMER" ? publicBucket : privateBucket);
const prefix = (vehicleId: string, slot: string) => `baseline/${vehicleId}/${slot}-`;

const fileOk = (file: PhotoFile) => Boolean(file) && typeof file.slot === "string" && typeof file.type === "string" && allowed.test(file.type) && typeof file.size === "number" && file.size >= 0 && file.size <= maxBytes;

export async function createPhotoUploads(vehicleId: string, files: PhotoFile[]): Promise<PhotoTarget[]> {
  const list = Array.isArray(files) ? files.slice(0, maxBatch) : [];
  if (!list.length || !(await photographer(vehicleId))) return list.map(() => null);
  const slots = await slotsOf(vehicleId);
  const storage = createAdminClient().storage;
  return Promise.all(
    list.map(async (file) => {
      if (!fileOk(file) || (file.slot !== flawSlot && !slots.some((item) => item.key === file.slot))) return null;
      const path = `${prefix(vehicleId, file.slot)}${randomUUID()}.${file.type.split("/")[1].replace("jpeg", "jpg")}`;
      const { data } = await storage.from(bucketFor(slotVisibility(file.slot, slots))).createSignedUploadUrl(path);
      return data ? { path, url: data.signedUrl } : null;
    }),
  );
}

const addInput = z.object({ slot: z.string().regex(/^[a-z_]{2,40}$/), path: z.string().max(200), type: z.string().regex(allowed), size: z.number().int().min(0).max(maxBytes), note: z.string().trim().max(200).optional() });
const batchInput = z.object({ vehicleId: uuid, add: z.array(addInput).max(maxBatch), remove: z.array(uuid).max(maxBatch) });

export async function savePhotos(input: { vehicleId: string; add: PhotoAdd[]; remove: string[] }): Promise<PhotoBatch> {
  const parsed = batchInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const session = await photographer(parsed.data.vehicleId);
  if (!session) return { error: "forbidden" };
  const { vehicleId, add, remove } = parsed.data;
  const slots = await slotsOf(vehicleId);
  const supabase = createAdminClient();
  const failed: string[] = [];
  const { data: doomed } = remove.length ? await supabase.from("vehicle_photos").select("id, slot, storage_path, visibility").eq("vehicle_id", vehicleId).in("id", remove) : { data: [] };
  for (const row of doomed ?? []) {
    const { error } = await supabase.from("vehicle_photos").delete().eq("id", row.id);
    if (error) {
      failed.push(row.id);
      continue;
    }
    await supabase.storage.from(bucketFor(row.visibility)).remove([row.storage_path]);
    await audit({ actorUserId: session.userId, actorType: "STAFF", action: "vehicle.photo_removed", entityType: "vehicle", entityId: vehicleId, metadata: { by: session.displayName, slot: row.slot } });
  }
  for (const item of add) {
    const { slot, path, type, size, note } = item;
    if ((slot !== flawSlot && !slots.some((entry) => entry.key === slot)) || !path.startsWith(prefix(vehicleId, slot)) || (slot === flawSlot && !note)) {
      failed.push(path);
      continue;
    }
    const visibility = slotVisibility(slot, slots);
    const { data: previous } = slot === flawSlot ? { data: [] } : await supabase.from("vehicle_photos").select("id, storage_path, visibility").eq("vehicle_id", vehicleId).eq("slot", slot);
    if (previous?.length) await supabase.from("vehicle_photos").delete().in("id", previous.map((row) => row.id));
    const { error } = await supabase.from("vehicle_photos").insert({ vehicle_id: vehicleId, slot, visibility, storage_path: path, mime_type: type, size_bytes: size, note: slot === flawSlot ? note : null, created_by: session.userId });
    if (error) {
      failed.push(path);
      continue;
    }
    for (const row of previous ?? []) await supabase.storage.from(bucketFor(row.visibility)).remove([row.storage_path]);
    await audit({ actorUserId: session.userId, actorType: "STAFF", action: previous?.length ? "vehicle.photo_replaced" : "vehicle.photo_added", entityType: "vehicle", entityId: vehicleId, metadata: { by: session.displayName, slot, note: note ?? undefined } });
  }
  revalidatePath(`/ops/fleet/${vehicleId}`);
  revalidatePath("/ops/fleet");
  return failed.length ? { error: "failed", failed } : { ok: true };
}
