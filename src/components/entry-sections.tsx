"use client";

import { useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ADDRESS, PHOTOS, PROPERTY, REMARKS, SHOWING, UNSORTED, type EntryField } from "@/lib/entry-form";
import { MULTI_VALUE_SEPARATOR } from "@/lib/lookups";
import type { MapConfig } from "@/lib/map-config";
import type { RemarksReader } from "@/lib/fair-housing";
import { FAIR_HOUSING_ADVICE, FairHousingReminders, aiReadingNotice } from "./fair-housing-reminders";
import { LocationPicker } from "./location-picker";

export type Choices = { statuses?: readonly string[]; propertyTypes: readonly string[]; requirements: readonly string[]; contactTypes: readonly string[]; lockBoxTypes: readonly string[]; /** Agents of this MLS, each as "Name, Office (member ID)". */ members?: readonly string[] };

type Section = { name: string; questions: EntryField[] };
type Props = {
  sections: Section[];
  values: Record<string, string>;
  onChange: (changes: Record<string, string>) => void;
  /** What is wrong, by question. */
  errors: Record<string, string>;
  /** Questions that have to be gone back to. Each section says how many it has. */
  needed: ReadonlySet<string>;
  choices: Choices;
  mapConfig: MapConfig;
  /** Said under the property type: answers that it makes no longer asked for. */
  aboutType?: ReactNode;
  photos?: { count: number; content: ReactNode };
  open: OpenSections;
  /** Who reads the remarks for fair-housing wording as they are written, where this MLS has them read. */
  fairHousing?: RemarksReader | null;
};

/** Forms longer than this open folded, but for the sections with something to do. */
const LONG_FORM = 60;
const SPAN = { 1: "sm:col-span-1", 2: "sm:col-span-2", 3: "col-span-2 sm:col-span-3", 4: "col-span-2 sm:col-span-4", 6: "col-span-2 sm:col-span-6" } as const;
const NOTES: Readonly<Record<string, ReactNode>> = {
  [UNSORTED]: "Leave a question blank if you do not know. Blank is recorded as not answered, never as zero or no.",
  [SHOWING]: (
    <>
      Seen by other MLS members while the listing is on the market, and only by the listing office and MLS staff once it is closed, canceled, or expired.{" "}
      <strong className="text-amber-900">Do not enter lockbox combinations or gate codes here. OSMLS does not store entry codes.</strong>
    </>
  ),
};

const questionId = (name: string) => `question-${name}`;
export type OpenSections = { isOpen: (section: string) => boolean; set: (changes: Record<string, boolean>) => void; goTo: (question: EntryField) => void; goToSection: (section: string) => void };

/** Which sections are open. Each starts as it should and then stays as it is left: finishing the last answer in one does not fold it away. */
export function useOpenSections(sections: Section[], needed: ReadonlySet<string>): OpenSections {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const unseen = sections.filter((s) => !Object.hasOwn(open, s.name));
  if (unseen.length > 0) {
    const long = sections.reduce((n, s) => n + s.questions.length, 0) > LONG_FORM;
    setOpen({ ...open, ...Object.fromEntries(unseen.map((s) => [s.name, !long || s.name === PHOTOS || s.questions.some((q) => needed.has(q.name))])) });
  }
  const set = (changes: Record<string, boolean>) => setOpen((now) => ({ ...now, ...changes }));
  return {
    isOpen: (section) => open[section] ?? true,
    set,
    goToSection: (section) => {
      flushSync(() => set({ [section]: true }));
      document.querySelector(`[data-section="${section}"]`)?.scrollIntoView({ block: "center" });
    },
    goTo: (question) => {
      // Open first: what is folded away cannot be gone to.
      flushSync(() => set({ [question.section]: true }));
      const found = document.getElementById(questionId(question.name));
      found?.scrollIntoView({ block: "center" });
      found?.focus({ preventScroll: true });
    },
  };
}

