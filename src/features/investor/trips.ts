import "server-only";
import { zonedParts } from "@/features/booking/time";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyInvestorEvent } from "./notify";
import { findAllocationForVehicle } from "./share";

type TripRow = {
  id: string;
  number: string;
  status: string;
  assigned_vehicle_id: string | null;
  return_at: string;
  actual_pickup_at: string | null;
  actual_return_at: string | null;
  location: { timezone: string | null } | null;
  vehicle: { fleet_number: string | null; vehicle_class: { name: string | null } | null } | null;
};

export type TripKind = "trip_started" | "trip_ended";

const allocationZone = "America/Los_Angeles";

const stamp = (instant: string, zone: string) => {
  const parts = zonedParts(instant, zone);
  return `${parts.date} ${parts.time}`;
};

export async function notifyOwnerTrip(reservationId: string, kind: TripKind) {
  const { data } = await createAdminClient()
    .from("reservations")
    .select("id, number, status, assigned_vehicle_id, return_at, actual_pickup_at, actual_return_at, location:locations!reservations_pickup_location_id_fkey(timezone), vehicle:vehicles!reservations_assigned_vehicle_id_fkey(fleet_number, vehicle_class:vehicle_classes(name))")
    .eq("id", reservationId)
    .maybeSingle();
  const row = data as unknown as TripRow | null;
  if (!row?.assigned_vehicle_id || !row.actual_pickup_at) return false;
  if (kind === "trip_started" && row.status !== "ACTIVE") return false;
  if (kind === "trip_ended" && (row.status !== "COMPLETED" || !row.actual_return_at)) return false;
  const at = kind === "trip_started" ? row.actual_pickup_at : (row.actual_return_at as string);
  const allocation = await findAllocationForVehicle(row.assigned_vehicle_id, zonedParts(at, allocationZone).date);
  if (!allocation) return false;
  const zone = row.location?.timezone || allocationZone;
  const vehicle = [row.vehicle?.fleet_number, row.vehicle?.vehicle_class?.name].filter(Boolean).join(" · ");
  const end = kind === "trip_started" ? row.return_at : (row.actual_return_at as string);
  await notifyInvestorEvent(allocation.investor_id, kind, { vehicle, number: row.number, start: stamp(row.actual_pickup_at, zone), end: stamp(end, zone) }, `/assets/${allocation.id}`, { dedupeKey: `${kind}:${row.id}` });
  return true;
}
