import "server-only";
import { sendEmail } from "@/lib/email";
import { notifyCustomer } from "./center";
import { placeRows } from "./place";
import { renderEmail, type EmailBlock } from "@/lib/email/template";
import { readPreferences } from "@/features/portal/preferences";
import { insuranceRequired, protectionAllowed } from "@/features/drivers/types";
import { portalOrigin } from "@/lib/env";
import { stripeConfigured } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDate, formatFullDateTime, formatMoney } from "@/lib/utils/format";

export type ReservationEmailKind = "requested" | "confirmed" | "cancelled" | "updated" | "pickupSoon" | "returnSoon" | "overdue";

type Row = {
  id: string;
  number: string;
  customer_id: string;
  pickup_at: string;
  return_at: string;
  rental_days: number;
  total_cents: number;
  security_hold_cents: number;
  rate_plan: "PAY_NOW" | "PAY_LATER";
  insurance_state: string;
  verification_state: string;
  protection: string;
  pickup_method: string;
  delivery_address: string | null;
  quote_snapshot: { depositCents?: number } | null;
  customer: { full_name: string; email: string | null; preferred_language: string; preferences: unknown; stripe_payment_method_id: string | null; license_kind: string | null } | null;
  vehicle_class: { name: string; name_zh: string | null } | null;
  location: { name: string; name_zh: string | null; address: string | null; pickup_instructions: string | null; pickup_instructions_zh: string | null; support_phone: string | null; support_email: string | null; support_wechat: string | null; support_hours: string | null; support_hours_zh: string | null } | null;
};

