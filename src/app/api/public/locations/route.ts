import { guardedJson } from "@/features/booking/public-api";
import { listWebLocations, loadActiveConfig } from "@/features/booking/service";
import { leadHours } from "@/features/booking/time";

export async function GET(request: Request) {
  return guardedJson(request, async () => {
    const [rows, config] = await Promise.all([listWebLocations(), loadActiveConfig()]);
    return {
      locations: rows.map((row, index) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        nameZh: row.name_zh,
        address: row.address,
        timezone: row.timezone,
        taxRateBps: row.tax_rate_bps,
        supportPhone: row.support_phone,
        supportHours: row.support_hours,
        supportHoursZh: row.support_hours_zh,
        pickupInstructions: row.pickup_instructions,
        pickupInstructionsZh: row.pickup_instructions_zh,
        minLeadHours: leadHours(config.data.minLeadHours, row.min_lead_hours),
        sharedMinDays: row.shared_min_days,
        primary: index === 0,
      })),
    };
  });
}
