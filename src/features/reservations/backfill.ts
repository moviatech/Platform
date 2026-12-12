import "server-only";
import { z } from "zod";
import { zonedParts, zonedToUtc } from "@/features/booking/time";
import { bumpVehicleOdometer, recordReading } from "@/features/investor/mileage";
import { postRentalShare } from "@/features/investor/share";
import { offlineMethods, type OfflineMethod } from "@/features/payments/method";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

const odometer = z.union([z.literal(""), z.string().regex(/^\d{1,7}$/)]);
const schema = z.object({ paidMethod: z.enum(offlineMethods), paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), startOdometer: odometer, endOdometer: odometer });

export type BackfillDetails = { method: OfflineMethod; paidOn: string; startOdometer: number | null; endOdometer: number | null };

export function readBackfill(values: Record<string, string>, timeZone: string): BackfillDetails | null {
  const parsed = schema.safeParse({ paidMethod: values.paidMethod, paidOn: values.paidOn, startOdometer: (values.startOdometer ?? "").trim(), endOdometer: (values.endOdometer ?? "").trim() });
  if (!parsed.success || parsed.data.paidOn > zonedParts(new Date(), timeZone).date) return null;
  const startOdometer = parsed.data.startOdometer === "" ? null : Number(parsed.data.startOdometer);
  const endOdometer = parsed.data.endOdometer === "" ? null : Number(parsed.data.endOdometer);
  if (startOdometer !== null && endOdometer !== null && endOdometer < startOdometer) return null;
  return { method: parsed.data.paidMethod, paidOn: parsed.data.paidOn, startOdometer, endOdometer };
}

type Input = BackfillDetails & { reservationId: string; number: string; vehicleId: string; pickupAt: Date; returnAt: Date; timeZone: string; actor: { userId: string; displayName: string } };

export async function completeBackfill(input: Input) {
  const supabase = createAdminClient();
  const { error } = await supabase.rpc("complete_past_reservation", { p_reservation_id: input.reservationId, p_start_odometer: input.startOdometer, p_end_odometer: input.endOdometer });
  if (error) {
    await supabase.rpc("set_reservation_status", { p_reservation_id: input.reservationId, p_status: "CANCELLED", p_reason: "backfill_failed" });
    return false;
  }
  const { data: reservation } = await supabase.from("reservations").select("customer_id, total_cents").eq("id", input.reservationId).maybeSingle();
  const totalCents = reservation?.total_cents ?? 0;
  let paymentId: string | null = null;
  if (reservation?.customer_id && totalCents > 0) {
    const { data: payment } = await supabase
      .from("payments")
      .insert({
        reservation_id: input.reservationId,
        customer_id: reservation.customer_id,
        kind: "RENTAL",
        status: "SUCCEEDED",
        amount_cents: totalCents,
        amount_captured_cents: totalCents,
        offline_method: input.method,
        created_by: input.actor.userId,
        created_at: zonedToUtc(input.paidOn, "12:00", input.timeZone).toISOString(),
      })
      .select("id")
      .single();
    paymentId = (payment?.id as string | undefined) ?? null;
    await supabase.rpc("sync_reservation_payment_state", { p_reservation_id: input.reservationId });
  }
  if (input.startOdometer !== null) {
    await recordReading({ vehicleId: input.vehicleId, reading: input.startOdometer, source: "PICKUP", reservationId: input.reservationId, readAt: input.pickupAt.toISOString(), createdBy: input.actor.userId }).catch(() => null);
  }
  if (input.endOdometer !== null) {
    await recordReading({ vehicleId: input.vehicleId, reading: input.endOdometer, source: "RETURN", reservationId: input.reservationId, readAt: input.returnAt.toISOString(), createdBy: input.actor.userId }).catch(() => null);
    await bumpVehicleOdometer(input.vehicleId, input.endOdometer).catch(() => null);
  }
  const share = await postRentalShare(input.reservationId, { createdBy: input.actor.userId, pastOrder: true }).catch(() => null);
  await audit({
    actorUserId: input.actor.userId,
    actorType: "STAFF",
    action: "reservation.backfilled",
    entityType: "reservation",
    entityId: input.reservationId,
    metadata: { by: input.actor.displayName, number: input.number, totalCents, method: input.method, paidOn: input.paidOn, paymentId, startOdometer: input.startOdometer, endOdometer: input.endOdometer, share: share?.posted ?? false },
  });
  return true;
}
