import "server-only";
import { cache } from "react";
import type { Permission } from "@/lib/auth/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { seesKind, visibleKinds } from "./audience";

export type Audience = "STAFF" | "CUSTOMER" | "INVESTOR";

export type Notification = {
  id: string;
  audience: Audience;
  customer_id: string | null;
  investor_id: string | null;
  reservation_id: string | null;
  kind: string;
  params: Record<string, unknown>;
  href: string | null;
  read_at: string | null;
  location_id: string | null;
  created_at: string;
};

type Input = { kind: string; params?: Record<string, unknown>; href?: string | null; reservationId?: string | null; dedupeKey?: string | null; locationId?: string | null };

async function insert(audience: Audience, customerId: string | null, input: Input, investorId: string | null = null) {
  const supabase = createAdminClient();
  let locationId = input.locationId ?? null;
  if (audience === "STAFF" && input.locationId === undefined && input.reservationId) {
    const { data } = await supabase.from("reservations").select("pickup_location_id").eq("id", input.reservationId).maybeSingle();
    locationId = (data?.pickup_location_id as string | undefined) ?? null;
  }
  const row = {
    audience,
    customer_id: customerId,
    investor_id: investorId,
    reservation_id: input.reservationId ?? null,
    kind: input.kind,
    params: input.params ?? {},
    href: input.href ?? null,
    dedupe_key: input.dedupeKey ?? null,
    location_id: locationId,
  };
  if (row.dedupe_key) {
    const { data } = await supabase.from("notifications").upsert(row, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("id");
    return (data?.length ?? 0) > 0;
  }
  await supabase.from("notifications").insert(row);
  return true;
}

export async function notifyStaff(input: Input) {
  return insert("STAFF", null, input).catch(() => false);
}

export async function notifyCustomer(customerId: string, input: Input) {
  return insert("CUSTOMER", customerId, input).catch(() => false);
}

export async function notifyInvestor(investorId: string, input: Input) {
  return insert("INVESTOR", null, input, investorId).catch(() => false);
}

export async function listInvestorNotifications(investorId: string, limit = 60): Promise<Notification[]> {
  const { data } = await createAdminClient().from("notifications").select("*").eq("audience", "INVESTOR").eq("investor_id", investorId).order("created_at", { ascending: false }).limit(limit);
  return (data ?? []) as Notification[];
}

export async function markInvestorNotificationRead(id: string, investorId: string) {
  await createAdminClient().from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id).eq("audience", "INVESTOR").eq("investor_id", investorId).is("read_at", null);
}

export async function markAllInvestorRead(investorId: string) {
  await createAdminClient().from("notifications").update({ read_at: new Date().toISOString() }).eq("audience", "INVESTOR").eq("investor_id", investorId).is("read_at", null);
}

export type StaffViewer = { userId: string; locationIds: string[] | null; permissions: ReadonlySet<Permission> };

export async function listStaffNotifications(viewer: StaffViewer, limit = 60): Promise<Notification[]> {
  const kinds = visibleKinds(viewer.permissions);
  if (kinds?.length === 0) return [];
  const admin = createAdminClient();
  let query = admin.from("notifications").select("*").eq("audience", "STAFF");
  if (viewer.locationIds) query = query.in("location_id", viewer.locationIds);
  if (kinds) query = query.in("kind", kinds);
  const [{ data }, { data: member }] = await Promise.all([
    query.order("created_at", { ascending: false }).limit(limit),
    admin.from("staff_members").select("created_at, notifications_read_at").eq("user_id", viewer.userId).maybeSingle(),
  ]);
  const rows = (data ?? []) as Notification[];
  const reads = rows.length ? ((await admin.from("staff_notification_reads").select("notification_id, read_at").eq("user_id", viewer.userId).in("notification_id", rows.map((row) => row.id))).data ?? []) : [];
  const readAt = new Map((reads as Array<{ notification_id: string; read_at: string }>).map((row) => [row.notification_id, row.read_at]));
  const since = (member?.notifications_read_at as string | null | undefined) ?? (member?.created_at as string | undefined) ?? null;
  return rows.map((row) => ({ ...row, read_at: row.read_at ?? readAt.get(row.id) ?? (since && Date.parse(row.created_at) <= Date.parse(since) ? since : null) }));
}

export const countUnreadStaff = cache(async (viewer: StaffViewer) => {
  const kinds = visibleKinds(viewer.permissions);
  if (kinds?.length === 0) return 0;
  const { data } = await createAdminClient().rpc("staff_notification_unread", { p_user: viewer.userId, p_locations: viewer.locationIds, p_kinds: kinds });
  return Number(data ?? 0);
});

export async function openStaffNotification(viewer: StaffViewer, id: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("notifications").select("href, kind, location_id").eq("id", id).eq("audience", "STAFF").maybeSingle();
  if (!data) return null;
  if (viewer.locationIds && !(data.location_id && viewer.locationIds.includes(data.location_id as string))) return null;
  if (!seesKind(viewer.permissions, data.kind as string)) return null;
  await admin.from("staff_notification_reads").upsert({ user_id: viewer.userId, notification_id: id }, { onConflict: "user_id,notification_id", ignoreDuplicates: true });
  return { href: (data.href as string | null) ?? null };
}

export async function markAllStaffRead(userId: string) {
  await createAdminClient().from("staff_members").update({ notifications_read_at: new Date().toISOString() }).eq("user_id", userId);
}

export const listCustomerNotifications = cache(async (customerId: string, limit = 60): Promise<Notification[]> => {
  const { data } = await createAdminClient().from("notifications").select("*").eq("audience", "CUSTOMER").eq("customer_id", customerId).order("created_at", { ascending: false }).limit(limit);
  return (data ?? []) as Notification[];
});

export async function markNotificationRead(id: string, customerId: string) {
  await createAdminClient().from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id).eq("audience", "CUSTOMER").eq("customer_id", customerId).is("read_at", null);
}

export function pickParam(value: unknown, locale: string): string {
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return String(record[locale] ?? record.en ?? record.zh ?? "");
  }
  return value === undefined || value === null ? "" : String(value);
}

export function renderParams(params: Record<string, unknown>, locale: string): Record<string, string> {
  return Object.fromEntries(Object.entries(params).map(([key, value]) => [key, pickParam(value, locale)]));
}

export async function markAllCustomerRead(customerId: string) {
  await createAdminClient().from("notifications").update({ read_at: new Date().toISOString() }).eq("audience", "CUSTOMER").eq("customer_id", customerId).is("read_at", null);
}