/** Finds a question by its words. */
export function FindQuestion({ sections, goTo }: { sections: Section[]; goTo: OpenSections["goTo"] }) {
  const [words, setWords] = useState("");
  const questions = sections.flatMap((s) => s.questions);
  const asked = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = asked.length ? questions.filter((q) => asked.every((w) => q.label.toLowerCase().split(/[^a-z0-9]+/).some((x) => x.startsWith(w)))).slice(0, 12) : [];
  return (
    <div className="relative">
      <input type="search" value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setWords("")} placeholder="Find a question, such as garage" aria-label="Find a question" autoComplete="off" className="field !mt-0 max-sm:text-base" />
      {asked.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-30 mt-1 max-h-[50vh] overflow-auto rounded-md border border-line bg-white p-2 shadow-xl" data-testid="found-questions">
          {found.length === 0 && <li className="p-2 text-sm text-muted">No question has those words.</li>}
          {found.map((q) => (
            <li key={q.name}>
              <button
                type="button"
                className="w-full rounded px-2 py-2 text-left text-sm hover:bg-tint"
                onClick={() => {
                  setWords("");
                  goTo(q);
                }}
              >
                <span className="font-medium text-brand">{q.label}</span> <span className="text-muted">{q.section}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The questions of a listing or a draft, on one page, in sections that fold. */
export function EntrySections({ sections, values, onChange, errors, needed, choices, mapConfig, aboutType, photos, open, fairHousing = null }: Props) {
  // A question that always has an answer shows what it is until someone says otherwise.
  const always: Record<string, string | undefined> = Object.fromEntries(sections.flatMap((s) => s.questions).map((q) => [q.name, q.always]));
  const value = (name: string) => values[name] || always[name] || "";
  const set = (name: string, to: string) => onChange({ [name]: to });

  const question = (q: EntryField) => {
    const error = errors[q.name];
    const shared = { id: questionId(q.name), "aria-invalid": !!error, "aria-describedby": error ? `${q.name}-error` : undefined };
    const after = (
      <>
        {q.hint && <span className="mt-1 block text-xs font-normal text-muted">{q.hint}</span>}
        {error && (
          <span className="error block font-normal" id={`${q.name}-error`}>
            {error}
          </span>
        )}
      </>
    );
    const star = q.required && <span className="text-red-700"> *</span>;
    let content: ReactNode;
    if (q.input === "ticks") {
      const ticked = value(q.name).split(MULTI_VALUE_SEPARATOR).filter(Boolean);
      const offered = q.name === "ShowingRequirements" ? choices.requirements : q.name === "LockBoxType" ? choices.lockBoxTypes : choices.contactTypes;
      content = (
        <fieldset {...shared} tabIndex={-1}>
          <legend className="label">{q.label}</legend>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {offered.map((o) => (
              <label key={o} className="flex min-h-8 items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  name={q.name}
                  value={o}
                  checked={ticked.includes(o)}
                  onChange={(e) => set(q.name, (e.target.checked ? [...ticked, o] : ticked.filter((x) => x !== o)).join(MULTI_VALUE_SEPARATOR))}
                />
                {o}
              </label>
            ))}
          </div>
          {after}
        </fieldset>
      );
    } else if (q.input === "yesno") {
      content = (
        <>
          <span className="label" id={`${q.name}-label`}>
            {q.label}
          </span>
          <input type="hidden" name={q.name} value={value(q.name)} />
          <div {...shared} role="group" aria-labelledby={`${q.name}-label`} tabIndex={-1} className="mt-1 flex">
            {(["yes", "no"] as const).map((answer) => {
              const chosen = value(q.name) === answer;
              return (
                // Choosing the same answer again takes it back: not answered is neither yes nor no.
                <button
                  key={answer}
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => set(q.name, chosen && !q.always ? "" : answer)}
                  className={`min-h-[38px] w-20 border text-sm first:rounded-l-md last:-ml-px last:rounded-r-md ${chosen ? "border-brand bg-brand font-semibold text-white" : "border-line bg-white"}`}
                >
                  {answer === "yes" ? "Yes" : "No"}
                </button>
              );
            })}
          </div>
          {after}
        </>
      );
    } else {
      const options = q.input === "status" ? choices.statuses : q.input === "type" ? choices.propertyTypes : q.input === "choice" ? q.choices : undefined;
      const input = { ...shared, name: q.name, value: value(q.name), className: "field max-sm:text-base" };
      content = (
        <label className="label">
          {q.label}
          {star}
          {options ? (
            <select {...input} onChange={(e) => set(q.name, e.target.value)}>
              {/* A choice there is no answer to yet is shown as one, never as the first in the list. */}
              {((q.input === "choice" && !q.always) || value(q.name) === "") && <option value="">{q.input === "choice" ? "Not answered" : "Choose one"}</option>}
              {options.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          ) : q.input === "long" ? (
            <textarea {...input} rows={4} maxLength={4000} onChange={(e) => set(q.name, e.target.value)} />
          ) : (
            <input
              {...input}
              type={q.input === "date" ? "date" : "text"}
              inputMode={q.input === "decimal" ? "decimal" : q.input === "whole" ? "numeric" : undefined}
              maxLength={q.maxLength ?? 200}
              autoComplete="off"
              list={q.suggest ? `suggest-${q.name}` : undefined}
              onChange={(e) => set(q.name, e.target.value)}
            />
          )}
          {q.suggest === "members" && (
            <datalist id={`suggest-${q.name}`}>
              {(choices.members ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          )}
          {after}
        </label>
      );
    }
    return (
      <div key={q.name} className={`min-w-0 ${SPAN[q.width]}`}>
        {content}
        {fairHousing && q.name === "PublicRemarks" && <FairHousingReminders remarks={value(q.name)} reader={fairHousing.reader} />}
      </div>
    );
  };

  const all = (to: boolean) => open.set(Object.fromEntries(sections.map((s) => [s.name, to])));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <button type="button" className="py-1 text-brand underline" onClick={() => all(true)}>
          Open all sections
        </button>
        <button type="button" className="py-1 text-brand underline" onClick={() => all(false)}>
          Close all sections
        </button>
      </div>
      {sections.map((s) => {
        const left = s.questions.filter((q) => needed.has(q.name)).length;
        const answered = s.questions.filter((q) => value(q.name).trim() !== "").length;
        return (
          <details key={s.name} open={open.isOpen(s.name)} onToggle={(e) => e.currentTarget.open !== open.isOpen(s.name) && open.set({ [s.name]: e.currentTarget.open })} className="fold rounded-lg border border-line bg-white" data-section={s.name}>
            <summary className="flex cursor-pointer items-center gap-3 px-5 py-4 max-sm:px-4">
              <h2 className="text-base font-semibold">{s.name}</h2>
              <span className={`ml-auto shrink-0 text-sm ${left ? "font-semibold text-amber-900" : "text-muted"}`}>
                {left ? `${left} needed` : s.name === PHOTOS ? `${photos?.count ?? 0} ${photos?.count === 1 ? "photo" : "photos"}` : `${answered} of ${s.questions.length} answered`}
              </span>
            </summary>
            <div className="space-y-4 px-5 pb-5 max-sm:px-4">
              {NOTES[s.name] && <p className="text-sm text-muted">{NOTES[s.name]}</p>}
              {fairHousing && s.name === REMARKS && <p className="text-sm text-muted">{FAIR_HOUSING_ADVICE}</p>}
              {fairHousing?.reader === "ai" && s.name === REMARKS && (
                <p className="text-sm text-muted" data-testid="fair-housing-ai-notice">
                  {aiReadingNotice(fairHousing.provider)}
                </p>
              )}
              {s.name === PHOTOS && photos?.content}
              {s.questions.length > 0 && <div className="grid grid-cols-2 gap-4 sm:grid-cols-6">{s.questions.filter((q) => q.input !== "pin").map(question)}</div>}
              {s.name === PROPERTY && aboutType}
              {s.name === ADDRESS && (
                <LocationPicker config={mapConfig} latitude={value("Latitude")} longitude={value("Longitude")} onChange={(Latitude, Longitude) => onChange({ Latitude, Longitude })} errors={errors} ids={{ Latitude: questionId("Latitude"), Longitude: questionId("Longitude") }} />
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}
