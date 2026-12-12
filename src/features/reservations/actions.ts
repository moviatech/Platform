"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { BookingError, countAvailable, createReservation, priceTrip, tripSchema } from "@/features/booking/service";
import { approvalThresholdCents, requestApproval } from "@/features/finance/approvals";
import { coverAllows } from "@/features/fleet/types";
import { notifyReservation } from "@/features/notifications/emails";
import { neverConfirmed, settleCancellation, type Collection, type Settlement } from "@/features/payments/cancel-settlement";
import { bookingSecured, customerHasCard } from "@/features/payments/service";
import type { Quote } from "@/features/pricing/quote";
import { audit } from "@/lib/audit";
import { can, requirePermission } from "@/lib/auth/staff";
import { requireScope, scopeAllows } from "@/lib/auth/scope";
import { stripeConfigured } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { adjustmentTotal, immediateAdjustments, readAdjustments, type AdjustmentDraft } from "./adjustment";
import { addManualLine } from "./apply-change";
import { completeBackfill, readBackfill } from "./backfill";
import { bookingSources, reservationStatuses, transitions, type ReservationStatus } from "./types";

export type DraftValues = Record<string, string>;

export type DraftState = {
  values?: DraftValues;
  addOns?: string[];
  quote?: Quote;
  available?: Array<{ id: string; fleetNumber: string }>;
  couponError?: string;
  error?: string;
};

const customerSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  email: z.union([z.email().max(200), z.literal("")]),
  phone: z.string().trim().max(40),
  wechat: z.string().trim().max(60),
  language: z.enum(["zh", "en"]),
});

const extraSchema = z.object({
  source: z.enum(bookingSources),
  vehicleId: z.union([z.uuid(), z.literal("")]),
  deliveryAddress: z.string().trim().max(300),
  customerNotes: z.string().trim().max(2000),
  internalNotes: z.string().trim().max(2000),
  initialStatus: z.enum(["CONFIRMED", "REQUESTED", "COMPLETED"]),
});

const text = (form: FormData, key: string) => String(form.get(key) ?? "");

function adjustmentDrafts(form: FormData): AdjustmentDraft[] | null {
  const kinds = form.getAll("adjustKind").map(String);
  const notes = form.getAll("adjustNote").map(String);
  const amounts = form.getAll("adjustAmount").map(String);
  if (kinds.length !== amounts.length || notes.length !== amounts.length) return null;
  return amounts.map((amount, index) => ({ kind: kinds[index] === "fee" ? "fee" : "discount", note: notes[index], amount }));
}

