import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { BackLink, safeBack, withBack } from "@/components/ops/BackLink";
import { AuditAction } from "@/components/ops/AuditAction";
import { PageHeader } from "@/components/ops/PageHeader";
import { ShowMore } from "@/components/ops/ShowMore";
import { listActiveAllocationsForVehicles } from "@/features/investor/contributions";
import { currentTime } from "@/features/booking/time";
import { ClaimPanel } from "@/features/claims/ClaimPanel";
import { OverdueNoticeButton } from "@/features/reservations/OverdueNotice";
import { ResendEmailButtons } from "@/features/reservations/ResendEmail";
import { TransferCustomer } from "@/features/reservations/TransferCustomer";
import { checkoutCurrent, claimHeld, orderDues } from "@/features/payments/balance";
import { SelfServicePanel } from "@/features/selfservice/SelfServicePanel";
import { loadSelfService } from "@/features/selfservice/service";
import { listClaims } from "@/features/claims/service";
import { protectionAllowed } from "@/features/drivers/types";
import { InspectionSummary } from "@/features/handover/InspectionSummary";
import { listChangeRequests, pendingChangeStatuses } from "@/features/portal/change-queries";
import { currentChangeInput, loadEditableReservation, previewChange } from "@/features/reservations/apply-change";
import { ChangeRequestPanel, type ChangeRequestView } from "@/features/reservations/ChangeRequestPanel";
import { BookingError } from "@/features/booking/service";
import { zonedParts } from "@/features/booking/time";
import { listInspections } from "@/features/handover/queries";
import { listEntityAudit } from "@/features/leads/queries";
import { neverConfirmed, previewCancellationFee } from "@/features/payments/cancel-settlement";
import { PaymentsPanel, type PaymentRow } from "@/features/payments/PaymentsPanel";
import { payUrl } from "@/features/payments/pay-link";
import { isCouponLine } from "@/features/pricing/quote";
import { LocateButton } from "@/features/tesla/LocateButton";
import { teslaReady } from "@/features/tesla/service";
import { listAssignableVehicles } from "@/features/reservations/actions";
import { AdjustmentForm } from "@/features/reservations/AdjustmentForm";
import { removeAdjustment } from "@/features/reservations/edit-actions";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { DeliveryFeeForm, NotesForm, ReadinessControls, StatusActions, VehicleCard } from "@/features/reservations/DetailControls";
import { getReservation } from "@/features/reservations/queries";
import { offlineDueLeft } from "@/features/payments/method";
import { reservationStatuses, statusTone, undoWindowMs, type ReservationStatus } from "@/features/reservations/types";
import { can, requirePagePermission } from "@/lib/auth/staff";
import { stripeConfigured } from "@/lib/stripe";
import { createClient } from "@/lib/supabase/server";
import { formatFullDateTime, formatMoney } from "@/lib/utils/format";

