"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { saveListing, type FormState } from "@/app/actions";
import { notFor, questionsFor, sectionsOf } from "@/lib/entry-form";
import type { FieldDefinition } from "@/lib/listing-fields";
import type { MapConfig } from "@/lib/map-config";
import { EntrySections, FindQuestion, useOpenSections, type Choices } from "./entry-sections";

type Props = {
  listingKey: string | null;
  initial: Record<string, string>;
  statusOptions: readonly string[];
  propertyTypes: readonly string[];
  /** Every described field. The form asks those in use that apply to the type chosen. */
  fields: readonly FieldDefinition[];
  /** MLS staff edits are corrections and must carry a reason. */
  isStaffCorrection: boolean;
  cancelHref: string;
  mapConfig: MapConfig;
  showingChoices: Pick<Choices, "requirements" | "contactTypes" | "lockBoxTypes">;
};

export function ListingForm(props: Props) {
  const save = saveListing.bind(null, props.listingKey);
  const [state, action, pending] = useActionState<FormState & { tries: number }, FormData>(async (was, data) => ({ ...(await save(was, data)), tries: was.tries + 1 }), { tries: 0 });
  // A new form after each failed save, so that it shows what was typed and opens what needs attention.
  return <Questions key={state.tries} {...props} state={state} action={action} pending={pending} />;
}

function Questions({ listingKey, initial, statusOptions, propertyTypes, fields, isStaffCorrection, cancelHref, mapConfig, showingChoices, state, action, pending }: Props & { state: FormState; action: (data: FormData) => void; pending: boolean }) {
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...initial, ...state.values }));
  const propertyType = values.PropertyType ?? "";
  const questions = questionsFor(fields, propertyType, false);
  const sections = sectionsOf(questions, false);
  const errors = state.errors ?? {};
  const needed = new Set(questions.filter((q) => errors[q.name] || (q.required && !values[q.name]?.trim())).map((q) => q.name));
  const open = useOpenSections(sections, needed);
  // Answers the listing has that saving it as the type now chosen would remove.
  const dropped = propertyType === initial.PropertyType ? [] : notFor(fields, propertyType, (name) => !!initial[name]);

  return (
    <form action={action} className="space-y-6" noValidate>
      {state.message && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
          {state.message}
        </p>
      )}
      <FindQuestion sections={sections} goTo={open.goTo} />
      <EntrySections
        sections={sections}
        values={values}
        onChange={(changes) => setValues((now) => ({ ...now, ...changes }))}
        errors={errors}
        needed={needed}
        choices={{ statuses: statusOptions, propertyTypes, ...showingChoices }}
        mapConfig={mapConfig}
        open={open}
        aboutType={
          dropped.length > 0 && (
            <p role="status" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900" data-testid="dropped-answers">
              These do not apply to {propertyType} and will be removed when you save: {dropped.join(", ")}.
            </p>
          )
        }
      />

      {isStaffCorrection && (
        <fieldset className="card border-amber-300 bg-amber-50">
          <legend className="px-1 text-sm font-semibold">Staff correction</legend>
          <label className="label">
            Reason for this correction<span className="text-red-700"> *</span>
            <textarea name="correctionReason" rows={2} defaultValue={state.values?.correctionReason} className="field" />
            <span className="mt-1 block text-xs font-normal text-muted">
              Recorded permanently in the listing history with your name.
            </span>
            {errors.correctionReason && <p className="error">{errors.correctionReason}</p>}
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
