export const vehicleConditions = ["IN_SERVICE", "MAINTENANCE", "OUT_OF_SERVICE", "ACCIDENT_HOLD"] as const;
export type VehicleCondition = (typeof vehicleConditions)[number];

export const isTestFleet = (fleetNumber: string | null | undefined, classSlug: string | null | undefined) => (classSlug ?? "").trim().toLowerCase().startsWith("zz-") || /^(zz-|practice)/i.test((fleetNumber ?? "").trim());

export const offeredAt = (vehicle: { location_id: string | null; pickup_location_ids?: string[] | null }, locationId: string) => vehicle.location_id === locationId || (vehicle.pickup_location_ids ?? []).includes(locationId);

export const sharedStores = (vehicle: { location_id: string | null; pickup_location_ids?: string[] | null }) => [...new Set(vehicle.pickup_location_ids ?? [])].filter((id) => id !== vehicle.location_id);

export const insuranceCovers = ["COMPANY", "PERSONAL"] as const;
export type InsuranceCover = (typeof insuranceCovers)[number];

export const waiverPlans = ["standard", "premier"];

export const coverAllows = (cover: string | null | undefined, protection: string | null | undefined) => cover !== "PERSONAL" || !waiverPlans.includes(protection ?? "none");

export const cleanStates = ["READY", "NEEDS_CLEANING", "NEEDS_CHARGING", "NEEDS_BOTH"] as const;
export type CleanState = (typeof cleanStates)[number];

export const blockTypes = ["MAINTENANCE", "OWNER_USE", "HOLD", "OTHER"] as const;
export type BlockType = (typeof blockTypes)[number];

export type VehicleRow = {
  id: string;
  class_id: string;
  location_id: string;
  pickup_location_ids: string[];
  fleet_number: string;
  vin: string | null;
  license_plate: string | null;
  year: number | null;
  exterior_color: string | null;
  condition: VehicleCondition;
  insurance_cover: InsuranceCover;
  clean_state: CleanState;
  battery_level: number | null;
  odometer: number | null;
  is_placeholder: boolean;
  notes: string | null;
  video_url: string | null;
  vehicle_class: { id: string; slug: string; model: string; name: string; name_zh: string | null } | null;
  location: { id: string; name: string; name_zh: string | null } | null;
};

export type VehicleTrip = { id: string; number: string; status: string; pickup_at: string; return_at: string; customer: { full_name: string } | null };

export type BlockRow = { id: string; vehicle_id: string; starts_at: string; ends_at: string; type: BlockType; reason: string | null };

export type ClassOption = { id: string; slug: string; model: string; name: string; name_zh: string | null; model_year: number | null; active: boolean };

export type LocationOption = { id: string; name: string; name_zh: string | null; active: boolean };

export const serviceKinds = ["MAINTENANCE", "TIRES", "REPAIR", "RECALL", "ACCIDENT", "OTHER"] as const;
export type ServiceKind = (typeof serviceKinds)[number];

export type ServiceLogRow = { id: string; vehicle_id: string; kind: ServiceKind; performed_on: string; odometer: number | null; cost_cents: number; vendor: string | null; notes: string | null; created_at: string; author: { display_name: string } | null };
