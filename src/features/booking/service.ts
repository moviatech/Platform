import "server-only";
import { z } from "zod";
import { ageBands, pickupMethods, pricingConfigSchema, ratePlans, type PricingConfig } from "@/features/pricing/config";
import { buildQuote, offeredAddOns, QuoteError, rentalDays, type CouponTerms, type Quote, type RateOverride } from "@/features/pricing/quote";
import { normalizeCode } from "@/features/coupons/rules";
import { CouponError, resolveCoupon } from "@/features/coupons/service";
import { syncCustomerInsurance, syncDriverSlots } from "@/features/drivers/service";
import { licenseKinds, protectionAllowed } from "@/features/drivers/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { bookingSlots, earliestPickup, isClockTime, isIsoDate, leadHours, zonedToUtc } from "./time";

export class BookingError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export const tripSchema = z.object({
  classSlug: z.string().min(1).max(60),
  pickupDate: z.string().refine(isIsoDate),
  pickupTime: z.string().refine(isClockTime),
  returnDate: z.string().refine(isIsoDate),
  returnTime: z.string().refine(isClockTime),
  protection: z.string().max(20).default("none"),
  addOns: z.array(z.string().max(30)).max(10).default([]),
  ratePlan: z.enum(ratePlans),
  ageBand: z.enum(ageBands).default("25_PLUS"),
  pickupMethod: z.enum(pickupMethods).default("STORE"),
  locationId: z.string().trim().max(200).optional(),
  extraDrivers: z.coerce.number().int().min(0).max(3).default(0),
  spouseDriver: z.preprocess((value) => value === true || value === "true" || value === "on" || value === "1", z.boolean()).default(false),
  licenseKind: z.enum(licenseKinds).optional(),
  couponCode: z.string().trim().max(40).optional(),
});

export type TripInput = z.infer<typeof tripSchema>;

type DriverChoice = Pick<TripInput, "addOns" | "extraDrivers"> & { spouseDriver?: boolean };

export const driverCount = (trip: DriverChoice) => (trip.addOns.includes("driver") || trip.extraDrivers > 0 || trip.spouseDriver ? Math.max(1, trip.extraDrivers) : 0);

export const spouseIncluded = (trip: DriverChoice) => Boolean(trip.spouseDriver) && driverCount(trip) > 0;

export function normalizeTrip<T extends DriverChoice>(trip: T): T {
  const count = driverCount(trip);
  const addOns = count > 0 ? (trip.addOns.includes("driver") ? trip.addOns : [...trip.addOns, "driver"]) : trip.addOns.filter((item) => item !== "driver");
  return { ...trip, extraDrivers: count, addOns };
}

export type VehicleClass = {
  id: string;
  slug: string;
  name: string;
  name_zh: string | null;
  model: string;
  model_year: number | null;
  active: boolean;
  base_daily_rate_cents: number;
  security_hold_cents: number;
  buffer_hours: number;
  seats: number | null;
  range_miles: number | null;
  sort_order: number;
};

export type Location = { id: string; code: string; name: string; name_zh: string | null; timezone: string; tax_rate_bps: number; min_lead_hours: number | null; shared_min_days: number };

export async function loadActiveConfig(): Promise<{ id: string; version: number; data: PricingConfig }> {
  const { data, error } = await createAdminClient()
    .from("pricing_configs")
    .select("id, version, data")
    .lte("effective_from", new Date().toISOString())
    .order("effective_from", { ascending: false })
    .order("version", { ascending: false })
    .limit(1)
    .single();
  if (error || !data) throw new BookingError("pricing_config_missing");
  return { id: data.id, version: data.version, data: pricingConfigSchema.parse(data.data) };
}

export async function loadPrimaryLocation(): Promise<Location> {
  const { data, error } = await createAdminClient()
    .from("locations")
    .select("id, code, name, name_zh, timezone, tax_rate_bps, min_lead_hours, shared_min_days")
    .eq("active", true)
    .order("created_at")
    .order("id")
    .limit(1)
    .single();
  if (error || !data) throw new BookingError("location_missing");
  return data as Location;
}

const uuidShape = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type WebLocation = Location & { address: string | null; support_phone: string | null; support_hours: string | null; support_hours_zh: string | null; pickup_instructions: string | null; pickup_instructions_zh: string | null };

export async function listWebLocations(): Promise<WebLocation[]> {
  const { data, error } = await createAdminClient()
    .from("locations")
    .select("id, code, name, name_zh, timezone, tax_rate_bps, min_lead_hours, shared_min_days, address, support_phone, support_hours, support_hours_zh, pickup_instructions, pickup_instructions_zh")
    .eq("active", true)
    .eq("web_booking", true)
    .order("created_at")
    .order("id");
  if (error) throw new Error(error.message);
  return (data ?? []) as WebLocation[];
}

