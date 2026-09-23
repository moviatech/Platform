import { z } from "zod";
import { availabilityStatus, guardedJson, InvalidBody } from "@/features/booking/public-api";
import { countAvailable, listClasses, loadActiveConfig, loadWebLocation, sharedMinDays } from "@/features/booking/service";
import { rentalDays } from "@/features/pricing/quote";
import { isClockTime, isIsoDate, zonedToUtc } from "@/features/booking/time";

const input = z.object({
  classSlug: z.string().max(60).optional(),
  pickupDate: z.string().refine(isIsoDate),
  pickupTime: z.string().refine(isClockTime).default("10:00"),
  returnDate: z.string().refine(isIsoDate),
  returnTime: z.string().refine(isClockTime).default("10:00"),
  locationId: z.string().trim().max(200).optional(),
});

export async function POST(request: Request) {
  return guardedJson(request, async (body) => {
    const parsed = input.safeParse(body);
    if (!parsed.success) throw new InvalidBody();
    const location = await loadWebLocation(parsed.data.locationId);
    const pickupAt = zonedToUtc(parsed.data.pickupDate, parsed.data.pickupTime, location.timezone);
    const returnAt = zonedToUtc(parsed.data.returnDate, parsed.data.returnTime, location.timezone);
    if (returnAt <= pickupAt) throw new InvalidBody();

    const classes = (await listClasses()).filter((item) => !parsed.data.classSlug || item.slug === parsed.data.classSlug);
    const minimum = (await loadActiveConfig()).data.minRentalDays;
    const short = rentalDays(parsed.data.pickupDate, parsed.data.pickupTime, parsed.data.returnDate, parsed.data.returnTime) < minimum;
    const results = await Promise.all(
      classes.map(async (item) => {
        const cars = await countAvailable(item.id, pickupAt, returnAt, location.id);
        if (short && cars.length > 0) return { slug: item.slug, available: false, status: availabilityStatus(0), waiverAvailable: cars.some((car) => car.cover !== "PERSONAL"), minDays: minimum };
        return { slug: item.slug, available: cars.length > 0, status: availabilityStatus(cars.length), waiverAvailable: cars.some((car) => car.cover !== "PERSONAL"), minDays: await sharedMinDays(location, item.id, pickupAt, returnAt, cars.length) };
      }),
    );
    return { pickupAt: pickupAt.toISOString(), returnAt: returnAt.toISOString(), locationId: location.id, classes: results };
  });
}
