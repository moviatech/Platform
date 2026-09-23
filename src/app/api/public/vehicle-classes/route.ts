import { availabilityStatus, guardedJson } from "@/features/booking/public-api";
import { classAvailability, listClasses, loadActiveConfig, loadWebLocation, sharedOnlyClassIds } from "@/features/booking/service";
import { isAcceptingBookings } from "@/features/booking/status";
import { leadHours } from "@/features/booking/time";
import { insuranceRequired } from "@/features/drivers/types";

export async function GET(request: Request) {
  return guardedJson(request, async () => {
    const [classes, config, location, acceptingBookings] = await Promise.all([listClasses(), loadActiveConfig(), loadWebLocation(new URL(request.url).searchParams.get("locationId")), isAcceptingBookings()]);
    const availability = await classAvailability(location, config.data).catch((cause) => {
      console.error("[public-api]", cause instanceof Error ? cause.message : cause);
      return null;
    });
    const shared = await sharedOnlyClassIds(location.id).catch(() => null);
    const inventory = (classId: string) => {
      if (!availability) return {};
      const row = availability.get(classId);
      const status = availabilityStatus(row?.available ?? 0);
      const next = status === "unavailable" ? row : undefined;
      return { status, nextAvailableDate: next?.nextAvailableDate ?? null, nextAvailableTime: next?.nextAvailableTime ?? null };
    };
    return {
      acceptingBookings,
      currency: "usd",
      pricingVersion: config.version,
      taxRateBps: location.tax_rate_bps,
      location: { id: location.id, code: location.code },
      classes: classes.map((item) => ({
        slug: item.slug,
        name: item.name,
        nameZh: item.name_zh,
        model: item.model,
        modelYear: item.model_year,
        dailyRateCents: item.base_daily_rate_cents,
        securityHoldCents: item.security_hold_cents,
        seats: item.seats,
        rangeMiles: item.range_miles,
        ...inventory(item.id),
        sharedOnly: shared ? shared.has(item.id) : false,
      })),
      rules: {
        rateTiers: config.data.rateTiers,
        protectionPlans: config.data.protectionPlans.map((plan) => ({ ...plan, proofRequired: insuranceRequired(plan.id) })),
        protectionSurchargeCents: config.data.protectionSurchargeCents,
        addOns: config.data.addOns,
        payNowDiscountBps: config.data.payNowDiscountBps,
        youngDriver: config.data.youngDriver,
        deliveryFeeCents: config.data.deliveryFeeCents,
        maxRentalDays: config.data.maxRentalDays,
        minRentalDays: config.data.minRentalDays,
        minLeadHours: leadHours(config.data.minLeadHours, location.min_lead_hours),
        sharedMinDays: location.shared_min_days,
        bookingWindow: config.data.bookingWindow,
      },
    };
  });
}
