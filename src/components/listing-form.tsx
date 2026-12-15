"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { saveListing, type FormState } from "@/app/actions";
import type { FieldDefinition } from "@/lib/listing-fields";
import { hasRooms } from "@/lib/rules/local";
import type { MapConfig } from "@/lib/map-config";
import { LocationPicker } from "./location-picker";

type Props = {
  listingKey: string | null;
  initial: Record<string, string>;
  statusOptions: readonly string[];
  propertyTypes: readonly string[];
  /** Described fields in use, for every property type. The form asks those that apply to the type chosen. */
  fields: readonly FieldDefinition[];
  /** MLS staff edits are corrections and must carry a reason. */
  isStaffCorrection: boolean;
  cancelHref: string;
  mapConfig: MapConfig;
  showingChoices: { requirements: readonly string[]; contactTypes: readonly string[]; lockBoxTypes: readonly string[] };
};

export function ListingForm({ listingKey, initial, statusOptions, propertyTypes, fields, isStaffCorrection, cancelHref, mapConfig, showingChoices }: Props) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveListing.bind(null, listingKey), {});
  const [propertyType, setPropertyType] = useState(initial.PropertyType ?? "");
  const applies = (f: FieldDefinition, type: string) => (f.propertyTypes as string[]).includes(type);
  const asked = fields.filter((f) => applies(f, propertyType));
  // Answers the listing has that saving it as the type now chosen would remove.
  const dropped = [
    ...(initial.BedroomsTotal && hasRooms(initial.PropertyType) && !hasRooms(propertyType) ? ["Bedrooms", "Bathrooms"] : []),
    ...fields.filter((f) => initial[f.name] && applies(f, initial.PropertyType) && !applies(f, propertyType)).map((f) => f.label),
  ];
  const value = (name: string) => state.values?.[name] ?? initial[name] ?? "";
  const error = (name: string) =>
    state.errors?.[name] ? (
      <p className="error" id={`${name}-error`}>
        {state.errors[name]}
      </p>
    ) : null;

  const input = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <label className="label">
      {label}
      {props.required && <span className="text-red-700"> *</span>}
      <input
        name={name}
        defaultValue={value(name)}
        aria-invalid={!!state.errors?.[name]}
        aria-describedby={state.errors?.[name] ? `${name}-error` : undefined}
        className="field"
        {...props}
      />
      {hint && <span className="mt-1 block text-xs font-normal text-muted">{hint}</span>}
      {error(name)}
    </label>
  );

  const select = (name: string, label: string, options: readonly string[], onChange?: (value: string) => void) => (
    <label className="label">
      {label}
      <span className="text-red-700"> *</span>
      <select name={name} defaultValue={value(name)} className="field" required onChange={onChange && ((e) => onChange(e.target.value))}>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
      {error(name)}
    </label>
  );

  const choices = (name: string, label: string, options: readonly string[]) => {
    const chosen = value(name).split("|");
    return (
      <fieldset className="sm:col-span-6">
        <legend className="label">{label}</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {options.map((o) => (
            <label key={o} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" name={name} value={o} defaultChecked={chosen.includes(o)} />
              {o}
            </label>
          ))}
        </div>
        {error(name)}
      </fieldset>
    );
  };

  const described = (f: FieldDefinition) => {
    if (f.kind === "number" || f.kind === "amount")
      return <div key={f.name}>{input(f.name, f.label, { inputMode: f.increment === 1 ? "numeric" : "decimal" })}</div>;
    const options = f.kind === "boolean" ? [["yes", "Yes"], ["no", "No"]] : f.choices.map((c) => [c, c]);
    return (
      <label key={f.name} className="label">
        {f.label}
        <select
          name={f.name}
          defaultValue={value(f.name)}
          className="field"
          aria-invalid={!!state.errors?.[f.name]}
          aria-describedby={state.errors?.[f.name] ? `${f.name}-error` : undefined}
        >
          <option value="">Not answered</option>
          {options.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        {error(f.name)}
      </label>
    );
  };

  return (
    // The key remounts the form after a failed save so fields show what was typed.
    <form action={action} key={JSON.stringify(state.values ?? {})} className="space-y-6" noValidate>
      {state.message && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
          {state.message}
        </p>
      )}

      <fieldset className="card grid gap-4 sm:grid-cols-3">
        <legend className="px-1 text-sm font-semibold">Listing</legend>
        {select("StandardStatus", "Status", statusOptions)}
        {select("PropertyType", "Property type", propertyTypes, setPropertyType)}
        {input("ListPrice", "List price", { required: true, inputMode: "decimal" })}
        {input("ListingContractDate", "Listing contract date", { required: true, type: "date" })}
        {input("ClosePrice", "Close price", { inputMode: "decimal" }, "Only for closed listings.")}
        {input("CloseDate", "Close date", { type: "date" }, "Only for closed listings.")}
      </fieldset>

      <fieldset className="card grid gap-4 sm:grid-cols-6">
        <legend className="px-1 text-sm font-semibold">Address</legend>
        <div className="sm:col-span-1">{input("StreetNumber", "Street number", { required: true })}</div>
        <div className="sm:col-span-4">{input("StreetName", "Street name", { required: true })}</div>
        <div className="sm:col-span-1">{input("UnitNumber", "Unit")}</div>
        <div className="sm:col-span-3">{input("City", "City", { required: true })}</div>
        <div className="sm:col-span-1">{input("StateOrProvince", "State", { required: true, maxLength: 2 })}</div>
        <div className="sm:col-span-2">{input("PostalCode", "ZIP code", { required: true })}</div>
        <div className="sm:col-span-3">{input("CountyOrParish", "County", { maxLength: 80 })}</div>
        <div className="sm:col-span-3">
          {input(
            "ParcelNumber",
            "Parcel number",
            { maxLength: 50 },
            "With the county, this is how a relisting of the same property is recognised.",
          )}
        </div>
      </fieldset>

      <fieldset className="card grid gap-4 sm:grid-cols-5">
        <legend className="px-1 text-sm font-semibold">Property</legend>
        {hasRooms(propertyType) && (
          <>
            {input("BedroomsTotal", "Bedrooms", { required: true, inputMode: "numeric" })}
            {input("BathroomsTotalInteger", "Bathrooms", { required: true, inputMode: "numeric" }, "All of them, of every size.")}
          </>
        )}
        {input("LivingArea", "Living area (sq ft)", { inputMode: "numeric" })}
        {input("LotSizeAcres", "Lot size (acres)", { inputMode: "decimal" })}
        {input("YearBuilt", "Year built", { inputMode: "numeric" })}
        <label className="label sm:col-span-5">
          Public remarks
          <textarea name="PublicRemarks" rows={4} defaultValue={value("PublicRemarks")} className="field" />
          {error("PublicRemarks")}
        </label>
      </fieldset>

      {(asked.length > 0 || dropped.length > 0) && (
        <fieldset className="card space-y-4" data-testid="described-fields">
          <legend className="px-1 text-sm font-semibold">More about the property</legend>
          {asked.length > 0 && (
            <>
              <p className="text-sm text-muted">
                Leave a question blank if you do not know. Blank is recorded as not answered, never as zero or no.
              </p>
              <div className="grid gap-4 sm:grid-cols-4">{asked.map(described)}</div>
            </>
          )}
          {dropped.length > 0 && (
            <p role="status" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900" data-testid="dropped-answers">
              These do not apply to {propertyType} and will be removed when you save: {dropped.join(", ")}.
            </p>
          )}
        </fieldset>
      )}

      <fieldset className="card grid gap-4 sm:grid-cols-6">
        <legend className="px-1 text-sm font-semibold">Showing instructions</legend>
        <p className="text-sm text-muted sm:col-span-6">
          Seen by other MLS members while the listing is on the market, and only by the listing office and MLS
          staff once it is closed, canceled, or expired.{" "}
          <strong className="text-amber-900">
            Do not enter lockbox combinations or gate codes here. OSMLS does not store entry codes.
          </strong>
        </p>
        <label className="label sm:col-span-6">
          Showing instructions
          <textarea
            name="ShowingInstructions"
            rows={3}
            maxLength={4000}
            defaultValue={value("ShowingInstructions")}
            className="field"
          />
          {error("ShowingInstructions")}
        </label>
        {choices("ShowingRequirements", "Showing requirements", showingChoices.requirements)}
        <div className="sm:col-span-3">{input("ShowingContactName", "Showing contact name", { maxLength: 40 })}</div>
        <div className="sm:col-span-3">{input("ShowingContactPhone", "Showing contact phone", { maxLength: 16 })}</div>
        {choices("ShowingContactType", "Showing contact is the", showingChoices.contactTypes)}
        {choices("LockBoxType", "Lockbox type", showingChoices.lockBoxTypes)}
        <div className="sm:col-span-6">{input("LockBoxLocation", "Lockbox location", { maxLength: 255 })}</div>
      </fieldset>

      <LocationPicker
        config={mapConfig}
        initialLatitude={value("Latitude")}
        initialLongitude={value("Longitude")}
        errors={{ Latitude: state.errors?.Latitude, Longitude: state.errors?.Longitude }}
      />

      {isStaffCorrection && (
        <fieldset className="card border-amber-300 bg-amber-50">
          <legend className="px-1 text-sm font-semibold">Staff correction</legend>
          <label className="label">
            Reason for this correction<span className="text-red-700"> *</span>
            <textarea name="correctionReason" rows={2} defaultValue={value("correctionReason")} className="field" />
            <span className="mt-1 block text-xs font-normal text-muted">
              Recorded permanently in the listing history with your name.
            </span>
            {error("correctionReason")}
          </label>
        </fieldset>
      )}

      <div className="flex gap-3">
        <button className="btn" disabled={pending}>
          {pending ? "Saving…" : listingKey ? "Save changes" : "Create listing"}
        </button>
        <Link href={cancelHref} className="btn-secondary">
          Cancel
        </Link>
      </div>
    </form>
  );
}
