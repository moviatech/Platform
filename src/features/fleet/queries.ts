import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import type { BlockRow, ClassOption, LocationOption, ServiceLogRow, VehicleRow, VehicleTrip } from "./types";

const vehicleColumns =
  "id, class_id, location_id, pickup_location_ids, fleet_number, vin, license_plate, year, exterior_color, condition, insurance_cover, clean_state, battery_level, odometer, is_placeholder, notes, video_url, vehicle_class:vehicle_classes(id, slug, model, name, name_zh), location:locations(id, name, name_zh)";

export async function listVehicles(): Promise<VehicleRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("vehicles").select(vehicleColumns).order("fleet_number");
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as VehicleRow[];
}

export async function getVehicle(id: string): Promise<VehicleRow | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("vehicles").select(vehicleColumns).eq("id", id).maybeSingle();
  return (data as unknown as VehicleRow | null) ?? null;
}

export async function firstReading(vehicleId: string): Promise<{ reading: number; readAt: string } | null> {
  const { data } = await createAdminClient().from("vehicle_odometer_readings").select("reading, read_at").eq("vehicle_id", vehicleId).order("read_at", { ascending: true }).order("created_at", { ascending: true }).limit(1).maybeSingle();
  return data ? { reading: Number(data.reading), readAt: String(data.read_at) } : null;
}

export async function listVehicleTrips(vehicleIds: string[] | null): Promise<Record<string, VehicleTrip[]>> {
  if (vehicleIds && vehicleIds.length === 0) return {};
  const supabase = await createClient();
  const base = supabase.from("reservations").select("id, number, status, pickup_at, return_at, assigned_vehicle_id, customer:customers(full_name)");
  const { data } = await (vehicleIds ? base.in("assigned_vehicle_id", vehicleIds) : base.not("assigned_vehicle_id", "is", null))
    .in("status", ["REQUESTED", "PENDING_PAYMENT", "CONFIRMED", "ACTIVE"])
    .gte("return_at", new Date(Date.now() - 86400000).toISOString())
    .order("pickup_at");
  const grouped: Record<string, VehicleTrip[]> = {};
  for (const row of (data ?? []) as unknown as Array<VehicleTrip & { assigned_vehicle_id: string }>) {
    (grouped[row.assigned_vehicle_id] ??= []).push(row);
  }
  return grouped;
}

export async function listBlocks(vehicleId: string): Promise<BlockRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("vehicle_blocks")
    .select("id, vehicle_id, starts_at, ends_at, type, reason")
    .eq("vehicle_id", vehicleId)
    .gte("ends_at", new Date().toISOString())
    .order("starts_at");
  return (data ?? []) as BlockRow[];
}

export async function listClassOptions(): Promise<ClassOption[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("vehicle_classes").select("id, slug, model, name, name_zh, model_year, active").order("sort_order");
  return (data ?? []) as ClassOption[];
}

export async function listLocationOptions(): Promise<LocationOption[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("locations").select("id, name, name_zh, active").order("created_at");
  return (data ?? []) as LocationOption[];
}

export async function listServiceLogs(vehicleId: string): Promise<ServiceLogRow[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("vehicle_service_logs").select("id, vehicle_id, kind, performed_on, odometer, cost_cents, vendor, notes, created_at, author:staff_members!vehicle_service_logs_created_by_fkey(display_name)").eq("vehicle_id", vehicleId).order("performed_on", { ascending: false }).limit(50);
  return (data ?? []) as unknown as ServiceLogRow[];
}
