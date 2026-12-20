"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import type { FormState } from "@/app/actions";
import { newKey } from "@/lib/new-key";
import { MAX_PHOTOS_PER_LISTING, MAX_PHOTO_BYTES } from "@/lib/rules/local";
import { useLeaveGuard } from "./leave-guard";
import { Message, Outcome } from "./messages";

function RemoveButton({ remove, order, reason, onRemoved }: { remove: (prev: FormState, data: FormData) => Promise<FormState>; order: number; reason: string | null; onRemoved: (answer: FormState) => void }) {
  const [state, action, pending] = useActionState<FormState, FormData>(async (previous, data) => {
    const answer = await remove(previous, data);
    // Its photo goes, and this with it, so the section says so.
    if (answer.ok) onRemoved(answer);
    return answer;
  }, {});
  return (
    <form action={action}>
      {reason !== null && <input type="hidden" name="correctionReason" value={reason} />}
      <button className="btn-secondary mt-1 w-full !py-2" disabled={pending} aria-label={`Remove photo ${order}`}>
        Remove
      </button>
      {!state.ok && <Outcome state={state} className="mt-1" />}
    </form>
  );
}

type Photo = { key: string; order: number; url: string };
/** What is done with the photos, on the server: those of a listing, or those of a draft. */
export type PhotoActions = {
  add: (data: FormData) => Promise<FormState>;
  /** `was` is every order the photos may be in as far as this page knows: anything else is someone else's doing. */
  order: (keys: string[], was: string[][], correctionReason: string) => Promise<FormState>;
  remove: (key: string, prev: FormState, data: FormData) => Promise<FormState>;
};
/** A chosen photo, with the key it will have. Sent again under the same key, it is never added twice. */
type Chosen = { file: File; key: string };
/** A photo that was refused, or whose answer was lost: only that one is worth sending again. */
type Failed = Chosen & { why: string; again: boolean };