export async function loadWebLocation(id?: string | null): Promise<Location> {
  if (id && !uuidShape.test(id)) throw new BookingError("location_missing");
  let query = createAdminClient().from("locations").select("id, code, name, name_zh, timezone, tax_rate_bps, min_lead_hours, shared_min_days").eq("active", true).eq("web_booking", true);
  if (id) query = query.eq("id", id);
  const { data, error } = await query.order("created_at").order("id").limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new BookingError("location_missing");
  return data as Location;
}

export async function loadLocation(id: string): Promise<Location> {
  if (!uuidShape.test(id)) throw new BookingError("location_missing");
      const { data, error } = await createAdminClient().from("locations").select("id, code, name, name_zh, timezone, tax_rate_bps, min_lead_hours, shared_min_days").eq("id", id).eq("active", true).maybeSingle();
      if (error || !data) throw new BookingError("location_missing");
      return data as Location;
    }

    export async function loadVehicleLocation(vehicleId: string): Promise<Location> {
      const { data } = await createAdminClient().from("vehicles").select("location:locations(id, code, name, name_zh, timezone, tax_rate_bps, min_lead_hours, shared_min_days)").eq("id", vehicleId).maybeSingle();
      const location = (data as { location: Location | null } | null)?.location;
      if (!location) throw new BookingError("location_missing");
      return location;
    }

    export async function listClasses(activeOnly = true): Promise<VehicleClass[]> {
  let query = createAdminClient().from("vehicle_classes").select("*").order("sort_order");
  if (activeOnly) query = query.eq("active", true);
  const { data, error } = await query;
  if (error) throw new BookingError("classes_unavailable");
  return (data ?? []) as VehicleClass[];
}

export type PricedTrip = {
  vehicleClass: VehicleClass;
  location: Location;
  configId: string;
  config: PricingConfig;
  pickupAt: Date;
  returnAt: Date;
  quote: Quote;
  coupon: CouponTerms | null;
  couponError?: string;
};

export type CouponOptions = { soft?: boolean; attachedId?: string | null; reservationId?: string | null };

export async function priceTrip(input: TripInput, options: { enforceLeadTime: boolean; coupon?: CouponOptions; web?: boolean }): Promise<PricedTrip> {
  const supabase = createAdminClient();
  const [{ id: configId, data: config }, location] = await Promise.all([loadActiveConfig(), options.web ? loadWebLocation(input.locationId) : input.locationId ? loadLocation(input.locationId) : loadPrimaryLocation()]);

  const { data: vehicleClass } = await supabase.from("vehicle_classes").select("*").eq("slug", input.classSlug).eq("active", true).maybeSingle();
  if (!vehicleClass) throw new BookingError("class_not_found");

  const days = rentalDays(input.pickupDate, input.pickupTime, input.returnDate, input.returnTime);
  if (days < 1) throw new BookingError("invalid_period");
  if (days > config.maxRentalDays) throw new BookingError("too_long");
  if (options.web && options.enforceLeadTime && days < config.minRentalDays) throw new BookingError("min_days");

  const pickupAt = zonedToUtc(input.pickupDate, input.pickupTime, location.timezone);
  const returnAt = zonedToUtc(input.returnDate, input.returnTime, location.timezone);

  if (options.enforceLeadTime) {
    const slots = bookingSlots(config.bookingWindow);
    if (!slots.includes(input.pickupTime) || !slots.includes(input.returnTime)) throw new BookingError("outside_hours");
    if (pickupAt.getTime() < Date.now() + leadHours(config.minLeadHours, location.min_lead_hours) * 3600000) throw new BookingError("too_soon");
  }

  const { data: overrideRows } = await supabase
    .from("rate_overrides")
    .select("date_from, date_to, daily_rate_cents")
    .eq("class_id", vehicleClass.id)
    .lte("date_from", input.returnDate)
    .gte("date_to", input.pickupDate)
    .order("created_at", { ascending: false });
  const overrides: RateOverride[] = (overrideRows ?? []).map((row) => ({ dateFrom: row.date_from, dateTo: row.date_to, dailyRateCents: row.daily_rate_cents }));

  const soft = options.coupon?.soft ?? false;
  let coupon: CouponTerms | null = null;
  let couponError: string | undefined;
  if (normalizeCode(input.couponCode)) {
    try {
      coupon = await resolveCoupon(input.couponCode ?? "", { days, classId: vehicleClass.id, locationId: location.id, attachedId: options.coupon?.attachedId, ignoreReservationId: options.coupon?.reservationId });
    } catch (cause) {
      if (!(cause instanceof CouponError)) throw cause;
      if (!soft) throw new BookingError(cause.code);
      couponError = cause.code;
    }
  }

  const build = (applied: CouponTerms | null) =>
    buildQuote({
      config,
      baseDailyRateCents: vehicleClass.base_daily_rate_cents,
      securityHoldCents: vehicleClass.security_hold_cents,
      taxRateBps: location.tax_rate_bps,
      pickupDate: input.pickupDate,
      days,
      protection: input.protection,
      addOns: normalizeTrip(input).addOns,
      extraDrivers: driverCount(input),
      spouseDriver: spouseIncluded(input),
      ratePlan: input.ratePlan,
      ageBand: input.ageBand,
      pickupMethod: input.pickupMethod,
      overrides,
      coupon: applied,
      model: vehicleClass.model,
    });

  try {
    let quote: Quote;
    try {
      quote = build(coupon);
    } catch (cause) {
      if (!(cause instanceof QuoteError) || !coupon || !soft || !cause.message.startsWith("coupon_")) throw cause;
      couponError = cause.message;
      coupon = null;
      quote = build(null);
    }
    if (coupon && !quote.coupon) coupon = null;
    return { vehicleClass: vehicleClass as VehicleClass, location, configId, config, pickupAt, returnAt, quote, coupon, couponError };
  } catch (cause) {
    if (cause instanceof QuoteError) throw new BookingError(cause.message);
    throw cause;
  }
}