const copy = {
  zh: {
    card: { intro: "请绑定一张本人名下的信用卡，我们收到后会尽快确认预订。现在不会扣款，租金在取车时收取。未绑卡的预订不会保留车辆。", cta: "绑定信用卡" },
    requested: { subject: (n: string) => `已收到您的预订申请 · ${n}`, title: "预订申请已成功提交", intro: "我们已收到您的预订申请。我们的团队将尽快核实车辆可用情况，并在确认后通过电子邮件向您发送正式的预订确认及相关信息。", cta: "查看行程" },
    cardSaved: "我们已收到您的预订申请，您的银行卡也已成功绑定，本次操作未产生任何扣款。我们的团队将尽快核实车辆可用情况，并在确认后通过电子邮件向您发送正式的预订确认及相关信息。",
    pending: "温馨提示：当前预订处于待确认状态，您的预订以收到正式确认邮件为准。如有任何疑问或需要调整预订信息，欢迎随时与我们联系。",
    confirmed: { subject: (n: string) => `订单已确认 · ${n}`, title: "您的订单已确认", intro: "取车前请在行程中心完成驾照核验与合同签署，押金将在取车时以信用卡预授权办理。", cta: "打开行程中心" },
    cancelled: { subject: (n: string) => `订单已取消 · ${n}`, title: "您的订单已取消", intro: "如有退款，通常在 5–10 个工作日内退回原支付卡。有任何问题请直接回复本邮件。", cta: "查看行程" },
    updated: { subject: (n: string) => `订单已更新 · ${n}`, title: "您的订单已更新", intro: "以下是更新后的行程信息。如有疑问请直接回复本邮件。", cta: "查看行程" },
    pickupSoon: { subject: (n: string) => `取车提醒 · ${n}`, title: "明天取车", intro: "取车时请带上本人有效的驾照原件，并按约定时间到达。", cta: "打开行程中心" },
    pickupLicense: "驾照核验还没完成：请带上本人有效的驾照原件；如果是外国驾照，请同时带上驾照翻译件或国际驾照（IDP）。",
    pickupInsurance: "保险证明还没通过：你选的保障方案不含车损减免，请准备好本人有效的车险证明，最好提前在行程中心上传。",
    returnSoon: { subject: (n: string) => `还车提醒 · ${n}`, title: "明天就要还车了", intro: "请按约定时间把车开回取车地点。想多开几天，点下方「申请续租」（以库存为准）。还车前请把电量充到 80% 以上，带齐钥匙卡和充电器，停好后拍几张车况照片。", cta: "查看行程" },
    overdue: { subject: (n: string) => `车辆已超过约定还车时间 · ${n}`, title: "车辆已超过约定还车时间", intro: "我们还没有收到车。从约定还车时间起，逾期 5 小时以内按小时计费，超过 5 小时按一天计费。如需继续使用，请立即申请续租；如已在路上，到店即可。", cta: "查看行程" },
    extend: "申请续租",
    insurance: "您所选的保障方案不含车损减免，取车前请在行程中心上传您本人有效的车险证明，核对通过后才能取车。",
    upgrade: "您持非美国驾照，须选择保障方案（仅责任险起）才能取车。请联系我们为这张订单加购。",
    rows: { vehicle: "车型", pickup: "取车", return: "还车", location: "地点", method: "取车方式", delivery: "送车地址", address: "取车地址", instructions: "取车说明", total: "合计", hold: "取车时预授权", contact: "门店联系" },
    methods: { DELIVERY: "送车上门", SELF_SERVICE: "自助取车" } as Record<string, string>,
  },
  en: {
    card: { intro: "Add a credit card in your own name and we will confirm your booking shortly. Nothing is charged now; the rental is charged at pickup. A booking without a card on file does not hold a vehicle.", cta: "Add a card" },
    requested: { subject: (n: string) => `Booking request received · ${n}`, title: "Your booking request has been submitted", intro: "We have received your booking request. Our team will check vehicle availability shortly and email you the formal booking confirmation and details once it is confirmed.", cta: "View trip" },
    cardSaved: "We have received your booking request and your card has been saved. Nothing has been charged. Our team will check vehicle availability shortly and email you the formal booking confirmation and details once it is confirmed.",
    pending: "Please note: this booking is pending. It is confirmed only once you receive our confirmation email. If you have any questions or need to change the booking, just contact us.",
    confirmed: { subject: (n: string) => `Reservation confirmed · ${n}`, title: "Your reservation is confirmed", intro: "Before pickup, please complete license verification and sign the rental agreement in My Trips. The security hold is placed on your credit card at pickup.", cta: "Open My Trips" },
    cancelled: { subject: (n: string) => `Reservation cancelled · ${n}`, title: "Your reservation has been cancelled", intro: "Any refund is returned to the original card, usually within 5–10 business days. Reply to this email with any questions.", cta: "View trip" },
    updated: { subject: (n: string) => `Reservation updated · ${n}`, title: "Your reservation has been updated", intro: "Here are the updated trip details. Reply to this email with any questions.", cta: "View trip" },
    pickupSoon: { subject: (n: string) => `Pickup reminder · ${n}`, title: "Your pickup is tomorrow", intro: "Please bring your valid driver's license (the physical card) and arrive at the scheduled time.", cta: "Open My Trips" },
    pickupLicense: "Your license check is not finished: bring your valid driver's license, and if it was issued outside the U.S., also bring a translation of it or an International Driving Permit (IDP).",
    pickupInsurance: "Your proof of insurance has not been approved: your protection choice has no damage waiver, so please have proof of your own valid auto insurance ready, ideally uploaded in My Trips before pickup.",
    returnSoon: { subject: (n: string) => `Return reminder · ${n}`, title: "Your return is tomorrow", intro: "Please bring the car back to the pickup location at the scheduled time. Need more days? Tap Request extension below (subject to availability). Before returning, charge to 80% or above, bring the key card and charger, and take a few photos once parked.", cta: "View trip" },
    overdue: { subject: (n: string) => `Vehicle past scheduled return · ${n}`, title: "Your vehicle is past its scheduled return", intro: "We have not received the car yet. From the scheduled return time, up to 5 hours late is billed by the hour and more than 5 hours is billed as a full day. Need it longer? Request an extension now; if you are on your way, just come to the location.", cta: "View trip" },
    extend: "Request extension",
    insurance: "Your protection choice has no damage waiver, so please upload proof of your own valid auto insurance in My Trips before pickup. We check it before handing over the vehicle.",
    upgrade: "You hold a non-U.S. license, which requires a protection option (Liability only or higher) before pickup. Please contact us to add one to this booking.",
    rows: { vehicle: "Vehicle", pickup: "Pickup", return: "Return", location: "Location", method: "Handover", delivery: "Delivery address", address: "Pickup address", instructions: "Pickup instructions", total: "Total", hold: "Hold at pickup", contact: "Location contact" },
    methods: { DELIVERY: "Delivery", SELF_SERVICE: "Self-service pickup" } as Record<string, string>,
  },
};

