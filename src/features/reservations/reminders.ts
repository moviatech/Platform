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
  const result = { reminders: 0, overdue: 0 };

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
  return result;
}
