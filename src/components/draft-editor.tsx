"use client";

import Link from "next/link";
import { Message } from "@/components/messages";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PHOTOS, labelOf, questionsFor, sectionsOf } from "@/lib/entry-form";
import type { DraftState } from "@/lib/drafts";
import type { RemarksReader } from "@/lib/fair-housing";
import type { FieldDefinition } from "@/lib/listing-fields";
import type { MapConfig } from "@/lib/map-config";
import { EntrySections, FindQuestion, useOpenSections, type Choices } from "./entry-sections";
import { useLeaveGuard } from "./leave-guard";
import { PhotoManager, type PhotoActions } from "./photo-manager";
import { useDraft, type SaveStatus } from "./use-draft";

const SAID: Record<SaveStatus, { text: string; tone: string }> = {
  untouched: { text: "Saves as you type.", tone: "text-muted" },
  saving: { text: "Saving…", tone: "text-muted" },
  saved: { text: "All changes saved", tone: "text-green-800" },
  waiting: { text: "Not saved. No connection. Keep this page open: it will keep trying.", tone: "font-semibold text-red-800" },
  "signed-out": { text: "Not saved. You are signed out. Keep this page open, and sign in again in another tab.", tone: "font-semibold text-red-800" },
  gone: { text: "Not saved. This draft was deleted on another page or device.", tone: "font-semibold text-red-800" },
  published: { text: "This draft was published on another page or device. What is typed here is no longer saved.", tone: "font-semibold text-red-800" },
  refused: { text: "Not saved.", tone: "font-semibold text-red-800" },
};
const things = (n: number) => `${n} ${n === 1 ? "thing" : "things"} left to finish`;

type Props = {
  draftKey: string;
  begun: boolean;
  initial: DraftState;
  fields: readonly FieldDefinition[];
  /** Whether filing for the listing brokerage only is offered: where this MLS takes such listings. */
  brokerageOnly: boolean;
  /** Who reads the remarks for fair-housing wording as they are written, where this MLS has them read. */
  fairHousing: RemarksReader | null;
  photos: { key: string; order: number; url: string }[];
  photoActions: PhotoActions;
  choices: Choices;
  mapConfig: MapConfig;
};