export async function countAvailable(classId: string, pickupAt: Date, returnAt: Date, locationId: string, options: { anyLength?: boolean } = {}) {
  const { data, error } = await createAdminClient().rpc("available_vehicles", {
    p_class_id: classId,
    p_pickup_at: pickupAt.toISOString(),
    p_return_at: returnAt.toISOString(),
    p_location_id: locationId,
    p_any_length: options.anyLength ?? false,
  });
  if (error) throw new BookingError("availability_unavailable");
  return ((data as Array<{ id: string; fleet_number: string; insurance_cover?: string | null }> | null) ?? []).map((row) => ({ id: row.id, fleetNumber: row.fleet_number, cover: row.insurance_cover ?? "COMPANY" }));
}

export async function sharedMinDays(location: Location, classId: string, pickupAt: Date, returnAt: Date, found: number) {
  if (found > 0 || location.shared_min_days <= 0) return null;
  if (Math.ceil((returnAt.getTime() - pickupAt.getTime()) / 86400000) >= location.shared_min_days) return null;
  const cars = await countAvailable(classId, pickupAt, returnAt, location.id, { anyLength: true });
  return cars.length > 0 ? location.shared_min_days : null;
}

export async function sharedOnlyClassIds(locationId: string) {
  const { data } = await createAdminClient().from("vehicles").select("class_id, location_id").eq("condition", "IN_SERVICE").or(`location_id.eq.${locationId},pickup_location_ids.cs.{${locationId}}`);
  const rows = (data ?? []) as Array<{ class_id: string; location_id: string }>;
  const home = new Set(rows.filter((row) => row.location_id === locationId).map((row) => row.class_id));
  return new Set(rows.filter((row) => !home.has(row.class_id)).map((row) => row.class_id));
}

export type ClassAvailability = { available: number; nextAvailableDate: string | null; nextAvailableTime: string | null };

export async function classAvailability(location: Location, config: PricingConfig): Promise<Map<string, ClassAvailability>> {
  const from = earliestPickup(config.bookingWindow, leadHours(config.minLeadHours, location.min_lead_hours), location.timezone);
  const { data, error } = await createAdminClient().rpc("class_availability", {
    p_location_id: location.id,
    p_from: from.toISOString(),
    p_window_start: config.bookingWindow.start,
    p_window_end: config.bookingWindow.end,
    p_step_minutes: config.bookingWindow.stepMinutes,
    p_days: 90,
  });
  if (error) throw new BookingError("availability_unavailable");
  const rows = (data as Array<{ class_id: string; available: number; next_available_date: string | null; next_available_time?: string | null }> | null) ?? [];
  return new Map(rows.map((row) => [row.class_id, { available: row.available, nextAvailableDate: row.next_available_date, nextAvailableTime: row.next_available_time ?? null }]));
}

export type CustomerInput = { fullName: string; email?: string | null; phone?: string | null; wechat?: string | null; language?: string | null };