export async function draftReservation(_: DraftState, form: FormData): Promise<DraftState> {
  const session = await requirePermission("reservation.create");
  const intent = text(form, "intent");
  const addOns = form.getAll("addOns").map(String);
  const values: DraftValues = {};
  for (const key of [
    "classSlug", "pickupDate", "pickupTime", "returnDate", "returnTime", "protection", "ratePlan", "ageBand", "pickupMethod",
    "fullName", "email", "phone", "wechat", "language", "source", "vehicleId", "deliveryAddress", "customerNotes", "internalNotes", "initialStatus", "leadId", "locationId", "extraDrivers", "spouseDriver", "couponCode", "paidMethod", "paidOn", "startOdometer", "endOdometer",
  ]) {
    values[key] = text(form, key);
  }

  const trip = tripSchema.safeParse({ ...values, addOns });
  if (!trip.success || values.locationId === "") return { values, addOns, error: "invalid_trip" };

  try {
    await requireScope(session, { location: trip.data.locationId ?? null });
    const priced = await priceTrip(trip.data, { enforceLeadTime: false, coupon: { soft: intent !== "create" } });
    const cars = await countAvailable(priced.vehicleClass.id, priced.pickupAt, priced.returnAt, priced.location.id, { anyLength: true });
    const available = cars.filter((car) => coverAllows(car.cover, trip.data.protection)).map((car) => ({ id: car.id, fleetNumber: car.fleetNumber }));
    const drafts = adjustmentDrafts(form);
    const adjustments = drafts ? readAdjustments(drafts) : null;
    const adjustCents = adjustments ? adjustmentTotal(adjustments) : 0;
    const draft = { values, addOns, quote: priced.quote, available, couponError: priced.couponError };
    if (!adjustments || (adjustments.length > 0 && !can(session, "reservation.edit")) || priced.quote.totalCents + adjustCents < 0) return { ...draft, error: "invalid_adjustment" };
    if (cars.length > 0 && available.length === 0) return { ...draft, error: "cover_only" };

    if (intent !== "create") return draft;

    const immediate = immediateAdjustments(adjustments, session.permissions.has("finance.approve") ? null : approvalThresholdCents);
    const customer = customerSchema.safeParse(values);
    const extra = extraSchema.safeParse(values);
    if (!customer.success || !extra.success) return { ...draft, error: "invalid_customer" };
    if (!customer.data.email && !customer.data.phone && !customer.data.wechat) {
      return { ...draft, error: "contact_required" };
    }
    const past = extra.data.initialStatus === "COMPLETED";
    const backfill = past ? readBackfill(values, priced.location.timezone) : null;
    if (past) {
      if (!can(session, "reservation.backfill")) return { ...draft, error: "backfill_forbidden" };
      if (!extra.data.vehicleId) return { ...draft, error: "backfill_vehicle" };
      if (priced.returnAt.getTime() > Date.now()) return { ...draft, error: "backfill_future" };
      if (!backfill) return { ...draft, error: "backfill_invalid" };
      if (immediate.length !== adjustments.length) return { ...draft, error: "backfill_approval" };
    }
    if (extra.data.initialStatus === "CONFIRMED" && stripeConfigured() && priced.quote.totalCents + adjustmentTotal(immediate) > 0 && !(await customerHasCard(customer.data.email || null))) {
      return { ...draft, error: "card_required_new" };
    }

    const created = await createReservation({
      priced,
      trip: trip.data,
      customer: {
        fullName: customer.data.fullName,
        email: customer.data.email || null,
        phone: customer.data.phone || null,
        wechat: customer.data.wechat || null,
        language: customer.data.language,
      },
      vehicleId: extra.data.vehicleId || null,
      anyLength: true,
      status: extra.data.initialStatus === "COMPLETED" ? "CONFIRMED" : extra.data.initialStatus,
      source: extra.data.source,
      deliveryAddress: extra.data.deliveryAddress || null,
      customerNotes: extra.data.customerNotes || null,
      internalNotes: extra.data.internalNotes || null,
      leadId: /^[0-9a-f-]{36}$/i.test(values.leadId) ? values.leadId : null,
      createdBy: session.userId,
    });
    if (/^[0-9a-f-]{36}$/i.test(values.leadId)) {
      await createAdminClient().from("leads").update({ status: "CONVERTED" }).eq("id", values.leadId);
    }

    await audit({
      actorUserId: session.userId,
      actorType: "STAFF",
      action: "reservation.created",
      entityType: "reservation",
      entityId: created.id,
      metadata: { by: session.displayName, number: created.number, source: extra.data.source, totalCents: priced.quote.totalCents, coupon: priced.coupon?.code },
    });
    for (const adjustment of adjustments) {
      if (!immediate.includes(adjustment)) {
        await requestApproval({ kind: "DISCOUNT", reservationId: created.id, amountCents: adjustment.cents, reason: adjustment.note, payload: { description: adjustment.note }, requestedBy: session.userId, requesterName: session.displayName });
      } else {
        const applied = await addManualLine({ reservationId: created.id, kind: adjustment.kind, description: adjustment.note, amountCents: adjustment.cents });
        if (applied) await audit({ actorUserId: session.userId, actorType: "STAFF", action: "reservation.adjustment_added", entityType: "reservation", entityId: created.id, metadata: { by: session.displayName, number: created.number, kind: adjustment.kind, description: adjustment.note, amountCents: applied.cents, totalCents: applied.totalCents } });
      }
    }
    if (backfill) {
      const done = await completeBackfill({ ...backfill, reservationId: created.id, number: created.number, vehicleId: created.vehicle_id, pickupAt: priced.pickupAt, returnAt: priced.returnAt, timeZone: priced.location.timezone, actor: { userId: session.userId, displayName: session.displayName } });
      if (!done) return { ...draft, error: "backfill_failed" };
    } else if (extra.data.initialStatus === "CONFIRMED") await notifyReservation("confirmed", created.id, { dedupeKey: `confirmed:${created.id}` }).catch(() => undefined);
    else if (extra.data.initialStatus === "REQUESTED") await notifyReservation("requested", created.id).catch(() => undefined);
    revalidatePath("/ops", "layout");
    redirect(`/reservations/${created.id}`);
  } catch (cause) {
    if (cause instanceof BookingError) return { values, addOns, error: cause.code };
    throw cause;
  }
}

