"use client";

import { useActionState, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { FieldWrap, Input, Select, Textarea } from "@/components/ui/Field";
import { TeslaReadButton } from "@/features/tesla/TeslaReadButton";
import { saveVehicle, type FleetFormState } from "./actions";
import { cleanStates, insuranceCovers, sharedStores, vehicleConditions, type ClassOption, type LocationOption, type VehicleRow } from "./types";

export type VehiclePreset = { vin: string; fleetNumber: string; year: number | null; classId: string | null; odometer: number | null; battery: number | null; color: string | null; tesla: boolean };

type Props = { vehicle?: VehicleRow; classes: ClassOption[]; locations: LocationOption[]; editable: boolean; shareable?: boolean; preset?: VehiclePreset; initial?: { reading: number; readAt: string } | null };

export function VehicleForm({ vehicle, classes, locations, editable, shareable, preset, initial }: Props) {
  const t = useTranslations("fleet");
  const common = useTranslations("common");
  const locale = useLocale();
  const [state, action, pending] = useActionState<FleetFormState, FormData>(saveVehicle, {});
  const [openedAt, setOpenedAt] = useState<FleetFormState | null>(vehicle ? null : state);
  const formRef = useRef<HTMLFormElement>(null);
  const editing = editable && (!vehicle || (openedAt !== null && (openedAt === state || !state.ok)));
  const firstHome = vehicle?.location_id ?? locations.find((item) => item.active)?.id ?? locations[0]?.id ?? "";
  const [home, setHome] = useState(firstHome);
  const listed = vehicle ? sharedStores(vehicle) : [];
  const stores = locations.filter((item) => item.id !== home && (item.active || listed.includes(item.id)));
  const cancel = () => {
    formRef.current?.reset();
    setHome(firstHome);
    setOpenedAt(null);
  };

  return (
    <form ref={formRef} action={action} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={vehicle?.id ?? ""} />
      {vehicle && editable && (
        <div className="flex items-center justify-between gap-3 sm:col-span-2">
          <h2 className="text-sm font-semibold">{t("info")}</h2>
          {editing ? (
            <Button type="button" size="sm" variant="ghost" onClick={cancel} disabled={pending}>
              {common("cancel")}
            </Button>
          ) : (
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpenedAt(state)}>
              {common("edit")}
            </Button>
          )}
        </div>
      )}
      {!vehicle && preset?.tesla && (
        <div className="sm:col-span-2">
          <TeslaReadButton vin={preset.vin} />
        </div>
      )}
      <FieldWrap label={t("fields.fleetNumber")} htmlFor="fleetNumber">
        <Input id="fleetNumber" name="fleetNumber" defaultValue={vehicle?.fleet_number ?? preset?.fleetNumber ?? ""} required maxLength={20} disabled={!editing} />
      </FieldWrap>
      <FieldWrap label={t("fields.class")} htmlFor="classId">
        <Select id="classId" name="classId" defaultValue={vehicle?.class_id ?? preset?.classId ?? classes[0]?.id} disabled={!editing}>
          {classes.map((item) => (
            <option key={item.id} value={item.id}>
              {locale === "zh" ? (item.name_zh ?? item.name) : item.name}
              {item.model_year ? ` · ${item.model_year}` : ""}
            </option>
          ))}
        </Select>
      </FieldWrap>
      <FieldWrap label={t("fields.location")} htmlFor="locationId">
        <Select id="locationId" name="locationId" defaultValue={home} onChange={(event) => setHome(event.target.value)} disabled={!editing}>
          {locations.filter((item) => item.active || item.id === vehicle?.location_id).map((item) => (
            <option key={item.id} value={item.id}>
              {locale === "zh" ? (item.name_zh ?? item.name) : item.name}
            </option>
          ))}
        </Select>
      </FieldWrap>
      {shareable && stores.length > 0 && (
        <fieldset className="flex flex-col gap-2 sm:col-span-2">
          <legend className="mb-1.5 text-[13px] font-medium text-charcoal">{t("fields.pickupStores")}</legend>
          <input type="hidden" name="pickupStores" value="1" disabled={!editing} />
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {stores.map((item) => (
              <label key={item.id} className="flex items-center gap-2 text-[13px] text-charcoal">
                <input type="checkbox" name="pickupLocationIds" value={item.id} defaultChecked={listed.includes(item.id)} disabled={!editing} className="size-4 accent-[#b58b4b]" />
                {locale === "zh" ? (item.name_zh ?? item.name) : item.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <FieldWrap label={t("fields.condition")} htmlFor="condition">
        <Select id="condition" name="condition" defaultValue={vehicle?.condition ?? "IN_SERVICE"} disabled={!editing}>
          {vehicleConditions.map((item) => (
            <option key={item} value={item}>
              {t(`condition.${item}`)}
            </option>
          ))}
        </Select>
      </FieldWrap>
      <FieldWrap label={t("fields.insuranceCover")} htmlFor="insuranceCover">
        <Select id="insuranceCover" name="insuranceCover" defaultValue={vehicle?.insurance_cover ?? "COMPANY"} disabled={!editing}>
          {insuranceCovers.map((item) => (
            <option key={item} value={item}>
              {t(`cover.${item}`)}
            </option>
          ))}
        </Select>
      </FieldWrap>
      <FieldWrap label={t("fields.cleanState")} htmlFor="cleanState">
        <Select id="cleanState" name="cleanState" defaultValue={vehicle?.clean_state ?? "READY"} disabled={!editing}>
          {cleanStates.map((item) => (
            <option key={item} value={item}>
              {t(`clean.${item}`)}
            </option>
          ))}
        </Select>
      </FieldWrap>
      <FieldWrap label={t("fields.battery")} htmlFor="batteryLevel">
        <Input id="batteryLevel" name="batteryLevel" type="number" min={0} max={100} defaultValue={vehicle?.battery_level ?? preset?.battery ?? ""} disabled={!editing} />
      </FieldWrap>
      {vehicle && initial && (
        <FieldWrap label={t("fields.initialOdometer")} htmlFor="initialOdometer">
          <Input id="initialOdometer" value={`${initial.reading.toLocaleString("en-US")} · ${initial.readAt.slice(0, 10)}`} readOnly disabled />
        </FieldWrap>
      )}
      <FieldWrap label={vehicle ? t("fields.currentOdometer") : t("fields.odometer")} htmlFor="odometer">
        <Input id="odometer" name="odometer" type="number" min={0} defaultValue={vehicle?.odometer ?? preset?.odometer ?? ""} disabled={!editing} />
      </FieldWrap>
      <FieldWrap label="VIN" htmlFor="vin">
        <Input id="vin" name="vin" defaultValue={vehicle?.vin ?? preset?.vin ?? ""} maxLength={17} disabled={!editing} />
      </FieldWrap>
      <FieldWrap label={t("fields.plate")} htmlFor="licensePlate">
        <Input id="licensePlate" name="licensePlate" defaultValue={vehicle?.license_plate ?? ""} maxLength={12} disabled={!editing} />
      </FieldWrap>
      <FieldWrap label={t("fields.year")} htmlFor="year">
        <Input id="year" name="year" type="number" min={2015} max={2035} defaultValue={vehicle?.year ?? preset?.year ?? ""} disabled={!editing} />
      </FieldWrap>
      <FieldWrap label={t("fields.color")} htmlFor="exteriorColor">
        <Input id="exteriorColor" name="exteriorColor" defaultValue={vehicle?.exterior_color ?? preset?.color ?? ""} maxLength={40} disabled={!editing} />
      </FieldWrap>
      <FieldWrap label={t("fields.notes")} htmlFor="notes" className="sm:col-span-2">
        <Textarea id="notes" name="notes" defaultValue={vehicle?.notes ?? ""} maxLength={2000} disabled={!editing} />
      </FieldWrap>
      <label className="flex items-center gap-2.5 text-[13px] text-charcoal sm:col-span-2">
        <input type="checkbox" name="isPlaceholder" defaultChecked={vehicle?.is_placeholder ?? false} disabled={!editing} className="size-4 accent-[#b58b4b]" />
        {t("fields.placeholder")}
      </label>
      {editing && (
        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={pending}>
            {common("save")}
          </Button>
          {state.error && (
            <span className="text-[13px] text-status-danger" role="alert">
              {t(`errors.${state.error}`)}
            </span>
          )}
        </div>
      )}
    </form>
  );
}
