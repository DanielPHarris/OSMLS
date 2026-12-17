"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { deletePhoto, savePhotoOrder, uploadPhoto, type FormState } from "@/app/actions";
import { MAX_PHOTOS_PER_LISTING, MAX_PHOTO_BYTES } from "@/lib/rules/local";

function RemoveButton({ mediaKey, order, reason }: { mediaKey: string; order: number; reason: string | null }) {
  const [state, action, pending] = useActionState<FormState, FormData>(deletePhoto.bind(null, mediaKey), {});
  return (
    <form action={action}>
      {reason !== null && <input type="hidden" name="correctionReason" value={reason} />}
      <button className="btn-secondary mt-1 w-full !py-2" disabled={pending} aria-label={`Remove photo ${order}`}>
        Remove
      </button>
      {state.errors?.correctionReason && <p className="error">{state.errors.correctionReason}</p>}
      {state.message && !state.errors?.correctionReason && state.message !== "Photo removed." && (
        <p className="error">{state.message}</p>
      )}
    </form>
  );
}

type Photo = { MediaKey: string; Order: number };
/** A chosen photo, with the key it will have. Sent again under the same key, it is never added twice. */
type Chosen = { file: File; key: string };
/** A photo that was refused, or whose answer was lost: only that one is worth sending again. */
type Failed = Chosen & { why: string; again: boolean };

/** A random UUID. Browsers give crypto.randomUUID only to pages on HTTPS. */
function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