export const metadata: Metadata = { title: "Reservation" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReservationPage({ params, searchParams }: Props) {
  const session = await requirePagePermission("reservation.view");
  const { id } = await params;
  const { back } = await searchParams;
  if (!uuid.test(id)) notFound();
  const supabase = await createClient();
  const showPayments = can(session, "payment.view");
  const early = Promise.all([
    getTranslations("reservations"),
    getTranslations("handover"),
    getLocale(),
    listEntityAudit("reservation", id),
    can(session, "reservation.assign_vehicle") ? listAssignableVehicles(id) : Promise.resolve([]),
    listInspections(id),
    listChangeRequests(id),
    listClaims(id, true),
    supabase.from("change_requests").select("id", { count: "exact", head: true }).eq("reservation_id", id).in("status", ["SUBMITTED", "IN_REVIEW", "NEED_INFO"]),
    showPayments
      ? supabase
          .from("payments")
          .select("id, kind, status, amount_cents, amount_captured_cents, amount_refunded_cents, description, checkout_url, failure_message, offline_method, created_at")
          .eq("reservation_id", id)
          .order("created_at")
      : Promise.resolve({ data: [] }),
    supabase.from("approvals").select("id, amount_cents, reason").eq("reservation_id", id).eq("kind", "DISCOUNT").eq("status", "PENDING").order("created_at"),
  ]);
  early.catch(() => null);
  const reservation = await getReservation(id);
  if (!reservation) notFound();

  const assignable = ["REQUESTED", "PENDING_PAYMENT", "CONFIRMED"].includes(reservation.status) && can(session, "reservation.assign_vehicle");
  const [{ data: onsite }, { data: driverPhotos }] = await Promise.all([
    supabase.from("reservations").select("license_onsite_photo, license_onsite_photos, insurance_onsite_photos").eq("id", id).maybeSingle(),
    supabase.from("reservation_drivers").select("position, photo_path, photo_paths").eq("reservation_id", id).order("position"),
  ]);
  const stored = (list: string[] | null | undefined, single: string | null | undefined) => (single && !(list ?? []).includes(single) ? [single] : (list ?? []));
  const proofHref = (path: string) => `/reservations/${id}/proof?path=${encodeURIComponent(path)}`;
  const licensePaths = stored(onsite?.license_onsite_photos, onsite?.license_onsite_photo);
  const insuranceOnsite = (onsite?.insurance_onsite_photos as string[] | null) ?? [];
  const proofOnsite = Boolean(reservation.insurance_proof_path && insuranceOnsite.includes(reservation.insurance_proof_path));
  const insuranceExtra = insuranceOnsite.filter((path) => path !== reservation.insurance_proof_path);
  const [[t, h, locale, activity, options, inspections, changeRequests, claims, { count: pendingRequestCount }, { data: paymentRows }, { data: heldDiscounts }], selfService, { data: card }] = await Promise.all([
    early,
    reservation.pickup_method === "SELF_SERVICE" ? loadSelfService(id) : Promise.resolve(null),
    showPayments && reservation.customer ? supabase.from("customers").select("stripe_payment_method_id").eq("id", reservation.customer.id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const ownerOf = new Map<string, string>();
  if (can(session, "investor.view")) {
    const vehicleIds = [...new Set([...options.map((item) => item.id), ...(reservation.vehicle ? [reservation.vehicle.id] : [])])];
    for (const allocation of await listActiveAllocationsForVehicles(vehicleIds)) if (allocation.investor?.legal_name) ownerOf.set(allocation.vehicle_id, allocation.investor.legal_name);
    for (const vehicleId of vehicleIds) if (!ownerOf.has(vehicleId)) ownerOf.set(vehicleId, t("detail.movia"));
  }
  const editableRow = changeRequests.some((request) => pendingChangeStatuses.includes(request.status)) ? await loadEditableReservation(id) : null;
  const changeViews: ChangeRequestView[] = await Promise.all(
    changeRequests.map(async (request) => {
      const pending = pendingChangeStatuses.includes(request.status);
      const lines: string[] = [];
      const zh = locale === "zh";
      if (request.payload.pickupAt && request.payload.returnAt) lines.push(`${zh ? "希望改为" : "Requested"}: ${formatFullDateTime(request.payload.pickupAt)} → ${formatFullDateTime(request.payload.returnAt)}`);
      if (request.payload.driverName) lines.push(`${zh ? "驾驶人" : "Driver"}: ${request.payload.driverName}${request.payload.spouse ? (zh ? "（配偶）" : " (spouse)") : ""}`);
      if (request.payload.notes) lines.push(request.payload.notes);
      let preview: ChangeRequestView["preview"] = null;
      if (pending && editableRow && request.payload.pickupAt && request.payload.returnAt) {
        const zone = "America/Los_Angeles";
        const pickup = zonedParts(request.payload.pickupAt, zone);
        const dropoff = zonedParts(request.payload.returnAt, zone);
        try {
          const result = await previewChange(editableRow, currentChangeInput(editableRow, { pickupDate: pickup.date, pickupTime: pickup.time, returnDate: dropoff.date, returnTime: dropoff.time }));
          const suggestedFeeCents = neverConfirmed(reservation.status) ? 0 : await previewCancellationFee({ id, rental_days: reservation.rental_days, total_cents: reservation.total_cents, pickup_at: reservation.pickup_at, policy_snapshot: reservation.policy_snapshot, quote_snapshot: reservation.quote_snapshot, customer: null }, false);
          preview = { available: result.available, newTotalCents: result.quote.totalCents, differenceCents: result.quote.totalCents - reservation.total_cents, suggestedFeeCents };
        } catch (cause) {
          preview = { available: 0, newTotalCents: reservation.total_cents, differenceCents: 0, suggestedFeeCents: 0, error: cause instanceof BookingError ? cause.code : "failed" };
        }
      }
      return { id: request.id, kind: request.kind, status: request.status, createdAt: formatFullDateTime(request.created_at), lines, pending, preview, staffNote: request.staff_note, feeCents: request.fee_cents };
    }),
  );
  const handover = can(session, "vehicle.inspect") ? (reservation.status === "CONFIRMED" ? { href: `/reservations/${id}/pickup`, label: h("pickup") } : reservation.status === "ACTIVE" ? { href: `/reservations/${id}/return`, label: h("return") } : null) : null;
  const adjustmentLines = reservation.line_items.filter((line) => line.code.startsWith("manual."));
  const postRentalLines = reservation.line_items.filter((line) => line.type === "ADDITIONAL" && !line.code.startsWith("manual."));
  const bookingLines = reservation.line_items.filter((line) => !adjustmentLines.includes(line) && !postRentalLines.includes(line));
  const editableOrder = ["REQUESTED", "PENDING_PAYMENT", "CONFIRMED"].includes(reservation.status) && can(session, "reservation.edit");
  const resendable = can(session, "reservation.edit") && ["REQUESTED", "PENDING_PAYMENT", "CONFIRMED", "ACTIVE"].includes(reservation.status);
  const adjustable = can(session, "reservation.edit") && !["CANCELLED", "NO_SHOW", "EXPIRED"].includes(reservation.status);
  const lineLabel = (line: (typeof reservation.line_items)[number]) => (isCouponLine(line.code) ? `${t("line.discount_coupon")} ${reservation.quote_snapshot?.coupon?.code ?? ""}`.trim() : t.has(`line.${line.code.replace(".", "_")}`) ? t(`line.${line.code.replace(".", "_")}`) : line.description);

  const dues = orderDues({ totalCents: reservation.total_cents, lines: reservation.line_items, payments: paymentRows ?? [], claimPaymentIds: claims.map((claim) => claim.payment_id).filter((value): value is string => Boolean(value)), claimHeldCents: claimHeld(paymentRows ?? [], claims) });
  const dueCents = dues.balanceCents;
  const settled = ["CANCELLED", "NO_SHOW"].includes(reservation.status) ? activity.find((event) => event.action === "reservation.cancellation_settled" || event.action === "reservation.no_show_settled") : null;
  const settlement = settled ? (settled.metadata as { feeCents?: number; refundedCents?: number; chargedCents?: number; uncollectedCents?: number; offlineDueCents?: number; offlineKeptCents?: number; error?: string }) : null;
  const offlineDue = offlineDueLeft(paymentRows ?? [], settlement);
  const lastStatusEvent = activity.find((event) => event.action === "reservation.status_changed" || event.action === "reservation.status_reverted");
  const undoFrom = lastStatusEvent?.metadata.from;
  const undo =
    lastStatusEvent?.action === "reservation.status_changed" &&
    lastStatusEvent.actor_user_id &&
    typeof undoFrom === "string" &&
    (reservationStatuses as readonly string[]).includes(undoFrom) &&
    lastStatusEvent.metadata.to === reservation.status &&
    !["ACTIVE", "COMPLETED"].includes(reservation.status) &&
    currentTime() - new Date(lastStatusEvent.created_at).getTime() <= undoWindowMs
      ? { from: undoFrom as ReservationStatus }
      : null;

  const feeInput = { id, rental_days: reservation.rental_days, total_cents: reservation.total_cents, pickup_at: reservation.pickup_at, policy_snapshot: reservation.policy_snapshot, quote_snapshot: reservation.quote_snapshot, customer: null };
  const fees = neverConfirmed(reservation.status) ? { cancel: 0, noShow: 0 } : { cancel: await previewCancellationFee(feeInput, false), noShow: await previewCancellationFee(feeInput, true) };

  const here = `/reservations/${id}`;
  const overdueMinutes = reservation.status === "ACTIVE" && reservation.self_service_state !== "RETURNED" ? Math.floor((currentTime() - new Date(reservation.return_at).getTime()) / 60000) : 0;
  const overdue = overdueMinutes > (reservation.policy_snapshot?.returnGraceMinutes ?? 29);
  const className = locale === "zh" ? (reservation.vehicle_class?.name_zh ?? reservation.vehicle_class?.name) : reservation.vehicle_class?.name;
  const facts: Array<[string, string]> = [
    [t("detail.class"), className ?? "—"],
    [t("form.pickup"), formatFullDateTime(reservation.pickup_at)],
    [t("form.return"), formatFullDateTime(reservation.return_at)],
    [t("columns.days"), String(reservation.rental_days)],
    [t("form.ratePlan"), t(`ratePlan.${reservation.rate_plan}`)],
    [t("form.protection"), t(`protection.${reservation.protection}`)],
    [t("form.addOns"), reservation.add_ons.length ? reservation.add_ons.map((item) => t(`addOn.${item}`)).join("、") : "—"],
    [t("form.ageBand"), t(`ageBand.${reservation.driver_age_band}`)],
    [
      t("form.licenseKind"),
      reservation.customer?.license_kind_confirmed
        ? t(`licenseKind.${reservation.customer.license_kind}`)
        : reservation.license_kind_declared
          ? t("detail.licenseDeclared", { kind: t(`licenseKind.${reservation.license_kind_declared}`) })
          : reservation.customer?.license_kind && reservation.customer.license_kind !== "US"
            ? t("detail.licenseDeclared", { kind: t(`licenseKind.${reservation.customer.license_kind}`) })
            : "—",
    ],
    [t("form.pickupMethod"), `${t(`pickupMethod.${reservation.pickup_method}`)}${reservation.delivery_address ? ` · ${reservation.delivery_address}` : ""}`],
    [t("form.source"), t(`source.${reservation.booking_source}`)],
  ];
  if (reservation.expires_at && ["REQUESTED", "PENDING_PAYMENT"].includes(reservation.status)) facts.push([t("detail.expires"), formatFullDateTime(reservation.expires_at)]);
  if (reservation.actual_pickup_at) facts.push([t("detail.actualPickup"), formatFullDateTime(reservation.actual_pickup_at)]);
  if (reservation.actual_return_at) facts.push([t("detail.actualReturn"), formatFullDateTime(reservation.actual_return_at)]);
  if (reservation.cancel_reason) facts.push([t("detail.reason"), reservation.cancel_reason]);

  return (
    <>
      <BackLink href={safeBack(back, "/reservations")} />
      <PageHeader
        eyebrow={className ?? undefined}
        title={reservation.number}
        lead={`${t("detail.created")} ${formatFullDateTime(reservation.created_at)}`}
        actions={
          <span className="flex items-center gap-1.5">
            {(pendingRequestCount ?? 0) > 0 && <Badge tone="warning">{t("customerRequestPending")}</Badge>}
            <Badge tone={statusTone[reservation.status]}>{t(`status.${reservation.status}`)}</Badge>
          </span>
        }
      />
      {overdue && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-status-warning/10 px-4 py-3" role="alert">
          <p className="text-[13px]">{t("overdue.banner", { duration: h("lateDuration", { hours: Math.floor(overdueMinutes / 60), minutes: overdueMinutes % 60 }) })}</p>
          {reservation.overdue_notice_at ? <span className="text-[12px] text-muted">{t("overdue.sent", { at: formatFullDateTime(reservation.overdue_notice_at) })}</span> : can(session, "vehicle.inspect") && <OverdueNoticeButton reservationId={id} />}
        </div>
      )}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <div className="grid gap-5 xl:grid-cols-2">
          <section className="card p-6">
            <h2 className="text-sm font-semibold">{t("form.trip")}</h2>
            <dl className="mt-2 divide-y divide-ink/[0.06]">
              {facts.map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-6 py-2.5">
                  <dt className="shrink-0 text-[13px] text-muted">{label}</dt>
                  <dd className="min-w-0 text-right text-sm break-words">{value}</dd>
                </div>
              ))}
            </dl>
            {reservation.customer_notes && <p className="mt-3 rounded-xl bg-pearl px-3.5 py-2.5 text-[13px] whitespace-pre-wrap text-charcoal">{reservation.customer_notes}</p>}
          </section>

          <section className="card p-6">
            <h2 className="text-sm font-semibold">{t("detail.charges")}</h2>
            <dl className="mt-3 flex flex-col gap-2.5 text-sm">
              {bookingLines.map((line) => (
                <div key={line.id} className="flex items-baseline justify-between gap-4">
                  <dt className="text-charcoal">
                    <span className="block">{lineLabel(line)}</span>
                    {Number(line.quantity) > 1 && line.unit_cents > 0 ? <span className="block text-[12px] text-muted">{Number(line.quantity)} × {formatMoney(line.unit_cents)}</span> : null}
                    {line.code === "addon.driver" && reservation.spouse_driver ? <span className="block text-[12px] text-muted">{t("line.spouseFree")}</span> : null}
                  </dt>
                  <dd className="tabular-nums">{formatMoney(line.amount_cents)}</dd>
                </div>
              ))}
              {adjustmentLines.map((line) => (
                <div key={line.id} className="flex items-baseline justify-between gap-4">
                  <dt className="min-w-0 text-charcoal">
                    <span className="block">{line.code === "manual.discount" ? t("edit.extraDiscount") : t("edit.extraFee")}</span>
                    {line.description && <span className="block text-[12px] break-words whitespace-pre-wrap text-muted">{line.description}</span>}
                  </dt>
                  <dd className="flex shrink-0 items-baseline gap-2 tabular-nums">
                    {formatMoney(line.amount_cents)}
                    {adjustable && (
                      <form action={removeAdjustment}>
                        <input type="hidden" name="reservationId" value={id} />
                        <input type="hidden" name="lineId" value={line.id} />
                        <SubmitButton className="rounded-pill px-2 py-0.5 text-[11px] text-status-danger hover:bg-status-danger/10">{t("edit.remove")}</SubmitButton>
                      </form>
                    )}
                  </dd>
                </div>
              ))}
              <div className="mt-2 flex justify-between border-t border-ink/[0.08] pt-2.5 text-sm font-semibold">
                <dt>{t("form.total")}</dt>
                <dd className="tabular-nums">{formatMoney(reservation.total_cents)}</dd>
              </div>
              <div className="flex justify-between text-xs text-muted">
                <dt>{t("form.hold")}</dt>
                <dd className="tabular-nums">{formatMoney(reservation.security_hold_cents + (reservation.quote_snapshot?.depositCents ?? 0))}</dd>
              </div>
              {(heldDiscounts ?? []).map((item) => (
                <div key={item.id} className="flex items-baseline justify-between gap-4 text-muted">
                  <dt className="min-w-0">
                    <span className="block">
                      {t("edit.extraDiscount")} · {t("edit.awaiting")}
                    </span>
                    {item.reason && <span className="block text-[12px] break-words whitespace-pre-wrap">{item.reason}</span>}
                  </dt>
                  <dd className="tabular-nums">{formatMoney(-item.amount_cents)}</dd>
                </div>
              ))}
              {postRentalLines.length > 0 && (
                <>
                  <dt className="mt-3 border-t border-ink/[0.08] pt-2.5 text-xs font-medium tracking-wide text-charcoal">{h("additional")}</dt>
                  {postRentalLines.map((line) => (
                    <div key={line.id} className="flex justify-between gap-4">
                      <dt className="text-charcoal">
                        {lineLabel(line)}
                        {Number(line.quantity) > 1 ? (
                          <span className="text-muted">
                            {" "}
                            · {Number(line.quantity)} × {formatMoney(line.unit_cents)}
                          </span>
                        ) : null}
                      </dt>
                      <dd className="tabular-nums">{formatMoney(line.amount_cents)}</dd>
                    </div>
                  ))}
                  <div className="flex justify-between border-t border-ink/[0.08] pt-2 text-sm font-semibold">
                    <dt>{h("total")}</dt>
                    <dd className="tabular-nums">{formatMoney(postRentalLines.reduce((sum, line) => sum + line.amount_cents, 0))}</dd>
                  </div>
                </>
              )}
            </dl>
            {adjustable && <AdjustmentForm reservationId={id} />}
            {(reservation.pickup_method === "DELIVERY" || (reservation.pickup_method === "SELF_SERVICE" && reservation.delivery_address)) && (
              <DeliveryFeeForm
                reservationId={id}
                currentCents={reservation.line_items.find((line) => line.type === "DELIVERY")?.amount_cents ?? 0}
                editable={can(session, "reservation.edit") && ["REQUESTED", "PENDING_PAYMENT", "CONFIRMED"].includes(reservation.status)}
              />
            )}
          </section>
          </div>

          {showPayments && (
            <section id="payments" className="card p-6">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold">{t("detail.payments")}</h2>
                {!["CANCELLED", "NO_SHOW", "EXPIRED"].includes(reservation.status) && (
                  <span className="flex items-center gap-1.5">
                    <Badge tone={card?.stripe_payment_method_id ? "success" : "neutral"}>{card?.stripe_payment_method_id ? t("edit.cardOnFile") : t("edit.noCardOnFile")}</Badge>
                    <Badge tone={dueCents > 0 ? "warning" : dueCents < 0 ? "info" : "success"}>
                      {dueCents > 0 ? t("edit.due", { amount: formatMoney(dueCents) }) : dueCents < 0 ? t("edit.refundDue", { amount: formatMoney(-dueCents) }) : t("edit.settled")}
                    </Badge>
                  </span>
                )}
              </div>
              <PaymentsPanel
                reservationId={id}
                payments={((paymentRows ?? []) as PaymentRow[]).map((row) => ({ ...row, pay_url: row.checkout_url && checkoutCurrent(row.amount_cents, reservation.rate_plan === "PAY_NOW", dues.rentDueCents) ? payUrl(row.id) : null }))}
                hasSavedCard={Boolean(card?.stripe_payment_method_id)}
                closed={["CANCELLED", "EXPIRED"].includes(reservation.status)}
                canCapture={can(session, "payment.capture")}
                canRefund={can(session, "payment.refund")}
                stripeReady={stripeConfigured()}
                holdCents={reservation.security_hold_cents + (reservation.quote_snapshot?.depositCents ?? 0)}
                dueCents={reservation.status === "NO_SHOW" ? 0 : dueCents}
                extrasDueCents={reservation.status === "NO_SHOW" ? 0 : dues.extrasDueCents}
                tollPending={reservation.toll_pending}
                offlineDueCents={offlineDue}
                open={["REQUESTED", "PENDING_PAYMENT", "CONFIRMED", "ACTIVE"].includes(reservation.status)}
              />
            </section>
          )}

          {changeViews.length > 0 && (
            <section className="card p-6">
              <h2 className="mb-3 text-sm font-semibold">{t("changeRequests.title")}</h2>
              <ChangeRequestPanel requests={changeViews} />
            </section>
          )}

          {selfService && <SelfServicePanel row={selfService} canEdit={can(session, "reservation.edit")} />}
          <InspectionSummary records={inspections} correctFor={reservation.status === "ACTIVE" && can(session, "vehicle.inspect") ? id : null} />
          <ClaimPanel claims={claims} canCharge={can(session, "payment.capture")} canEdit={can(session, "reservation.edit")} canSend={can(session, "vehicle.inspect")} addTo={reservation.status === "COMPLETED" && can(session, "vehicle.inspect") ? id : null} />

          <section className="card p-6">
            <h2 className="mb-3 text-sm font-semibold">{t("detail.internalNotes")}</h2>
            <NotesForm reservationId={id} notes={reservation.internal_notes} editable={can(session, "reservation.edit")} />
          </section>
        </div>

        <div className="flex flex-col gap-5">
          {settlement && (
            <section className="card p-6">
              <h2 className="mb-3 text-sm font-semibold">{reservation.status === "NO_SHOW" ? t("detail.noShowSettlement") : t("detail.cancelSettlement")}</h2>
              <dl className="flex flex-col gap-1.5 text-[13px]">
                <div className="flex justify-between gap-4"><dt className="text-muted">{t("detail.fee")}</dt><dd className="tabular-nums">{formatMoney(settlement.feeCents ?? 0)}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted">{t("detail.refunded")}</dt><dd className="tabular-nums">{formatMoney(settlement.refundedCents ?? 0)}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted">{t("detail.charged")}</dt><dd className="tabular-nums">{formatMoney(settlement.chargedCents ?? 0)}</dd></div>
                {(settlement.uncollectedCents ?? 0) > 0 && <div className="flex justify-between gap-4 text-status-danger"><dt>{t("detail.uncollectedLabel")}</dt><dd className="tabular-nums">{formatMoney(settlement.uncollectedCents ?? 0)}</dd></div>}
                {offlineDue > 0 && <div className="flex justify-between gap-4 text-status-danger"><dt>{t("detail.offlineDueLabel")}</dt><dd className="tabular-nums">{formatMoney(offlineDue)}</dd></div>}
                {settlement.error && <p className="text-status-danger">{t.has(`errors.${settlement.error}`) ? t(`errors.${settlement.error}`) : settlement.error}</p>}
              </dl>
            </section>
          )}

          <section className="card p-6">
            <h2 className="mb-4 text-sm font-semibold">{t("detail.actions")}</h2>
            <StatusActions
              reservationId={id}
              status={reservation.status}
              canEdit={can(session, "reservation.edit")}
              canCancel={can(session, "reservation.cancel")}
              canWaive={can(session, "finance.approve")}
              undo={undo}
              fees={fees}
              primary={
                handover ? (
                  <ButtonLink href={handover.href} size="lg" className="w-full">
                    {handover.label}
                  </ButtonLink>
                ) : null
              }
              secondary={
                editableOrder || resendable ? (
                  <>
                    {editableOrder && (
                      <ButtonLink href={`/reservations/${id}/edit`} size="sm" variant="secondary">
                        {t("edit.open")}
                      </ButtonLink>
                    )}
                    {resendable && <ResendEmailButtons reservationId={id} confirmed={["CONFIRMED", "ACTIVE"].includes(reservation.status)} />}
                  </>
                ) : null
              }
            />
          </section>

          <VehicleCard
            reservationId={id}
            vehicle={reservation.vehicle ? { fleetNumber: reservation.vehicle.fleet_number, owner: ownerOf.get(reservation.vehicle.id), href: withBack(`/fleet/${reservation.vehicle.id}`, here) } : null}
            assign={assignable && options.length > 0 ? { currentId: reservation.assigned_vehicle_id, options: options.map((item) => ({ ...item, owner: ownerOf.get(item.id) })) } : null}
          />

          <section className="card p-6 text-[13px]">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">{t("form.customer")}</h2>
              {reservation.customer && (
                <ButtonLink href={withBack(`/customers/${reservation.customer.id}`, here)} size="sm" variant="secondary">
                  {t("detail.open")}
                </ButtonLink>
              )}
            </div>
            {reservation.customer && (
              <div className="mt-2">
                <p className="flex items-center gap-2 text-[15px] font-semibold">
                  {reservation.customer.full_name}
                  {reservation.customer.dnr_flag && <Badge tone="danger">DNR</Badge>}
                </p>
                <div className="mt-1 flex flex-col gap-0.5 text-charcoal">
                  {[reservation.customer.phone, reservation.customer.email, reservation.customer.wechat && `WeChat ${reservation.customer.wechat}`].filter(Boolean).map((line) => (
                    <span key={String(line)} className="break-all">
                      {line}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {(can(session, "reservation.edit") || (reservation.lead_id && can(session, "lead.view"))) && (
              <div className="mt-4 flex flex-wrap items-start gap-2">
                {can(session, "reservation.edit") && <TransferCustomer reservationId={id} />}
                {reservation.lead_id && can(session, "lead.view") && (
                  <ButtonLink href={withBack(`/leads/${reservation.lead_id}`, here)} size="sm" variant="secondary">
                    {t("detail.viewLead")}
                  </ButtonLink>
                )}
              </div>
            )}
          </section>

          {reservation.status === "ACTIVE" && reservation.assigned_vehicle_id && can(session, "vehicle.inspect") && (await teslaReady()) && (
            <section className="card p-6">
              <h2 className="mb-3 text-sm font-semibold">{h("tesla.vehicle")}</h2>
              <LocateButton reservationId={id} />
            </section>
          )}
          <section className="card p-6">
            <h2 className="mb-3 text-sm font-semibold">{t("detail.readiness")}</h2>
            <ReadinessControls
              reservationId={id}
              agreementHref={`/reservations/${id}/agreement`}
              payment={reservation.payment_state}
              verification={reservation.verification_state}
              agreement={reservation.agreement_state}
              hold={reservation.hold_state}
              editable={can(session, "reservation.edit")}
              licenseKind={reservation.customer?.license_kind ?? "US"}
              licenseKindConfirmed={Boolean(reservation.customer?.license_kind_confirmed)}
              licenseKindDeclared={reservation.license_kind_declared}
              licensePhotos={[
                ...licensePaths.map((path, index) => ({ label: licensePaths.length > 1 ? t("detail.licensePhotoN", { k: index + 1 }) : t("detail.licensePhoto"), href: proofHref(path) })),
                ...(driverPhotos ?? []).flatMap((row) => {
                  const paths = stored(row.photo_paths, row.photo_path);
                  return paths.map((path, index) => ({ label: paths.length > 1 ? t("detail.driverPhotoN", { n: row.position, k: index + 1 }) : t("detail.driverPhoto", { n: row.position }), href: proofHref(path) }));
                }),
              ]}
              insurance={{ state: protectionAllowed(reservation.protection, reservation.customer?.license_kind) ? reservation.insurance_state : "UPGRADE", proofHref: reservation.insurance_proof_path ? `/reservations/${id}/proof?path=${encodeURIComponent(reservation.insurance_proof_path)}` : null, proofLabel: proofOnsite && insuranceExtra.length ? t("detail.insurancePhotoN", { k: 1 }) : undefined }}
              insurancePhotos={insuranceExtra.map((path, index) => ({ label: t("detail.insurancePhotoN", { k: index + (proofOnsite ? 2 : 1) }), href: proofHref(path) }))}
              canChangeProtection={editableOrder}
            />
          </section>

          <section className="card p-6">
            <h2 className="text-sm font-semibold">{t("detail.activity")}</h2>
            <ShowMore className="mt-3 flex flex-col gap-2.5">
              {activity.map((event) => (
                <li key={event.id} className="text-[13px]">
                  <p className="text-[13px] text-charcoal">
                    <AuditAction action={event.action} />
                    {typeof event.metadata.to === "string" && typeof event.metadata.from === "string" && /(status_(changed|reverted)|customer_changed)$/.test(event.action) ? ` · ${event.metadata.from} → ${event.metadata.to}` : ""}
                  </p>
                  <p className="text-xs text-muted">
                    {formatFullDateTime(event.created_at)}
                    {typeof event.metadata.by === "string" ? ` · ${event.metadata.by}` : ""}
                  </p>
                </li>
              ))}
            </ShowMore>
          </section>
        </div>
      </div>
    </>
  );
}
