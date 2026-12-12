import "server-only";
import { loadActiveConfig } from "@/features/booking/service";
import { notifyStaff } from "@/features/notifications/center";
import { notifyReservation } from "@/features/notifications/emails";
import { notifyOpsEmail } from "@/features/notifications/ops";
import { opsOrigin } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatFullDateTime } from "@/lib/utils/format";

const dayMs = 24 * 60 * 60 * 1000;

export async function sendReturnReminders() {
  const supabase = createAdminClient();
  const now = Date.now();
  const grace = (await loadActiveConfig().catch(() => null))?.data.returnGraceMinutes ?? 29;
  const result = { pickups: 0, reminders: 0, overdue: 0, waiting: 0 };

  const { data: pickups } = await supabase
    .from("reservations")
    .select("id, pickup_at, created_at, pickup_method")
    .eq("status", "CONFIRMED")
    .is("pickup_reminder_at", null)
    .gt("pickup_at", new Date(now).toISOString())
    .lte("pickup_at", new Date(now + dayMs).toISOString())
    .limit(50);
  for (const row of pickups ?? []) {
    if (row.pickup_method === "SELF_SERVICE" || Date.parse(row.pickup_at) - Date.parse(row.created_at) < dayMs) {
      await supabase.from("reservations").update({ pickup_reminder_at: new Date().toISOString() }).eq("id", row.id);
      continue;
    }
    const { data: claimed } = await supabase.from("reservations").update({ pickup_reminder_at: new Date().toISOString() }).eq("id", row.id).is("pickup_reminder_at", null).select("id");
    if (!claimed?.length) continue;
    const sent = await notifyReservation("pickupSoon", row.id, { dedupeKey: `pickup_soon:${row.id}:${row.pickup_at}` }).catch(() => ({ sent: false as const }));
    if (sent.sent) result.pickups += 1;
  }

  const { data: soon } = await supabase
    .from("reservations")
    .select("id, return_at")
    .eq("status", "ACTIVE")
    .is("return_reminder_at", null)
    .gt("return_at", new Date(now).toISOString())
    .lte("return_at", new Date(now + dayMs).toISOString())
    .limit(50);
  for (const row of soon ?? []) {
    await supabase.from("reservations").update({ return_reminder_at: new Date().toISOString() }).eq("id", row.id);
    const sent = await notifyReservation("returnSoon", row.id, { dedupeKey: `return_soon:${row.id}:${row.return_at}` }).catch(() => ({ sent: false as const }));
    if (sent.sent) result.reminders += 1;
  }

  const { data: overdue } = await supabase
    .from("reservations")
    .select("id, number, return_at, self_service_state, customer:customers(full_name)")
    .eq("status", "ACTIVE")
    .lt("return_at", new Date(now - grace * 60000).toISOString())
    .gt("return_at", new Date(now - 7 * dayMs).toISOString())
    .limit(50);
  for (const row of (overdue ?? []) as unknown as Array<{ id: string; number: string; return_at: string; self_service_state: string | null; customer: { full_name: string } | null }>) {
    if (row.self_service_state === "RETURNED") continue;
    const name = row.customer?.full_name ?? "";
    const due = formatFullDateTime(row.return_at);
    const fresh = await notifyStaff({ kind: "reservation.overdue", reservationId: row.id, href: `/reservations/${row.id}`, dedupeKey: `overdue-staff:${row.id}:${row.return_at}`, params: { number: row.number, name, due } });
    if (!fresh) continue;
    result.overdue += 1;
    await notifyOpsEmail(`已过还车时间 / Past return time · ${row.number}`, [`${row.number} · ${name}`, `约定还车 / Due: ${due}`, `${opsOrigin}/reservations/${row.id}`]);
  }

  const { data: waiting } = await supabase
    .from("reservations")
    .select("id, number, created_at, pickup_at, customer:customers(full_name)")
    .eq("status", "REQUESTED")
    .is("expires_at", null)
    .lt("created_at", new Date(now - dayMs).toISOString())
    .order("created_at")
    .limit(50);
  for (const row of (waiting ?? []) as unknown as Array<{ id: string; number: string; created_at: string; pickup_at: string; customer: { full_name: string } | null }>) {
    const waited = now - Date.parse(row.created_at);
    const hours = Math.floor(waited / 3600000);
    const name = row.customer?.full_name ?? "";
    const fresh = await notifyStaff({ kind: "reservation.waiting", reservationId: row.id, href: `/reservations/${row.id}`, dedupeKey: `waiting:${row.id}:${Math.floor(waited / dayMs)}`, params: { number: row.number, name, hours } });
    if (!fresh) continue;
    result.waiting += 1;
    await notifyOpsEmail(`待确认订单还没处理 / Booking still waiting · ${row.number}`, [`${row.number} · ${name}`, `已等 ${hours} 小时 / Waiting ${hours} h`, `取车 / Pickup: ${formatFullDateTime(row.pickup_at)}`, `${opsOrigin}/reservations/${row.id}`]);
  }
  return result;
}
