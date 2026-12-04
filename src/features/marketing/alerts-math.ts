import { daysApart, zoneDay } from "./dates";

export type BriefRun = { startedAt: string; finishedAt: string | null; ok: boolean | null };

export type OverviewAlert = "syncStale" | "briefFailed" | "briefOld";

export const staleSyncHours = 48;

export const briefExpiredDays = 10;

export function briefExpired(end: string, now: Date) {
  return daysApart(end, zoneDay(now)) > briefExpiredDays;
}

export function overviewAlerts(input: { syncedAt: string | null; lastGoodSync: string | null; briefEnd: string | null; briefRun: BriefRun | null; now: Date }): OverviewAlert[] {
  const alerts: OverviewAlert[] = [];
  const good = input.lastGoodSync ? Date.parse(input.lastGoodSync) : Number.NaN;
  if (input.syncedAt && !(input.now.getTime() - good <= staleSyncHours * 3600000)) alerts.push("syncStale");
  const failed = Boolean(input.briefRun?.finishedAt) && input.briefRun?.ok === false;
  const age = input.briefEnd ? daysApart(input.briefEnd, zoneDay(input.now)) : null;
  if (failed && (age === null || age >= briefExpiredDays)) alerts.push("briefFailed");
  else if (age !== null && age > briefExpiredDays) alerts.push("briefOld");
  return alerts;
}

export function safeHref(raw: string) {
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}
