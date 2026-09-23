import { SubmitButton } from "@/components/ui/SubmitButton";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/Badge";
import { BackLink, safeBack, withBack } from "@/components/ops/BackLink";
import { AuditAction } from "@/components/ops/AuditAction";
import { PageHeader } from "@/components/ops/PageHeader";
import { ShowMore } from "@/components/ops/ShowMore";
import { zonedParts } from "@/features/booking/time";
import { removeBlock } from "@/features/fleet/actions";
import { BlockForm } from "@/features/fleet/BlockForm";
import { MediaForm } from "@/features/fleet/MediaForm";
import { flawSlot, slotsFor } from "@/features/fleet/photo-slots";
import { listClassPhotos, listVehiclePhotos } from "@/features/fleet/photos";
import { PhotoSlots } from "@/features/fleet/PhotoSlots";
import { firstReading, getVehicle, listBlocks, listClassOptions, listLocationOptions, listServiceLogs, listVehicleTrips } from "@/features/fleet/queries";
import { removeServiceLog } from "@/features/fleet/service-actions";
import { ServiceLogForm } from "@/features/fleet/ServiceLogForm";
import { listVehicleMedia } from "@/features/portal/garage";
import { DeleteVehicleButton } from "@/features/fleet/DeleteVehicleButton";
import { VehicleForm } from "@/features/fleet/VehicleForm";
import { InvestorVehiclePanel, preloadInvestorPanel } from "@/features/investor/InvestorVehiclePanel";
import { listEntityAudit } from "@/features/leads/queries";
import { can, requirePagePermission } from "@/lib/auth/staff";
import { allowsLocation } from "@/lib/auth/scope";
import { formatDateTime, formatFullDateTime, formatMoney } from "@/lib/utils/format";