export function PhotoManager({ listingKey, photos, isStaffCorrection }: { listingKey: string; photos: Photo[]; isStaffCorrection: boolean }) {
  const [reason, setReason] = useState("");
  const [needsReason, setNeedsReason] = useState(false);
  const [sending, setSending] = useState<{ done: number; of: number } | null>(null);
  const [failed, setFailed] = useState<Failed[]>([]);
  // The order as arranged here and not yet saved. Null when it is the listing's own.
  const [arranged, setArranged] = useState<string[] | null>(null);
  const [saving, startSaving] = useTransition();
  const [result, setResult] = useState<FormState>({});
  const [dragged, setDragged] = useState<string | null>(null);

  // Photos added since something was moved go at the end; photos removed since are gone.
  const place = (p: Photo) => {
    const i = arranged?.indexOf(p.MediaKey) ?? -1;
    return i < 0 ? Infinity : i;
  };
  const shown = arranged ? [...photos].sort((a, b) => (place(a) === place(b) ? a.Order - b.Order : place(a) - place(b))) : photos;
  const moved = shown.some((p, i) => p !== photos[i]);

  // Leaving loses what is not saved, and the form above has its own save button, which leaves.
  const section = useRef<HTMLElement>(null);
  const warning = sending ? "Photos are still being added. Leave this page and stop?" : moved ? "The new photo order is not saved yet. Leave this page and lose it?" : null;
  useEffect(() => {
    if (!warning) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    const leaving = (e: Event) => {
      const target = e.target as Element;
      const aside = e instanceof MouseEvent && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);
      if (section.current?.contains(target) || aside || (e.type === "click" && !target.closest("a[href]"))) return;
      if (window.confirm(warning)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", leaving, true);
    document.addEventListener("submit", leaving, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", leaving, true);
      document.removeEventListener("submit", leaving, true);
    };
  }, [warning]);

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
        const answer = await uploadPhoto(listingKey, data);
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
    const keys = shown.map((p) => p.MediaKey);
    keys.splice(to, 0, ...keys.splice(from, 1));
    setResult({});
    setArranged(keys);
  };

  // A transition, so that the arrangement is let go only as the page shows the saved order, and never the old one between.
  const save = () => {
    if (!hasReason()) return;
    startSaving(async () => {
      const answer = await savePhotoOrder(listingKey, shown.map((p) => p.MediaKey), reason).catch((): FormState => ({ message: "The order could not be saved. Check your connection and try again." }));
      startSaving(() => {
        setResult(answer);
        if (answer.ok) setArranged(null);
      });
    });
  };

  const again = failed.filter((f) => f.again);
  const choose = (files: Iterable<File>) => add([...files].map((file) => ({ file, key: newKey() })));
  const movable = shown.length > 1 && !saving;
  const small = "btn-secondary !px-0 !py-2 disabled:opacity-40";
  return (
    <section
      ref={section}
      className="card"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        choose(e.dataTransfer.files);
      }}
    >
      <h2 className="text-base font-semibold">Photos</h2>
      {isStaffCorrection && (
        <label className="label mt-3">
          Reason for photo correction<span className="text-red-700"> *</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} className="field" aria-invalid={needsReason} />
          <span className="mt-1 block text-xs font-normal text-muted">Needed before staff add, remove or reorder photos.</span>
          {needsReason && <span className="error block">Explain why this correction is being made.</span>}
        </label>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className={`btn focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand ${sending ? "opacity-60" : "cursor-pointer"}`}>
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
        <div role="alert" className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-800">
          <p className="font-medium">{failed.length === 1 ? "1 photo" : `${failed.length} photos`} {again.length > 0 ? "may not have been" : failed.length === 1 ? "was not" : "were not"} added:</p>
          <ul className="mt-1 list-disc pl-5">
            {failed.map((f, i) => (
              <li key={i} className="break-words">
                {f.file.name}: {f.why}
              </li>
            ))}
          </ul>
          {again.length > 0 && (
            <button type="button" className="btn-secondary mt-2" onClick={() => add(again, true)}>
              Try again
            </button>
          )}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No photos yet.</p>
      ) : (
        <>
          {shown.length > 1 && (
            <p className="mt-3 text-sm text-muted">
              The first photo is the main one, shown in search results.<span className="max-md:hidden"> Drag photos to change their order.</span>
            </p>
          )}
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {shown.map((p, i) => (
              <li
                key={p.MediaKey}
                draggable={movable}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", "");
                  setDragged(p.MediaKey);
                }}
                onDragEnd={() => setDragged(null)}
                onDragOver={(e) => {
                  if (dragged) e.preventDefault();
                }}
                onDrop={(e) => {
                  if (!dragged) return;
                  e.preventDefault();
                  move(shown.findIndex((x) => x.MediaKey === dragged), i);
                  setDragged(null);
                }}
                className={`relative rounded-md border border-line p-1.5 ${movable ? "md:cursor-grab" : ""} ${dragged === p.MediaKey ? "opacity-40" : ""}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/media/${p.MediaKey}`} alt={`Photo ${p.Order}`} draggable={false} className="aspect-[4/3] w-full rounded object-cover" />
                {i === 0 && <span className="absolute left-3 top-3 rounded bg-brand-dark px-2 py-0.5 text-xs font-semibold text-white">Main photo</span>}
                {shown.length > 1 && (
                  <div className="mt-1.5 grid grid-cols-3 gap-1">
                    <button type="button" className={small} disabled={saving || i === 0} onClick={() => move(i, i - 1)} aria-label={`Move photo ${p.Order} earlier`}>
                      ←
                    </button>
                    <button type="button" className={small} disabled={saving || i === shown.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move photo ${p.Order} later`}>
                      →
                    </button>
                    <button type="button" className={small} disabled={saving || i === 0} onClick={() => move(i, 0)} aria-label={`Make photo ${p.Order} the main photo`}>
                      Main
                    </button>
                  </div>
                )}
                <RemoveButton mediaKey={p.MediaKey} order={p.Order} reason={isStaffCorrection ? reason : null} />
              </li>
            ))}
          </ul>
        </>
      )}
      {moved && (
        <div className="sticky bottom-0 mt-3 flex flex-wrap items-center gap-3 rounded-md border border-line bg-white p-3 shadow-lg">
          <span className="text-sm font-medium">The new photo order is not saved yet.</span>
          <button type="button" className="btn" disabled={saving || !!sending} onClick={save}>
            {saving ? "Saving…" : "Save photo order"}
          </button>
          <button type="button" className="btn-secondary" disabled={saving} onClick={() => setArranged(null)}>
            Undo
          </button>
        </div>
      )}
      {result.message && (
        <p role={result.ok ? "status" : "alert"} className={result.ok ? "mt-2 text-sm text-muted" : "error"}>
          {result.errors?.correctionReason ?? result.message}
        </p>
      )}
    </section>
  );
}