export function PhotoManager({ photos, actions, isStaffCorrection = false, draft = false, onSettled }: { photos: Photo[]; actions: PhotoActions; isStaffCorrection?: boolean; /** Seen by no one else, so its order is saved without being asked for. */ draft?: boolean; /** Told whether the photos are as the agent left them: none being added, none refused and not yet seen, and their order saved. */ onSettled?: (settled: boolean) => void }) {
  const [reason, setReason] = useState("");
  const [needsReason, setNeedsReason] = useState(false);
  const [sending, setSending] = useState<{ done: number; of: number } | null>(null);
  const [failed, setFailed] = useState<Failed[]>([]);
  // The order as arranged here and not yet saved. Null when it is the listing's own.
  const [arranged, setArranged] = useState<string[] | null>(null);
  // Orders sent with no reply. One of them may be what is stored, so the order shown is not called saved until it is sent again.
  const [unsure, setUnsure] = useState<string[][]>([]);
  // Photos read from the server again settle it.
  const [read, setRead] = useState(photos);
  if (read !== photos) {
    setRead(photos);
    setUnsure([]);
  }
  const [saving, startSaving] = useTransition();
  const [result, setResult] = useState<FormState>({});
  const [dragged, setDragged] = useState<string | null>(null);

  // Photos added since something was moved go at the end; photos removed since are gone.
  const place = (p: Photo) => {
    const i = arranged?.indexOf(p.key) ?? -1;
    return i < 0 ? Infinity : i;
  };
  const shown = arranged ? [...photos].sort((a, b) => (place(a) === place(b) ? a.order - b.order : place(a) - place(b))) : photos;
  const keys = shown.map((p) => p.key);
  const moved = shown.some((p, i) => p !== photos[i]) || unsure.some((sent) => sent.join() !== keys.join());

  // Leaving loses what is not saved, and a listing's form has its own save button, which leaves.
  const section = useRef<HTMLElement>(null);
  useLeaveGuard(sending ? "Photos are still being added. Leave this page and stop?" : moved ? "The new photo order is not saved yet. Leave this page and lose it?" : null, section);

  const hasReason = () => {
    const missing = isStaffCorrection && !reason.trim();
    setNeedsReason(missing);
    return !missing;
  };

  const add = async (chosen: Chosen[], retry = false) => {
    if (!chosen.length || sending || !hasReason()) return;
    const refused: Failed[] = [];
    let added = 0;
    setFailed([]);
    for (const [done, { file, key }] of chosen.entries()) {
      setSending({ done, of: chosen.length });
      // Said here so that a photo sure to be refused is not sent first. The server checks again, and it
      // alone knows whether one being sent again is already among those counted.
      if (!retry && photos.length + added >= MAX_PHOTOS_PER_LISTING) {
        refused.push({ file, key, why: `A listing can have at most ${MAX_PHOTOS_PER_LISTING} photos.`, again: false });
        continue;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        refused.push({ file, key, why: "That photo is larger than 8 MB.", again: false });
        continue;
      }
      const data = new FormData();
      data.set("photo", file);
      data.set("key", key);
      data.set("correctionReason", reason);
      try {
        const answer = await actions.add(data);
        if (answer.ok) added++;
        else refused.push({ file, key, why: answer.errors?.correctionReason ?? answer.message ?? "It was not added.", again: false });
      } catch {
        refused.push({ file, key, why: "The connection was lost. Try again: it will not be added twice.", again: true });
      }
    }
    setFailed(refused);
    setSending(null);
  };

  const move = (from: number, to: number) => {
    // What is being saved is what stays on screen until it is.
    if (saving || to < 0 || to >= shown.length || from === to) return;
    const next = [...keys];
    next.splice(to, 0, ...next.splice(from, 1));
    setResult({});
    setArranged(next);
  };

  // A transition, so that the arrangement is let go only as the page shows the saved order, and never the old one between.
  const save = () => {
    if (!hasReason()) return;
    startSaving(async () => {
      let answer: FormState;
      let heard = true;
      try {
        answer = await actions.order(keys, [photos.map((p) => p.key), ...unsure], reason);
      } catch {
        heard = false;
        answer = { message: "The connection was lost, so this order may or may not be saved. Save again to be sure." };
      }
      startSaving(() => {
        setResult(answer);
        setUnsure(heard ? [] : [...unsure, keys]);
        if (answer.ok) setArranged(null);
      });
    });
  };

  // A draft's order is saved once the moving stops, and not again until something else is moved if that fails.
  const waiting = draft && moved && !saving && !sending && !result.message;
  const saveNow = useRef(save);
  useEffect(() => {
    saveNow.current = save;
  });
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => saveNow.current(), 800);
    return () => clearTimeout(timer);
  }, [waiting, arranged]);

  const settled = !sending && !moved && !saving && failed.length === 0;
  const tellSettled = useRef(onSettled);
  useEffect(() => {
    tellSettled.current = onSettled;
  });
  useEffect(() => tellSettled.current?.(settled), [settled]);

  const again = failed.filter((f) => f.again);
  const choose = (files: Iterable<File>) => add([...files].map((file) => ({ file, key: newKey() })));
  const movable = shown.length > 1 && !saving;
  const small = "btn-secondary !px-0 !py-2 disabled:opacity-40";
  return (
    <section
      ref={section}
      className={draft ? "" : "card"}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        choose(e.dataTransfer.files);
      }}
    >
      {!draft && <h2 className="text-base font-semibold">Photos</h2>}
      {isStaffCorrection && (
        <label className="label mt-3">
          Reason for photo correction<span className="text-red-700"> *</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} className="field" aria-invalid={needsReason} />
          <span className="mt-1 block text-xs font-normal text-muted">Needed before staff add, remove or reorder photos.</span>
          {needsReason && <span className="error block">Explain why this correction is being made.</span>}
        </label>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className={`btn order-last ml-auto focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand ${sending ? "opacity-60" : "cursor-pointer"}`}>
          Add photos
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            disabled={!!sending}
            className="sr-only"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              // Cleared so that choosing the same file again is noticed.
              e.target.value = "";
              choose(files);
            }}
          />
        </label>
        <p className="text-xs text-muted">
          Choose several at once<span className="max-md:hidden">, or drop them here</span>. JPEG, PNG, or WebP, up to 8 MB each and {MAX_PHOTOS_PER_LISTING} in all.
        </p>
      </div>
      <p role="status" className="mt-2 text-sm text-muted empty:hidden">
        {sending && `Adding photo ${sending.done + 1} of ${sending.of}. Keep this page open.`}
      </p>
      {failed.length > 0 && (
        <Message tone="refused" className="mt-3">
          <p className="font-medium">{failed.length === 1 ? "1 photo" : `${failed.length} photos`} {again.length > 0 ? "may not have been" : failed.length === 1 ? "was not" : "were not"} added:</p>
          <ul className="mt-1 list-disc pl-5">
            {failed.map((f, i) => (
              <li key={i} className="break-words">
                {f.file.name}: {f.why}
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            {again.length > 0 && (
              <button type="button" className="btn-secondary" onClick={() => add(again, true)}>
                Try again
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={() => setFailed([])}>
              Continue without {failed.length === 1 ? "it" : "them"}
            </button>
          </div>
        </Message>
      )}
      {shown.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No photos yet.</p>
      ) : (
        <>
          {shown.length > 1 && (
            <p className="mt-3 text-sm text-muted">
              The first photo is the main one{draft ? "" : ", shown in search results"}.<span className="max-md:hidden"> Drag photos to change their order.</span>
            </p>
          )}
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {shown.map((p, i) => (
              <li
                key={p.key}
                draggable={movable}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", "");
                  setDragged(p.key);
                }}
                onDragEnd={() => setDragged(null)}
                onDragOver={(e) => {
                  if (dragged) e.preventDefault();
                }}
                onDrop={(e) => {
                  if (!dragged) return;
                  e.preventDefault();
                  move(shown.findIndex((x) => x.key === dragged), i);
                  setDragged(null);
                }}
                className={`relative rounded-md border border-line p-1.5 ${movable ? "md:cursor-grab" : ""} ${dragged === p.key ? "opacity-40" : ""}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={`Photo ${p.order}`} draggable={false} className="aspect-[4/3] w-full rounded object-cover" />
                {i === 0 && <span className="absolute left-3 top-3 rounded bg-brand-dark px-2 py-0.5 text-xs font-semibold text-white">Main photo</span>}
                {shown.length > 1 && (
                  <div className="mt-1.5 grid grid-cols-3 gap-1">
                    <button type="button" className={small} disabled={saving || i === 0} onClick={() => move(i, i - 1)} aria-label={`Move photo ${p.order} earlier`}>
                      ←
                    </button>
                    <button type="button" className={small} disabled={saving || i === shown.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move photo ${p.order} later`}>
                      →
                    </button>
                    <button type="button" className={small} disabled={saving || i === 0} onClick={() => move(i, 0)} aria-label={`Make photo ${p.order} the main photo`}>
                      Main
                    </button>
                  </div>
                )}
                <RemoveButton remove={actions.remove.bind(null, p.key)} order={p.order} reason={isStaffCorrection ? reason : null} onRemoved={setResult} />
              </li>
            ))}
          </ul>
        </>
      )}
      {draft && (waiting || saving) && (
        <p role="status" className="mt-3 text-sm text-muted">
          Saving the photo order…
        </p>
      )}
      {moved && !waiting && !(draft && saving) && (
        <div className="sticky bottom-0 mt-3 flex flex-wrap items-center gap-3 rounded-md border border-line bg-white p-3 shadow-lg">
          <span className="text-sm font-medium">{unsure.length > 0 ? "This photo order may not be saved." : "The new photo order is not saved yet."}</span>
          <button type="button" className="btn-secondary ml-auto" disabled={saving} onClick={() => {
              setArranged(null);
              setResult({});
            }}>
            Undo
          </button>
          <button type="button" className="btn" disabled={saving || !!sending} onClick={save}>
            {saving ? "Saving…" : "Save photo order"}
          </button>
        </div>
      )}
      {/* A draft saves by itself, and says so quietly at the top of the page. */}
      {!(draft && result.ok) && <Outcome state={result} className="mt-3" />}
    </section>
  );
}