export function DraftEditor({ draftKey, begun, initial, fields, brokerageOnly, fairHousing, photos, photoActions, choices, mapConfig }: Props) {
  const router = useRouter();
  // The page gone to may have been drawn before these changes.
  const draft = useDraft(draftKey, initial, begun, () => router.refresh());
  const { values, state, status } = draft;
  const questions = questionsFor(fields, values.PropertyType ?? "", true, { brokerageOnly });
  const sections = sectionsOf(questions, true);
  const problems = state.problems.filter((p) => questions.some((q) => q.name === p.name));
  const needed = new Set(problems.map((p) => p.name));
  // Nothing is called wrong while it is still being typed.
  const [typing, setTyping] = useState<string | null>(null);
  const wrong = (p: (typeof problems)[number]) => (p.name === typing ? null : p.message);
  const conflicts = Object.keys(draft.conflicts);
  const open = useOpenSections(sections, needed);
  const [listOpen, setListOpen] = useState(false);

  // From the review, to the question it named.
  const arrived = useRef(() => {});
  useEffect(() => {
    arrived.current = () => {
      const named = questions.find((q) => `#question-${q.name}` === location.hash);
      if (named) open.goTo(named);
    };
  });
  useEffect(() => {
    const timer = setTimeout(() => arrived.current(), 0);
    return () => clearTimeout(timer);
  }, []);

  // Going elsewhere in OSMLS finishes saving first, and asks only if that cannot be done.
  const form = useRef<HTMLDivElement>(null);
  const unsaved = status !== "saved" && status !== "untouched";
  useLeaveGuard(unsaved ? "Your latest changes are not saved. Leave this page and lose them?" : conflicts.length > 0 ? "An answer was changed in two places and you have not chosen between them. Leave, and keep the other one?" : null, form, draft.flush);

  const street = [values.StreetNumber, values.StreetName].filter((v) => v?.trim()).join(" ");
  const title = [street, values.City].filter((v) => v?.trim()).join(", ") || "New listing";
  const said = status === "saved" && conflicts.length > 0 ? { text: "Saved, except for what is below.", tone: "font-semibold text-amber-900" } : SAID[status];

  const [photosSettled, setPhotosSettled] = useState(true);
  // Nothing is reviewed while part of it is undecided: what is looked over has to be what there is.
  const first = conflicts.length > 0 ? "Choose between the two answers above before reviewing." : !photosSettled ? "Finish with the photos before reviewing." : null;
  const review = first ? (
    <button type="button" className="btn" title={first} onClick={() => (conflicts.length > 0 ? scrollTo({ top: 0 }) : open.goToSection(PHOTOS))}>
      Review
    </button>
  ) : (
    <Link href={`/drafts/${draftKey}/review`} prefetch={false} className="btn">
      Review
    </Link>
  );

  const left = (
    <ul className="space-y-1">
      {problems.map((p) => {
        const question = questions.find((q) => q.name === p.name)!;
        return (
          <li key={p.name} className="text-sm">
            <button
              type="button"
              className="min-h-8 text-left text-brand underline"
              onClick={() => {
                setListOpen(false);
                open.goTo(question);
              }}
            >
              {p.label}
            </button>
            {wrong(p) && <span className="block text-red-700">{wrong(p)}</span>}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div ref={form} className="max-md:pb-24" onBlur={() => setTyping(null)}>
      <div className="sticky top-0 z-20 -mx-4 border-b border-line bg-paper px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold">{title}</h1>
            <p role="status" data-testid="save-status" className={`text-sm ${said.tone}`}>
              {said.text}
              {status === "refused" && ` ${draft.message}`}
            </p>
          </div>
          <div className="max-md:hidden">{review}</div>
        </div>
        {status === "gone" && (
          <button type="button" className="btn-secondary mt-2" onClick={draft.beginAgain}>
            Start it again with what is on this page
          </button>
        )}
        {draft.listingKey && (
          <Link href={`/listings/${draft.listingKey}`} className="btn-secondary mt-2">
            Open the listing
          </Link>
        )}
        {conflicts.length > 0 && (
          <Message tone="attention" role="alert" className="mt-2 max-h-[40vh] overflow-auto">
            <div className="space-y-3">
            {conflicts.map((name) => (
              <div key={name} data-testid={`conflict-${name}`}>
                <p className="break-words">
                  <strong>{labelOf(fields, name)}</strong> was also changed on another page or device. Here: {values[name]?.trim() ? `“${values[name]}”` : "blank"}. There: {draft.conflicts[name] ? `“${draft.conflicts[name]}”` : "blank"}.
                </p>
                <div className="mt-1 flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary" onClick={() => draft.choose(name, true)}>
                    Keep what is here
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => draft.choose(name, false)}>
                    Use the other one
                  </button>
                </div>
              </div>
            ))}
            </div>
          </Message>
        )}
        <div className="mt-2">
          <FindQuestion sections={sections} goTo={open.goTo} />
        </div>
      </div>
      <div className="mt-4 grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="space-y-4">
          <p className="text-sm text-muted">
            <span className="text-red-700">*</span> Needed before it can be published.{!unsaved && " You can leave at any time and come back to it under My drafts. No one else can see it."}
          </p>
          <EntrySections
            sections={sections}
            values={values}
            onChange={(changes) => {
              setTyping(Object.keys(changes)[0]);
              draft.change(changes);
            }}
            errors={Object.fromEntries(problems.filter(wrong).map((p) => [p.name, p.message!]))}
            needed={needed}
            choices={choices}
            mapConfig={mapConfig}
            open={open}
            fairHousing={fairHousing}
            aboutType={
              <>
                {!values.PropertyType && <p className="text-sm text-muted">Choose a property type to see the other questions asked about it.</p>}
                {state.setAside.length > 0 && (
                  <Message tone="attention" testId="set-aside">
                    Not asked for {state.answers.PropertyType}, so not part of the listing: {state.setAside.join(", ")}. The answers stay in this draft in case you change the type back.
                  </Message>
                )}
                {state.retired.length > 0 && (
                  <Message tone="attention">No longer asked by your MLS, so not part of the listing: {state.retired.join(", ")}.</Message>
                )}
              </>
            }
            photos={{
              count: photos.length,
              content: (
                <PhotoManager
                  draft
                  onSettled={setPhotosSettled}
                  photos={photos}
                  actions={{
                    ...photoActions,
                    add: async (data) => {
                      data.set("started", draft.isStarted() ? "yes" : "no");
                      const answer = await photoActions.add(data);
                      if (answer.ok) draft.noteStarted();
                      return answer;
                    },
                  }}
                />
              ),
            }}
          />
          {first && <p className="text-right text-sm text-amber-900">{first}</p>}
          <div className="actions">
            <Link href="/drafts" className="btn-secondary">
              Leave and finish later
            </Link>
            {review}
          </div>
        </div>
        <aside className="card sticky top-32 max-h-[70vh] overflow-auto max-md:hidden" aria-label="What is left" data-testid="left-to-finish">
          {problems.length > 0 ? (
            <>
              <p className="mb-2 text-sm font-semibold">{things(problems.length)}</p>
              {left}
            </>
          ) : (
            <p className="text-sm font-semibold text-green-800">Everything needed is here.</p>
          )}
        </aside>
      </div>
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgb(0_0_0/0.08)] md:hidden">
        {listOpen && problems.length > 0 && <div className="max-h-[45vh] overflow-auto py-2">{left}</div>}
        <div className="flex items-center justify-between gap-3">
        {problems.length > 0 ? (
          <button type="button" className="min-h-11 text-sm font-semibold text-brand underline" aria-expanded={listOpen} onClick={() => setListOpen(!listOpen)}>
            {things(problems.length)}
          </button>
        ) : (
          <p className="py-3 text-sm font-semibold text-green-800">Everything needed is here.</p>
        )}
        {review}
        </div>
      </div>
    </div>
  );
}
