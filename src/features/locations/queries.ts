import "server-only";
import { isTestFleet, sharedStores } from "@/features/fleet/types";
import { createAdminClient } from "@/lib/supabase/admin";

export type LocationRow = {
  id: string;
  code: string;
  name: string;
  name_zh: string | null;
  address: string | null;
  timezone: string;
  tax_rate_bps: number;
  active: boolean;
  web_booking: boolean;
  min_lead_hours: number | null;
  transfer_hours: number;
  shared_min_days: number;
  pickup_instructions: string | null;
  pickup_instructions_zh: string | null;
  support_phone: string | null;
  support_email: string | null;
  support_wechat: string | null;
  support_hours: string | null;
  support_hours_zh: string | null;
  created_at: string;
  vehicles: number;
  shared: number;
  reservations: number;
  removable: boolean;
};

const columns = "id, code, name, name_zh, address, timezone, tax_rate_bps, active, web_booking, min_lead_hours, transfer_hours, shared_min_days, pickup_instructions, pickup_instructions_zh, support_phone, support_email, support_wechat, support_hours, support_hours_zh, created_at";

export type LocationChoice = { id: string; name: string; name_zh: string | null; timezone: string };

export async function listLocationChoices(locationIds: string[] | null, activeOnly = true): Promise<LocationChoice[]> {
  let query = createAdminClient().from("locations").select("id, name, name_zh, timezone").order("created_at");
  if (activeOnly) query = query.eq("active", true);
  if (locationIds) query = query.in("id", locationIds);
  const { data } = await query;
  return (data ?? []) as LocationChoice[];
}

export async function listLocations(locationIds: string[] | null = null): Promise<LocationRow[]> {
  const admin = createAdminClient();
  let rowQuery = admin.from("locations").select(columns).order("created_at");
  if (locationIds) rowQuery = rowQuery.in("id", locationIds);
  const [{ data: rows }, { data: vehicles }, { data: reservations }] = await Promise.all([
    rowQuery,
    admin.from("vehicles").select("location_id, pickup_location_ids, condition, fleet_number, vehicle_class:vehicle_classes(slug)"),
    admin.from("reservations").select("pickup_location_id, vehicle_class:vehicle_classes(slug)"),
  ]);
  const used = new Set<string>();
  const vehicleCounts = new Map<string, number>();
  const sharedCounts = new Map<string, number>();
  for (const row of (vehicles ?? []) as unknown as Array<{ location_id: string; pickup_location_ids: string[] | null; condition: string; fleet_number: string | null; vehicle_class: { slug: string | null } | null }>) {
    used.add(row.location_id);
    if (row.condition === "OUT_OF_SERVICE" || isTestFleet(row.fleet_number, row.vehicle_class?.slug)) continue;
    vehicleCounts.set(row.location_id, (vehicleCounts.get(row.location_id) ?? 0) + 1);
    for (const id of sharedStores(row)) sharedCounts.set(id, (sharedCounts.get(id) ?? 0) + 1);
  }
  const reservationCounts = new Map<string, number>();
  for (const row of (reservations ?? []) as unknown as Array<{ pickup_location_id: string; vehicle_class: { slug: string | null } | null }>) {
    used.add(row.pickup_location_id);
    if (!isTestFleet(null, row.vehicle_class?.slug)) reservationCounts.set(row.pickup_location_id, (reservationCounts.get(row.pickup_location_id) ?? 0) + 1);
  }
  return ((rows ?? []) as Array<Omit<LocationRow, "vehicles" | "shared" | "reservations" | "removable">>).map((row) => ({
    ...row,
    vehicles: vehicleCounts.get(row.id) ?? 0,
    shared: sharedCounts.get(row.id) ?? 0,
    reservations: reservationCounts.get(row.id) ?? 0,
    removable: !used.has(row.id),
  }));
}

export async function getLocation(id: string): Promise<LocationRow | null> {
  const { data } = await createAdminClient().from("locations").select(columns).eq("id", id).maybeSingle();
  return data ? ({ ...(data as Omit<LocationRow, "vehicles" | "shared" | "reservations" | "removable">), vehicles: 0, shared: 0, reservations: 0, removable: false } as LocationRow) : null;
}