export async function notifyReservation(kind: ReservationEmailKind, reservationId: string, extra: { feeCents?: number; refundedCents?: number; offlineDueCents?: number; dedupeKey?: string; force?: boolean } = {}) {
  const { data } = await createAdminClient()
    .from("reservations")
    .select(
      "id, number, customer_id, pickup_at, return_at, rental_days, total_cents, security_hold_cents, rate_plan, pickup_method, delivery_address, insurance_state, verification_state, protection, quote_snapshot, customer:customers(full_name, email, preferred_language, preferences, stripe_payment_method_id, license_kind), vehicle_class:vehicle_classes(name, name_zh), location:locations!reservations_pickup_location_id_fkey(name, name_zh, address, pickup_instructions, pickup_instructions_zh, support_phone, support_email, support_wechat, support_hours, support_hours_zh)",
    )
    .eq("id", reservationId)
    .maybeSingle();
  const row = data as unknown as Row | null;
  if (!row?.customer?.email) return { sent: false as const };

  const locale = row.customer.preferred_language === "zh" ? "zh" : "en";
  if (kind === "updated" && !extra.force) {
    const prefs = readPreferences(row.customer.preferences);
    if (!prefs.notifications || !prefs.updates) return { sent: false as const };
  }
  const text = copy[locale];
  const section = text[kind];
  const vehicle = locale === "zh" ? (row.vehicle_class?.name_zh ?? row.vehicle_class?.name) : row.vehicle_class?.name;
  const location = `${locale === "zh" ? (row.location?.name_zh ?? row.location?.name) : row.location?.name}${row.location?.address ? ` · ${row.location.address}` : ""}`;
  const place = placeRows(text.rows, text.methods, row.pickup_method, row.delivery_address, location);
  const hold = row.security_hold_cents + (row.quote_snapshot?.depositCents ?? 0);
  const instructions = (kind === "requested" || kind === "confirmed" || kind === "pickupSoon") && row.pickup_method === "STORE" ? ((locale === "zh" ? row.location?.pickup_instructions_zh || row.location?.pickup_instructions : row.location?.pickup_instructions) ?? "").trim() : "";
  const support = [row.location?.support_phone, row.location?.support_email, row.location?.support_wechat ? `WeChat ${row.location.support_wechat}` : null, locale === "zh" ? row.location?.support_hours_zh || row.location?.support_hours : row.location?.support_hours].filter(Boolean).join(" · ");

  const needsCard = kind === "requested" && row.rate_plan === "PAY_LATER" && !row.customer.stripe_payment_method_id && stripeConfigured();
  const blocks: EmailBlock[] = [
    { type: "paragraph", text: needsCard ? text.card.intro : kind === "requested" && row.rate_plan === "PAY_LATER" && row.customer.stripe_payment_method_id ? text.cardSaved : section.intro },
    ...(kind === "requested" ? [{ type: "paragraph" as const, text: text.pending }] : []),
    ...(kind === "pickupSoon"
      ? [
          ...(row.verification_state === "VERIFIED" ? [] : [text.pickupLicense]),
          ...(!protectionAllowed(row.protection, row.customer.license_kind) ? [text.upgrade] : insuranceRequired(row.protection) && ["PENDING", "UPLOADED"].includes(row.insurance_state) ? [text.pickupInsurance] : []),
        ].map((line) => ({ type: "paragraph" as const, text: line }))
      : []),
    ...((kind === "requested" || kind === "confirmed") && !protectionAllowed(row.protection, row.customer.license_kind) ? [{ type: "paragraph" as const, text: text.upgrade }] : (kind === "requested" || kind === "confirmed") && row.insurance_state === "PENDING" ? [{ type: "paragraph" as const, text: text.insurance }] : []),
    {
      type: "rows",
      rows: [
        [text.rows.vehicle, vehicle ?? ""],
        [text.rows.pickup, formatFullDateTime(row.pickup_at)],
        [text.rows.return, formatFullDateTime(row.return_at)],
        ...place,
        [text.rows.total, formatMoney(row.total_cents)],
        ...(kind === "cancelled" ? [] : [[text.rows.hold, formatMoney(hold)] as [string, string]]),
        ...(support ? [[text.rows.contact, support] as [string, string]] : []),
      ],
    },
    ...(instructions ? [{ type: "paragraph" as const, text: `${text.rows.instructions}\n${instructions}` }] : []),
    { type: "button", label: needsCard ? text.card.cta : section.cta, href: `${portalOrigin}/trips/${row.number}${needsCard ? "/pay" : ""}` },
  ];
  if (kind === "returnSoon" || kind === "overdue") blocks.push({ type: "button", label: text.extend, href: `${portalOrigin}/trips/${row.number}/modify?action=extend` });
  const offlineDue = kind === "cancelled" ? (extra.offlineDueCents ?? 0) : 0;
  if (offlineDue > 0) {
    blocks.splice(1, 0, { type: "paragraph", text: locale === "zh" ? `你线下支付的款项中有 ${formatMoney(offlineDue)} 将由门店退还，我们会与你联系。` : `${formatMoney(offlineDue)} of what you paid offline will be returned by our team. We will contact you to arrange it.` });
  }
  if (kind === "cancelled" && ((extra.feeCents ?? 0) > 0 || (extra.refundedCents ?? 0) > 0)) {
    const fee = extra.feeCents ?? 0;
    const refunded = extra.refundedCents ?? 0;
    const note =
      locale === "zh"
        ? fee > 0
          ? `本次取消不在免费取消期内，按租赁协议收取取消费 ${formatMoney(fee)}${refunded > 0 ? `，其余 ${formatMoney(refunded)} 已退回原支付方式` : ""}。退款到账时间以发卡行为准，一般 3–7 个工作日。`
          : `已付款项 ${formatMoney(refunded)} 已全额退回原支付方式，到账时间以发卡行为准，一般 3–7 个工作日。`
        : fee > 0
          ? `This cancellation falls outside the free cancellation window, so a ${formatMoney(fee)} cancellation fee applies under the rental agreement${refunded > 0 ? ` and the remaining ${formatMoney(refunded)} has been refunded to your original payment method` : ""}. Refunds usually post within 3–7 business days.`
          : `Your payment of ${formatMoney(refunded)} has been refunded in full to your original payment method. Refunds usually post within 3–7 business days.`;
    blocks.splice(1, 0, { type: "paragraph", text: note });
  }
  if (row.customer_id) {
    const inserted = await notifyCustomer(row.customer_id, {
      kind: `reservation.${kind}`,
      reservationId: row.id,
      href: `/trips/${row.number}`,
      dedupeKey: extra.dedupeKey ?? null,
      params: { number: row.number, vehicle: { zh: row.vehicle_class?.name_zh ?? row.vehicle_class?.name ?? "", en: row.vehicle_class?.name ?? "" }, from: formatDate(row.pickup_at), to: formatDate(row.return_at), total: formatMoney(row.total_cents) },
    });
    if (extra.dedupeKey && !inserted) return { sent: false as const };
  }
  const rendered = renderEmail({ preheader: `${row.number} · ${vehicle ?? ""}`, title: section.title, blocks, footer: support ? `Movia Technologies · ${locale === "zh" ? (row.location?.name_zh ?? row.location?.name) : row.location?.name} · ${support}` : undefined });
  return sendEmail({ log: "customer", ref: { reservationId: row.id, customerId: row.customer_id }, to: row.customer.email, subject: section.subject(row.number), text: rendered.text, html: rendered.html });
}