export type ReservationActionState = { ok?: boolean; error?: string; pending?: boolean; relink?: boolean; settlement?: Settlement; collection?: Collection };

const statusInput = z.object({
  reservationId: z.uuid(),
  status: z.enum(reservationStatuses),
  reason: z.string().trim().max(500),
});

export async function changeReservationStatus(_: ReservationActionState, form: FormData): Promise<ReservationActionState> {
  const parsed = statusInput.safeParse({ reservationId: form.get("reservationId"), status: form.get("status"), reason: form.get("reason") ?? "" });
  if (!parsed.success) return { error: "invalid" };
  const { reservationId, status, reason } = parsed.data;
  if (status === "ACTIVE" || status === "COMPLETED") return { error: "use_handover" };

  const session = await requirePermission(status === "CANCELLED" || status === "NO_SHOW" ? "reservation.cancel" : "reservation.edit");
  await requireScope(session, { reservation: reservationId });
  const supabase = createAdminClient();
  const { data: before } = await supabase.from("reservations").select("status, number").eq("id", reservationId).maybeSingle();
  if (!before) return { error: "not_found" };
  if (!transitions[before.status as ReservationStatus]?.includes(status)) return { error: "invalid_transition" };
  const waived = form.get("waiveFee") === "on" && (status === "CANCELLED" || status === "NO_SHOW");
  if (waived && !session.permissions.has("finance.approve")) return { error: "waive_forbidden" };
  if (status === "CONFIRMED" && stripeConfigured() && !(await bookingSecured(reservationId))) return { error: "card_required" };

  const { error } = await supabase.rpc("set_reservation_status", { p_reservation_id: reservationId, p_status: status, p_reason: reason || null });
  if (error) {
    const code = ["invalid_transition", "vehicle_required"].find((item) => error.message.includes(item));
    return { error: code ?? "failed" };
  }

  await audit({
    actorUserId: session.userId,
    actorType: "STAFF",
    action: "reservation.status_changed",
    entityType: "reservation",
    entityId: reservationId,
    metadata: { by: session.displayName, number: before.number, from: before.status, to: status, reason: reason || undefined, feeWaived: waived || undefined },
  });

  let settlement: Settlement | undefined;
  if (status === "CANCELLED" || status === "NO_SHOW") {
    settlement = await settleCancellation(reservationId, status === "NO_SHOW", { userId: session.userId, type: "STAFF", createdBy: session.userId }, { waiveFee: waived || neverConfirmed(before.status) });
    await notifyReservation("cancelled", reservationId, { feeCents: settlement.feeCents, refundedCents: settlement.refundedCents, offlineDueCents: settlement.offlineDueCents }).catch(() => undefined);
  } else if (status === "CONFIRMED") {
    await notifyReservation("confirmed", reservationId).catch(() => undefined);
  }
  revalidatePath("/ops", "layout");
  return { ok: true, settlement };
}

