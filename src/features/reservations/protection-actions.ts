"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { BookingError, loadActiveConfig } from "@/features/booking/service";
import { requirePermission } from "@/lib/auth/staff";
import { requireScope, scopeAllows } from "@/lib/auth/scope";
import type { ReservationActionState } from "./actions";
import { applyChange, currentChangeInput, editableStatuses, loadEditableReservation, previewChange } from "./apply-change";

export type ProtectionQuote = { id: string; deltaCents: number };

const uuid = z.uuid();

export async function protectionQuotes(reservationId: string): Promise<ProtectionQuote[]> {
  const session = await requirePermission("reservation.edit");
  if (!uuid.safeParse(reservationId).success || !(await scopeAllows(session, { reservation: reservationId }))) return [];
  const reservation = await loadEditableReservation(reservationId);
  if (!reservation || !editableStatuses.includes(reservation.status)) return [];
  const plans = (await loadActiveConfig()).data.protectionPlans.map((plan) => plan.id);
  const higher = plans.slice(plans.indexOf(reservation.protection) + 1);
  if (!higher.length) return [];
  const base = await previewChange(reservation, currentChangeInput(reservation)).catch(() => null);
  if (!base) return [];
  const quotes = await Promise.all(
    higher.map(async (id) => {
      const preview = await previewChange(reservation, currentChangeInput(reservation, { protection: id })).catch(() => null);
      return preview && preview.available > 0 ? { id, deltaCents: preview.quote.totalCents - base.quote.totalCents } : null;
    }),
  );
  return quotes.filter((quote): quote is ProtectionQuote => Boolean(quote));
}

export async function changeProtection(_: ReservationActionState, form: FormData): Promise<ReservationActionState> {
  const session = await requirePermission("reservation.edit");
  const reservationId = String(form.get("reservationId") ?? "");
  const protection = String(form.get("protection") ?? "");
  if (!uuid.safeParse(reservationId).success || !protection) return { error: "invalid" };
  await requireScope(session, { reservation: reservationId });
  const reservation = await loadEditableReservation(reservationId);
  if (!reservation) return { error: "not_found" };
  if (!editableStatuses.includes(reservation.status)) return { error: "reservation_closed" };
  const plans = (await loadActiveConfig()).data.protectionPlans.map((plan) => plan.id);
  if (!plans.includes(protection)) return { error: "invalid" };
  if (protection === reservation.protection) return { ok: true };
  try {
    await applyChange(reservation, currentChangeInput(reservation, { protection }), { userId: session.userId, displayName: session.displayName }, { source: "protection_change" });
  } catch (cause) {
    if (cause instanceof BookingError) return { error: cause.code };
    throw cause;
  }
  revalidatePath("/ops", "layout");
  return { ok: true };
}
