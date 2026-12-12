function offsetMinutes(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - instant.getTime()) / 60000);
}

export function zonedToUtc(date: string, time: string, timeZone: string) {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const first = wall - offsetMinutes(new Date(wall), timeZone) * 60000;
  const second = wall - offsetMinutes(new Date(first), timeZone) * 60000;
  return new Date(second);
}

export function zonedParts(instant: string | Date, timeZone: string) {
  const value = typeof instant === "string" ? new Date(instant) : instant;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(value);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

export function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

export function isClockTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function bookingSlots(window: { start: string; end: string; stepMinutes: number }) {
  const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  const slots: string[] = [];
  for (let minutes = toMinutes(window.start); minutes <= toMinutes(window.end); minutes += window.stepMinutes) {
    slots.push(`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
  }
  return slots;
}

export const daySlots = (stepMinutes: number) => bookingSlots({ start: "00:00", end: "23:59", stepMinutes: Math.max(5, stepMinutes) });

export const withCurrent = (slots: string[], ...current: string[]) => [...new Set([...slots, ...current.filter((value) => /^\d{2}:\d{2}$/.test(value))])].sort();

export const leadHours = (configHours: number, storeHours: number | null | undefined) => (typeof storeHours === "number" && storeHours >= 0 ? storeHours : configHours);

export function earliestPickup(window: { start: string; end: string; stepMinutes: number }, minLeadHours: number, timeZone: string, now = Date.now()) {
  const threshold = now + minLeadHours * 3600000;
  const slots = bookingSlots(window);
  let { date } = zonedParts(new Date(threshold), timeZone);
  for (let day = 0; day < 3; day += 1) {
    for (const slot of slots) {
      const at = zonedToUtc(date, slot, timeZone);
      if (at.getTime() >= threshold) return at;
    }
    const [y, m, d] = date.split("-").map(Number);
    date = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  }
  return new Date(threshold);
}

export function currentTime() {
  return Date.now();
}
