import "server-only";
import { photoBucket } from "@/features/handover/types";
import { sendEmail } from "@/lib/email";
import { renderEmail } from "@/lib/email/template";
import { portalOrigin } from "@/lib/env";
import { signedId } from "@/lib/signed-id";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatMoney } from "@/lib/utils/format";

const linkDays = 30;
const signer = (row: Pick<Row, "customer_id" | "customer">) => signedId(`damage-link:${row.customer_id}:${(row.customer?.email ?? "").trim().toLowerCase()}`, 12);
const select = "id, reservation_id, inspection_id, customer_id, amount_cents, description, status, ack_at, link_sent_at, reservation:reservations(number), customer:customers(full_name, email, preferred_language)";

type Row = {
  id: string;
  reservation_id: string;
  inspection_id: string | null;
  customer_id: string;
  amount_cents: number;
  description: string | null;
  status: string;
  ack_at: string | null;
  link_sent_at: string | null;
  reservation: { number: string } | null;
  customer: { full_name: string; email: string | null; preferred_language: string | null } | null;
};

export type ClaimLink = { state: "open" | "expired" | "decided"; claim: Row; number: string; expiresAt: string | null };

export type ClaimEmail = { sent: true; to: string } | { sent: false; reason: "no_email" | "not_pending" | "email_failed" };

export const claimTokenPattern = /^[A-Za-z0-9_-]{38}$/;

async function load(id: string) {
  const { data } = await createAdminClient().from("damage_claims").select(select).eq("id", id).maybeSingle();
  return data as unknown as Row | null;
}

export async function resolveClaimLink(token: string): Promise<ClaimLink | null> {
  if (!claimTokenPattern.test(token)) return null;
  const hex = Buffer.from(token, "base64url").subarray(0, 16).toString("hex");
  if (hex.length !== 32) return null;
  const row = await load(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`);
  if (!row?.reservation || !row.customer || row.status === "PENDING_AMOUNT" || signer(row).id(token) !== row.id) return null;
  const expiresAt = row.link_sent_at ? new Date(Date.parse(row.link_sent_at) + linkDays * 86400000).toISOString() : null;
  const live = expiresAt !== null && Date.parse(expiresAt) > Date.now();
  const state = !live ? "expired" : row.status === "PENDING_CONSENT" ? "open" : "decided";
  return { state, claim: row, number: row.reservation.number, expiresAt };
}

export async function claimPhotos(claim: { reservation_id: string; inspection_id: string | null }): Promise<string[]> {
  const supabase = createAdminClient();
  let inspectionId = claim.inspection_id;
  if (!inspectionId) {
    const { data } = await supabase.from("inspections").select("id").eq("reservation_id", claim.reservation_id).eq("kind", "RETURN").order("performed_at", { ascending: false }).limit(1).maybeSingle();
    inspectionId = (data?.id as string | undefined) ?? null;
  }
  if (!inspectionId) return [];
  const { data: photos } = await supabase.from("inspection_photos").select("storage_path").eq("inspection_id", inspectionId).order("created_at").limit(40);
  const paths = (photos ?? []).map((photo) => photo.storage_path as string);
  if (!paths.length) return [];
  const { data: urls } = await supabase.storage.from(photoBucket).createSignedUrls(paths, 900);
  return (urls ?? []).flatMap((item) => (item.signedUrl ? [item.signedUrl] : []));
}

export async function sendClaimEmail(claimId: string): Promise<ClaimEmail> {
  const row = await load(claimId);
  if (!row?.reservation || row.status !== "PENDING_CONSENT") return { sent: false, reason: "not_pending" };
  const to = row.customer?.email?.trim();
  if (!to) return { sent: false, reason: "no_email" };
  const zh = row.customer?.preferred_language === "zh";
  const number = row.reservation.number;
  const amount = formatMoney(row.amount_cents);
  const token = signer(row).token(row.id);
  const rendered = renderEmail({
    title: zh ? "车损确认" : "Damage confirmation",
    preheader: zh ? `请确认 ${amount} 的车损赔付` : `Please review a ${amount} damage charge`,
    blocks: [
      {
        type: "paragraph",
        text: row.ack_at
          ? zh
            ? `订单 ${number} 还车时你已签字确认车辆损伤，赔付金额现已确定为 ${amount}。`
            : `You confirmed vehicle damage in writing when ${number} was returned. The amount is now set at ${amount}.`
          : zh
            ? `订单 ${number} 还车时记录到车辆损伤，预估赔付 ${amount}。`
            : `Damage was recorded when ${number} was returned, with an estimated charge of ${amount}.`,
      },
      ...(row.description ? [{ type: "paragraph" as const, text: row.description }] : []),
      {
        type: "paragraph",
        text: zh
          ? "加州法律要求我们在扣款前取得你的明确同意。请点击下方按钮查看照片和明细，然后确认或提出异议，无需登录。"
          : "California law requires your express consent before we charge your card. Use the button below to review the photos and details, then confirm or dispute. No sign-in is needed.",
      },
      { type: "button", label: zh ? "查看并确认" : "Review and confirm", href: `${portalOrigin}/damage/${token}` },
      { type: "paragraph", text: zh ? `按钮 ${linkDays} 天内有效。` : `The button works for ${linkDays} days.` },
    ],
  });
  const result = await sendEmail({
    log: "customer",
    redact: [token],
    ref: { reservationId: row.reservation_id, customerId: row.customer_id },
    to,
    subject: zh ? `Movia 车损确认 · ${number}` : `Movia damage confirmation · ${number}`,
    text: rendered.text,
    html: rendered.html,
  });
  if (!result.sent) return { sent: false, reason: "email_failed" };
  await createAdminClient().from("damage_claims").update({ link_sent_at: new Date().toISOString() }).eq("id", row.id);
  return { sent: true, to };
}
