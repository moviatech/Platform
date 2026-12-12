import Image from "next/image";
import { getTranslations } from "next-intl/server";
import { formatFullDateTime, formatMoney } from "@/lib/utils/format";
import { FeeList } from "./HandoverForms";
import { PickupCorrect } from "./PickupCorrect";
import type { FeeLine } from "./fees";
import type { InspectionRecord } from "./queries";

export async function InspectionSummary({ records, correctFor }: { records: InspectionRecord[]; correctFor?: string | null }) {
  const [t] = await Promise.all([getTranslations("handover")]);
  const accessoryLabels: Record<string, string> = { keyCard: t("keyCard"), charger: t("charger"), childSeat: t("childSeat") };

  return (
    <>
      {records.map((record) => {
        const fees = record.charges.filter((charge): charge is FeeLine => charge.code !== "damage" && typeof charge.quantity === "number" && typeof charge.unitCents === "number");
        const damage = record.charges.find((charge) => charge.code === "damage");
        const accessories = Object.entries(record.accessories)
          .filter(([, value]) => value)
          .map(([key]) => accessoryLabels[key] ?? key);
        const rows: Array<[string, string]> = [
          [t("odometer"), String(record.odometer)],
          [t("battery"), `${record.battery_level}%`],
          [record.kind === "PICKUP" ? t("accessories") : t("returned"), accessories.join("、") || "—"],
        ];
        const waived = (record.checklist as { hold?: { waived?: boolean; note?: string | null } }).hold;
        if (waived?.waived) rows.push([t("hold"), waived.note ? `${t("holdWaived")} · ${waived.note}` : t("holdWaived")]);
        const late = (record.checklist as { late?: { minutes?: number; charged?: boolean } }).late;
        if (late?.minutes) rows.push([t("late"), `${t("lateDuration", { hours: Math.floor(late.minutes / 60), minutes: late.minutes % 60 })}${late.charged ? "" : ` · ${t("lateNotCharged")}`}`]);
        if (record.damage_notes) rows.push([t("damageNotes"), record.damage_notes]);
        if (record.renter_remarks) rows.push([t("renterRemarks"), record.renter_remarks]);
        if (damage) rows.push([t("damage"), `${formatMoney(damage.amountCents)} · ${damage.pendingConsent === false ? t("damageConsented") : t("pendingConsent")}`]);

        return (
          <section key={record.id} className="card p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">{record.kind === "PICKUP" ? t("startInspection") : t("endInspection")}</h2>
                <p className="mt-1 text-[12px] text-muted">
                  {formatFullDateTime(record.performed_at)}
                  {record.performed_by ? ` · ${record.performed_by.display_name}` : ""}
                </p>
              </div>
              {record.kind === "PICKUP" && correctFor && <PickupCorrect key={`${record.odometer}-${record.battery_level}-${record.photos.length}`} reservationId={correctFor} odometer={record.odometer} battery={record.battery_level} />}
            </div>
            <dl className="mt-3 flex flex-col gap-1.5 text-[13px]">
              {rows.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-6">
                  <dt className="shrink-0 text-muted">{label}</dt>
                  <dd className="text-right whitespace-pre-wrap">{value}</dd>
                </div>
              ))}
            </dl>
            {record.kind === "RETURN" && (
              <div className="mt-3 border-t border-ink/[0.08] pt-3">
                <FeeList lines={fees} />
              </div>
            )}
            {record.videos.length > 0 && (
              <ul className="mt-4 flex flex-wrap gap-2">
                {record.videos.map((video, index) => (
                  <li key={video.id}>
                    <a href={video.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-[12px] hairline hover:border-ink/25">
                      ▶ {t("video")} {index + 1}
                      {video.duration ? <span className="text-muted">· {video.duration}s</span> : null}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {record.photos.length > 0 && (
              <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-5">
                {record.photos.map((photo) => (
                  <a key={photo.id} href={photo.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg bg-pearl">
                    <Image src={photo.url} alt="" width={240} height={240} unoptimized className="aspect-square w-full object-cover" />
                  </a>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