export type CreateReservationInput = {
  priced: PricedTrip;
  trip: TripInput;
  customer: CustomerInput;
  customerId?: string | null;
  vehicleId?: string | null;
  anyLength?: boolean;
  status: "REQUESTED" | "PENDING_PAYMENT" | "CONFIRMED";
  source: "WEB" | "STAFF" | "PHONE" | "WECHAT";
  expiresAt?: Date | null;
  deliveryAddress?: string | null;
  customerNotes?: string | null;
  internalNotes?: string | null;
  leadId?: string | null;
  createdBy?: string | null;
};

export type CreatedReservation = { id: string; number: string; vehicle_id: string; customer_id: string };

const knownErrors = ["no_vehicle_available", "vehicle_cover_conflict", "class_not_found", "invalid_period", "customer_blocked", "coupon_invalid", "coupon_expired", "coupon_exhausted", "coupon_customer_limit", "coupon_first_order"];

async function knownLicenseKind(declared: string | undefined, customerId: string | null, email: string | null) {
  if (declared && declared !== "US") return declared;
  if (!customerId && !email) return declared ?? null;
  const query = createAdminClient().from("customers").select("license_kind");
  const { data } = customerId ? await query.eq("id", customerId).maybeSingle() : await query.ilike("email", (email as string).trim().replace(/[\\%_]/g, (char) => `\\${char}`)).limit(1).maybeSingle();
  return (data?.license_kind as string | undefined) ?? declared ?? null;
}

export async function createReservation(input: CreateReservationInput): Promise<CreatedReservation> {
  const { priced } = input;
  const trip = normalizeTrip(input.trip);
  if (trip.licenseKind && trip.licenseKind !== "US" && trip.pickupMethod === "SELF_SERVICE") throw new BookingError("license_self_service");
  if (!protectionAllowed(trip.protection, await knownLicenseKind(trip.licenseKind, input.customerId ?? null, input.customer.email ?? null))) throw new BookingError("protection_required");
  const { data, error } = await createAdminClient().rpc("create_reservation", {
    payload: {
      class_id: priced.vehicleClass.id,
      location_id: priced.location.id,
      vehicle_id: input.vehicleId ?? null,
      any_length: input.anyLength ?? false,
      customer_id: input.customerId ?? null,
      customer: {
        full_name: input.customer.fullName,
        email: input.customer.email ?? null,
        phone: input.customer.phone ?? null,
        wechat: input.customer.wechat ?? null,
        preferred_language: input.customer.language ?? "en",
      },
      pickup_at: priced.pickupAt.toISOString(),
      return_at: priced.returnAt.toISOString(),
      status: input.status,
      rate_plan: trip.ratePlan,
      pickup_method: trip.pickupMethod,
      delivery_address: input.deliveryAddress ?? null,
      protection: trip.protection,
      add_ons: offeredAddOns(priced.config, trip.addOns),
      driver_age_band: trip.ageBand,
      pricing_config_id: priced.configId,
      quote: priced.quote,
      policy: { cancelPolicy: priced.config.cancelPolicy, mileage: priced.config.mileage, returnGraceMinutes: priced.config.returnGraceMinutes },
      booking_source: input.source,
      lead_id: input.leadId ?? null,
      expires_at: input.expiresAt?.toISOString() ?? null,
      customer_notes: input.customerNotes ?? null,
      internal_notes: input.internalNotes ?? null,
      created_by: input.createdBy ?? null,
      coupon_id: priced.coupon?.id ?? null,
    },
  });
  if (error) {
    const code = knownErrors.find((item) => error.message.includes(item));
    throw new BookingError(code ?? "reservation_failed");
  }
  const created = data as CreatedReservation;
  const drivers = driverCount(trip);
  if (drivers > 0) await syncDriverSlots(created.id, drivers, spouseIncluded(trip));
  if (trip.licenseKind) await createAdminClient().from("reservations").update({ license_kind_declared: trip.licenseKind }).eq("id", created.id);
  if (trip.licenseKind && trip.licenseKind !== "US") await createAdminClient().from("customers").update({ license_kind: trip.licenseKind }).eq("id", created.customer_id).eq("license_kind_confirmed", false);
  await syncCustomerInsurance(created.customer_id);
  const { data: holder } = await createAdminClient().from("customers").select("identity_status, license_expires_on, license_kind, license_kind_confirmed").eq("id", created.customer_id).maybeSingle();
  if (holder?.identity_status === "VERIFIED" && holder.license_kind === "US" && holder.license_kind_confirmed && (!holder.license_expires_on || holder.license_expires_on >= priced.returnAt.toISOString().slice(0, 10))) {
    await createAdminClient().from("reservations").update({ verification_state: "VERIFIED" }).eq("id", created.id);
  }
  return created;
}