const assignInput = z.object({ reservationId: z.uuid(), vehicleId: z.uuid() });

export async function assignVehicle(_: ReservationActionState, form: FormData): Promise<ReservationActionState> {
  const session = await requirePermission("reservation.assign_vehicle");
  const parsed = assignInput.safeParse({ reservationId: form.get("reservationId"), vehicleId: form.get("vehicleId") });
  if (!parsed.success) return { error: "invalid" };
  await requireScope(session, { reservation: parsed.data.reservationId });
  await requireScope(session, { vehicle: parsed.data.vehicleId });

  const supabase = createAdminClient();
  const { data: before } = await supabase.from("reservations").select("assigned_vehicle_id, number").eq("id", parsed.data.reservationId).maybeSingle();
  const { error } = await supabase.rpc("assign_reservation_vehicle", { p_reservation_id: parsed.data.reservationId, p_vehicle_id: parsed.data.vehicleId });
  if (error) {
    const code = ["vehicle_cover_conflict", "vehicle_not_available", "reservation_not_assignable"].find((item) => error.message.includes(item));
    return { error: code ?? (error.code === "23P01" ? "vehicle_not_available" : "failed") };
  }

  await audit({
    actorUserId: session.userId,
    actorType: "STAFF",
    action: "reservation.vehicle_assigned",
    entityType: "reservation",
    entityId: parsed.data.reservationId,
    metadata: { by: session.displayName, number: before?.number, from: before?.assigned_vehicle_id, to: parsed.data.vehicleId },
  });
  revalidatePath("/ops", "layout");
  return { ok: true };
}

export async function sendOverdueNotice(_: ReservationActionState, form: FormData): Promise<ReservationActionState> {
  const session = await requirePermission("vehicle.inspect");
  const parsed = z.uuid().safeParse(form.get("reservationId"));
  if (!parsed.success) return { error: "invalid" };
  await requireScope(session, { reservation: parsed.data });
  const supabase = createAdminClient();
  const { data: row } = await supabase.from("reservations").select("id, number, status, return_at, overdue_notice_at, self_service_state").eq("id", parsed.data).maybeSingle();
  if (!row) return { error: "not_found" };
  if (row.status !== "ACTIVE" || row.self_service_state === "RETURNED" || Date.parse(row.return_at) > Date.now()) return { error: "not_overdue" };
  if (row.overdue_notice_at) return { error: "already_sent" };
  const dedupeKey = `overdue:${row.id}:${row.return_at}`;
  const { data: earlier } = await supabase.from("notifications").select("created_at").eq("dedupe_key", dedupeKey).limit(1).maybeSingle();
  if (earlier) {
    await supabase.from("reservations").update({ overdue_notice_at: earlier.created_at }).eq("id", row.id).is("overdue_notice_at", null);
    revalidatePath(`/ops/reservations/${row.id}`);
    return { error: "already_sent" };
  }
  const { data: claimed } = await supabase.from("reservations").update({ overdue_notice_at: new Date().toISOString() }).eq("id", row.id).is("overdue_notice_at", null).select("id");
  if (!claimed?.length) return { error: "already_sent" };
  const sent = await notifyReservation("overdue", row.id, { dedupeKey }).catch(() => ({ sent: false as const }));
  if (!sent.sent) {
    await supabase.from("notifications").delete().eq("dedupe_key", dedupeKey);
    await supabase.from("reservations").update({ overdue_notice_at: null }).eq("id", row.id);
    return { error: "email_failed" };
  }
  await audit({ actorUserId: session.userId, actorType: "STAFF", action: "reservation.overdue_notice_sent", entityType: "reservation", entityId: row.id, metadata: { by: session.displayName, number: row.number, returnAt: row.return_at } });
  revalidatePath(`/ops/reservations/${row.id}`);
  return { ok: true };
}

