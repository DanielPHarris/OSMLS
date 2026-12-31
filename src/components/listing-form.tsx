"use client";

import Link from "next/link";
import { Message, Outcome } from "@/components/messages";
import { useActionState, useState } from "react";
import { saveListing, type FormState } from "@/app/actions";
import { notFor, questionsFor, sectionsOf } from "@/lib/entry-form";
import type { RemarksReader } from "@/lib/fair-housing";
import type { FieldDefinition } from "@/lib/listing-fields";
import type { MapConfig } from "@/lib/map-config";
import { EntrySections, FindQuestion, useOpenSections, type Choices } from "./entry-sections";

type Props = {
  listingKey: string;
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
  /** Agents of this MLS, offered when naming the buyer's agent in a sale. */
  members: readonly string[];
  /** The date the agreement ends is not asked of someone who is not shown it. The date recorded stays. */
  withoutExpiration?: boolean;
  /** Whether filing for the listing brokerage only is offered: where this MLS takes such listings, or this one is already so. */
  brokerageOnly: boolean;
  /** Who reads the remarks for fair-housing wording as they are written, where this MLS has them read. */
  fairHousing: RemarksReader | null;
};

export function ListingForm(props: Props) {
  const save = saveListing.bind(null, props.listingKey);
  const [state, action, pending] = useActionState<FormState & { tries: number }, FormData>(async (was, data) => ({ ...(await save(was, data)), tries: was.tries + 1 }), { tries: 0 });
  // A new form after each failed save, so that it shows what was typed and opens what needs attention.
  return <Questions key={state.tries} {...props} state={state} action={action} pending={pending} />;
}

function Questions({ initial, statusOptions, propertyTypes, fields, isStaffCorrection, cancelHref, mapConfig, showingChoices, members, withoutExpiration, brokerageOnly, fairHousing, state, action, pending }: Omit<Props, "listingKey"> & { state: FormState; action: (data: FormData) => void; pending: boolean }) {
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...initial, ...state.values }));
  const propertyType = values.PropertyType ?? "";
  const questions = questionsFor(fields, propertyType, false, { brokerageOnly }).filter((q) => !(withoutExpiration && q.name === "ExpirationDate"));
  const sections = sectionsOf(questions, false);
  const errors = state.errors ?? {};
  const needed = new Set(questions.filter((q) => errors[q.name] || (q.required && !values[q.name]?.trim())).map((q) => q.name));
  const open = useOpenSections(sections, needed);
  // Answers the listing has that saving it as the type now chosen would remove.
  const dropped = propertyType === initial.PropertyType ? [] : notFor(fields, propertyType, (name) => !!initial[name]);

  return (
    // Nothing can be changed while it is being saved: it would be lost, and the page would say "saved".
    <form action={action} className="space-y-6" noValidate inert={pending}>
      {/* What is wrong with each field is said at the field. */}
      <Outcome state={state} shown={Object.keys(errors)} />
      {/* How the seller's instructions stood when this form was opened. A save that would change either is taken only if they still stand so. */}
      <input type="hidden" name="OsmlsSeenByWas" value={initial.OsmlsSeenBy ?? ""} />
      <input type="hidden" name="InternetAddressDisplayYNWas" value={initial.InternetAddressDisplayYN ?? ""} />
      <FindQuestion sections={sections} goTo={open.goTo} />
      <EntrySections
        sections={sections}
        values={values}
        onChange={(changes) => setValues((now) => ({ ...now, ...changes }))}
        errors={errors}
        needed={needed}
        choices={{ statuses: statusOptions, propertyTypes, members, ...showingChoices }}
        mapConfig={mapConfig}
        open={open}
        fairHousing={fairHousing}
        aboutType={
          dropped.length > 0 && (
            <Message tone="attention" testId="dropped-answers">
              These do not apply to {propertyType} and will be removed when you save: {dropped.join(", ")}.
            </Message>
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

      <div className="actions">
        <Link href={cancelHref} className="btn-secondary">
          Cancel
        </Link>
        <button className="btn" disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