export const metadata: Metadata = { title: "Vehicle" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function VehiclePage({ params, searchParams }: Props) {
  const session = await requirePagePermission("vehicle.view");
  const { id } = await params;
  const { back } = await searchParams;
  if (!uuid.test(id)) notFound();
  if (can(session, "investor.view")) preloadInvestorPanel(id);
  const early = Promise.all([
    getTranslations("fleet"),
    getTranslations("common"),
    getLocale(),
    listClassOptions(),
    listLocationOptions().then((rows) => rows.filter((location) => allowsLocation(session, location.id))),
    listBlocks(id),
    listVehicleTrips([id]),
    listEntityAudit("vehicle", id),
    listVehicleMedia([id], { baseline: false }),
    listServiceLogs(id),
    listVehiclePhotos(id),
    firstReading(id),
  ]);
  early.catch(() => null);
  const vehicle = await getVehicle(id);
  if (!vehicle) notFound();

  const [[t, common, locale, classes, locations, blocks, trips, activity, media, serviceLogs, photos, initial], library] = await Promise.all([early, listClassPhotos(vehicle.vehicle_class ? [vehicle.vehicle_class] : [])]);
  const ownImages = photos.some((photo) => photo.visibility === "CUSTOMER" && photo.slot !== flawSlot) || (media[id] ?? []).some((item) => item.kind === "IMAGE");
  const sampled = !ownImages && Boolean(vehicle.vehicle_class && library[vehicle.vehicle_class.id]?.length);
  const editable = can(session, "vehicle.edit");
  const today = zonedParts(new Date(), "America/Los_Angeles").date;

  return (
    <>
      <BackLink href={safeBack(back, "/fleet")} />
      <PageHeader
        eyebrow={[vehicle.vehicle_class, vehicle.location].filter(Boolean).map((item) => (locale === "zh" ? (item?.name_zh ?? item?.name) : item?.name)).join(" · ")}
        title={vehicle.fleet_number}
        actions={vehicle.is_placeholder ? <Badge tone="warning">{t("placeholderTag")}</Badge> : undefined}
      />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex flex-col gap-5">
          <section className="card p-6">
            <VehicleForm vehicle={vehicle} classes={classes} locations={locations} editable={editable} shareable={session.locationIds === null} initial={initial} />
          </section>
          <section className="card p-6">
            <PhotoSlots owner={{ kind: "vehicle", id }} slots={slotsFor(vehicle.vehicle_class)} photos={photos} editable={editable || can(session, "vehicle.inspect") || can(session, "prep.manage")} notice={sampled ? t("library.inUse") : undefined} video={{ url: vehicle.video_url, editable }} />
          </section>
          <section className="card p-6">
            <MediaForm vehicleId={id} media={media[id] ?? []} editable={editable} />
          </section>
          {editable && session.locationIds === null && <DeleteVehicleButton id={id} />}
        </div>
        <div className="flex flex-col gap-5">
          {can(session, "investor.view") && <InvestorVehiclePanel vehicleId={id} manage={can(session, "investor.manage")} />}
          <section className="card p-6">
            <h2 className="text-sm font-semibold">{t("trips")}</h2>
            {(trips[id] ?? []).length === 0 ? (
              <p className="mt-3 text-[13px] text-muted">{common("empty")}</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-2.5">
                {(trips[id] ?? []).map((trip) => (
                  <li key={trip.id}>
                    <Link href={withBack(`/reservations/${trip.id}`, `/fleet/${id}`)} className="block rounded-xl border border-ink/[0.07] px-3.5 py-2.5 text-[13px] hover:border-gold/50">
                      <span className="font-medium">{trip.number}</span>
                      <span className="text-muted"> · {trip.customer?.full_name}</span>
                      <span className="mt-0.5 block text-xs text-muted">
                        {formatDateTime(trip.pickup_at)} → {formatDateTime(trip.return_at)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card p-6">
            <h2 className="text-sm font-semibold">{t("blocks.title")}</h2>
            {blocks.length > 0 && (
              <ul className="mt-3 flex flex-col gap-2">
                {blocks.map((block) => (
                  <li key={block.id} className="flex items-center justify-between gap-3 rounded-xl bg-status-limited/[0.08] px-3.5 py-2.5 text-[13px]">
                    <span className="min-w-0">
                      <span className="font-medium">{t(`blockType.${block.type}`)}</span>
                      {block.reason ? <span className="text-muted"> · {block.reason}</span> : null}
                      <span className="block text-xs text-muted">
                        {formatDateTime(block.starts_at)} → {formatDateTime(block.ends_at)}
                      </span>
                    </span>
                    {editable && (
                      <form action={removeBlock}>
                        <input type="hidden" name="blockId" value={block.id} />
                        <input type="hidden" name="vehicleId" value={id} />
                        <SubmitButton className="shrink-0 rounded-pill px-2.5 py-1 text-xs text-status-danger hover:bg-status-danger/10">
                          {t("blocks.remove")}
                        </SubmitButton>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editable && (
              <div className="mt-4 border-t border-ink/[0.07] pt-4">
                <BlockForm vehicleId={id} today={today} />
              </div>
            )}
          </section>
          <section className="card p-6">
            <h2 className="text-sm font-semibold">{t("service.title")}</h2>
            {serviceLogs.length > 0 && (
              <ul className="mt-3 flex flex-col gap-2">
                {serviceLogs.map((log) => (
                  <li key={log.id} className="flex items-center justify-between gap-3 rounded-xl bg-pearl px-3.5 py-2.5 text-[13px]">
                    <span className="min-w-0">
                      <span className="font-medium">{t(`service.kinds.${log.kind}`)}</span>
                      <span className="text-muted"> · {log.performed_on}</span>
                      {log.cost_cents > 0 ? <span className="text-muted"> · {formatMoney(log.cost_cents)}</span> : null}
                      {log.vendor ? <span className="text-muted"> · {log.vendor}</span> : null}
                      {log.odometer !== null ? <span className="text-muted"> · {log.odometer} mi</span> : null}
                      {log.notes ? <span className="block text-xs text-muted">{log.notes}</span> : null}
                    </span>
                    {editable && (
                      <form action={removeServiceLog}>
                        <input type="hidden" name="logId" value={log.id} />
                        <input type="hidden" name="vehicleId" value={id} />
                        <SubmitButton className="shrink-0 rounded-pill px-2.5 py-1 text-xs text-status-danger hover:bg-status-danger/10">
                          {t("blocks.remove")}
                        </SubmitButton>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editable && (
              <div className="mt-4 border-t border-ink/[0.07] pt-4">
                <ServiceLogForm vehicleId={id} today={today} />
              </div>
            )}
          </section>
          <section className="card p-6">
            <h2 className="text-sm font-semibold">{t("activity")}</h2>
            {activity.length === 0 ? (
              <p className="mt-3 text-[13px] text-muted">{common("empty")}</p>
            ) : (
              <ShowMore className="mt-3 flex flex-col gap-2.5">
                {activity.map((event) => (
                  <li key={event.id} className="text-[13px]">
                    <p className="text-[13px] text-charcoal">
                      <AuditAction action={event.action} />
                    </p>
                    <p className="text-xs text-muted">
                      {formatFullDateTime(event.created_at)}
                      {typeof event.metadata.by === "string" ? ` · ${event.metadata.by}` : ""}
                    </p>
                  </li>
                ))}
              </ShowMore>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