const resendInput = z.object({ reservationId: z.uuid(), kind: z.enum(["confirmed", "updated"]) });
const resendStatuses: Record<"confirmed" | "updated", string[]> = { confirmed: ["CONFIRMED", "ACTIVE"], updated: ["REQUESTED", "PENDING_PAYMENT", "CONFIRMED", "ACTIVE"] };

export async function resendReservationEmail(_: ReservationActionState, form: FormData): Promise<ReservationActionState> {
  const session = await requirePermission("reservation.edit");
  const parsed = resendInput.safeParse({ reservationId: form.get("reservationId"), kind: form.get("kind") });
  if (!parsed.success) return { error: "invalid" };
  const { reservationId, kind } = parsed.data;
  await requireScope(session, { reservation: reservationId });
  const { data: row } = await createAdminClient().from("reservations").select("id, number, status").eq("id", reservationId).maybeSingle();
  if (!row) return { error: "not_found" };
  if (!resendStatuses[kind].includes(row.status)) return { error: "invalid_transition" };
  const sent = await notifyReservation(kind, row.id, { force: true }).catch(() => ({ sent: false as const }));
  if (!sent.sent) return { error: "email_failed" };
  await audit({ actorUserId: session.userId, actorType: "STAFF", action: "reservation.email_resent", entityType: "reservation", entityId: row.id, metadata: { by: session.displayName, number: row.number, kind } });
  revalidatePath(`/ops/reservations/${row.id}`);
  return { ok: true };
}

const notesInput = z.object({ reservationId: z.uuid(), internalNotes: z.string().trim().max(4000) });

export async function saveReservationNotes(_: ReservationActionState, form: FormData): Promise<ReservationActionState> {
  const session = await requirePermission("reservation.edit");
  const parsed = notesInput.safeParse({ reservationId: form.get("reservationId"), internalNotes: form.get("internalNotes") ?? "" });
  if (!parsed.success) return { error: "invalid" };
  await requireScope(session, { reservation: parsed.data.reservationId });
  const { error } = await createAdminClient()
    .from("reservations")
    .update({ internal_notes: parsed.data.internalNotes || null })
    .eq("id", parsed.data.reservationId);
  if (error) return { error: "failed" };
  await audit({
    actorUserId: session.userId,
    actorType: "STAFF",
    action: "reservation.notes_updated",
    entityType: "reservation",
    entityId: parsed.data.reservationId,
    metadata: { by: session.displayName },
  });
  revalidatePath(`/ops/reservations/${parsed.data.reservationId}`);
  return { ok: true };
}

export async function listAssignableVehicles(reservationId: string) {
  const session = await requirePermission("reservation.view");
  if (!can(session, "reservation.assign_vehicle")) return [];
  if (!(await scopeAllows(session, { reservation: reservationId }))) return [];
  const supabase = createAdminClient();
  const [{ data: reservation }, { data: classes }] = await Promise.all([
    supabase.from("reservations").select("status, class_id, pickup_at, return_at, pickup_location_id, protection").eq("id", reservationId).maybeSingle(),
    supabase.from("vehicle_classes").select("id").eq("active", true),
  ]);
  if (!reservation || !["REQUESTED", "PENDING_PAYMENT", "CONFIRMED"].includes(reservation.status)) return [];
  const results = await Promise.all(
    (classes ?? []).map((item) =>
      supabase.rpc("available_vehicles", {
        p_class_id: item.id,
        p_pickup_at: reservation.pickup_at,
        p_return_at: reservation.return_at,
        p_ignore_reservation: reservationId,
        p_location_id: reservation.pickup_location_id,
        p_protection: reservation.protection,
        p_any_length: true,
      }),
    ),
  );
  return results.flatMap((result) => (result.data as Array<{ id: string; fleet_number: string; class_id: string }> | null) ?? []).map((row) => ({
    id: row.id,
    fleetNumber: row.fleet_number,
    sameClass: row.class_id === reservation.class_id,
  }));
}
