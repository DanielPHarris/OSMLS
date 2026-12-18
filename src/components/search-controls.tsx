"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { saveSearch, updateSavedSearch } from "@/app/saved-work-actions";
import { isAsked, paramsOf, readDate, readNumber, sayDate, sayFilter, type SearchField } from "@/lib/search-fields";
import { ActionForm } from "./action-form";
import { FieldError, Message } from "@/components/messages";

/*
 * The search page's controls. The search itself is the page's address and
 * nothing else: a change here writes a new address, and the server answers it.
 * What is kept in the browser is only what has been typed and not yet sent, and
 * which view the person likes.
 */

type Values = Record<string, string | string[] | null>;
type Change = (values: Values, wait?: boolean) => void;

const TYPING_MS = 400;
const isPhone = () => window.matchMedia("(max-width: 767px)").matches;
/** The button on show that opens a filter. */
const opener = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-filter="${CSS.escape(id)}"]`)].find((e) => e.offsetParent !== null);
const write = (params: URLSearchParams, values: Values) => {
  for (const [name, value] of Object.entries(values)) {
    params.delete(name);
    for (const v of Array.isArray(value) ? value : value ? [value] : []) params.append(name, v);
  }
};

// ---- Editing one filter ----

type EditorProps = { field: SearchField; params: URLSearchParams; change: Change; setHolding: (why: string | null) => void };

function Choices({ field, params, change }: EditorProps & { field: Extract<SearchField, { kind: "many" | "one" }> }) {
  const name = useId();
  const chosen = params.getAll(field.param);
  if (field.kind === "many")
    return field.options.map((o) => (
      <label key={o.value} className="flex min-h-9 items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-brand"
          checked={chosen.includes(o.value)}
          onChange={(e) => change({ [field.param]: field.options.map((x) => x.value).filter((v) => (v === o.value ? e.target.checked : chosen.includes(v))) })}
        />
        {o.label}
      </label>
    ));
  // No "Any": Clear, or the × on the filter, stops asking.
  return field.options.map((o) => (
    <label key={o.value} className="flex min-h-9 items-center gap-2 text-sm">
      <input type="radio" name={name} className="size-4 accent-brand" checked={chosen[0] === o.value} onChange={() => change({ [field.param]: o.value })} />
      {o.label}
    </label>
  ));
}

function Range({ field, params, change }: EditorProps & { field: Extract<SearchField, { kind: "range" }> }) {
  // What was typed is kept as typed. Only a number is sent.
  const [typed, setTyped] = useState<Record<string, string>>({ [field.min]: params.get(field.min) ?? "", [field.max]: params.get(field.max) ?? "" });
  const wrong = Object.values(typed).some((v) => v.trim() !== "" && readNumber(v) === null);
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        {([[field.min, "At least"], [field.max, "At most"]] as const).map(([name, word]) => (
          <label key={name} className="text-xs text-muted">
            {word}
            <input
              className="field max-md:!text-base"
              inputMode="decimal"
              aria-label={`${field.label}, ${word.toLowerCase()}`}
              value={typed[name]}
              onChange={(e) => {
                setTyped({ ...typed, [name]: e.target.value });
                const n = readNumber(e.target.value);
                change({ [name]: n === null ? null : String(n) }, true);
              }}
            />
          </label>
        ))}
      </div>
      {wrong && <p role="alert" className="error">Type a number.</p>}
    </>
  );
}

function Words({ field, params, change }: EditorProps & { field: Extract<SearchField, { kind: "text" }> }) {
  const [typed, setTyped] = useState(params.get(field.param) ?? "");
  return (
    <input
      className="field max-md:!text-base"
      aria-label={field.label}
      value={typed}
      onChange={(e) => {
        setTyped(e.target.value);
        change({ [field.param]: e.target.value.trim() || null }, true);
      }}
    />
  );
}

/** Dates are typed, in plain boxes: a browser's own date box can look filled in when it is empty. */
function Closed({ field, params, change, setHolding }: EditorProps & { field: Extract<SearchField, { kind: "closed" }> }) {
  const name = useId();
  const saved = (param: string) => (params.get(param) ? sayDate(params.get(param)!) : "");
  const [own, setOwn] = useState(!!params.get(field.from) || !!params.get(field.to));
  const [typed, setTyped] = useState({ from: saved(field.from), to: saved(field.to) });
  const [left, setLeft] = useState(false);
  const none = { [field.within]: null, [field.from]: null, [field.to]: null };
  const problem = (t: typeof typed) => {
    const [from, to] = [readDate(t.from), readDate(t.to)];
    if ((t.from.trim() && !from) || (t.to.trim() && !to)) return "Type month/day/year, like 3/15/2026.";
    if (from && to && from > to) return "The first date is after the last.";
    return null;
  };
  const type = (next: typeof typed) => {
    setTyped(next);
    const good = !problem(next);
    const [from, to] = good ? [readDate(next.from), readDate(next.to)] : [null, null];
    setHolding(from || to ? null : "Enter a date");
    change({ ...none, [field.from]: from, [field.to]: to }, true);
  };
  const current = own ? "own" : (params.get(field.within) ?? "");
  return (
    <>
      {[...field.options, { value: "own", label: "Choose dates" }].map((o) => (
        <label key={o.value} className="flex min-h-9 items-center gap-2 text-sm">
          <input
            type="radio"
            name={name}
            className="size-4 accent-brand"
            checked={current === o.value}
            onChange={() => {
              setOwn(o.value === "own");
              if (o.value === "own") return type(typed);
              setHolding(null);
              change({ ...none, [field.within]: o.value });
            }}
          />
          {o.label}
        </label>
      ))}
      {own && (
        <div className="mt-1 grid grid-cols-2 gap-3" onBlur={() => setLeft(true)} onFocus={() => setLeft(false)}>
          {([["from", "From"], ["to", "To"]] as const).map(([end, word]) => (
            <label key={end} className="text-xs text-muted">
              {word}
              <input className="field max-md:!text-base" value={typed[end]} onChange={(e) => type({ ...typed, [end]: e.target.value })} />
            </label>
          ))}
        </div>
      )}
      {own && left && problem(typed) && <p role="alert" className="error">{problem(typed)}</p>}
      <p className="mt-2 text-xs text-muted">This looks at closed listings. Type your own dates like 3/15/2026.</p>
    </>
  );
}

function Editor({ field, params, change, total, updating, close }: Omit<EditorProps, "setHolding"> & { total: number; updating: boolean; close: () => void }) {
  const [holding, setHolding] = useState<string | null>(null);
  const [cleared, setCleared] = useState(0);
  const props = { params, change, setHolding };
  return (
    <div className="p-4">
      <h2 className="mb-2 text-sm font-semibold">{field.label}</h2>
      {/* Clearing starts the boxes afresh, whatever was typed in them. */}
      <div key={cleared} className="max-h-[50dvh] overflow-auto p-0.5">
        {(field.kind === "many" || field.kind === "one") && <Choices field={field} {...props} />}
        {field.kind === "range" && <Range field={field} {...props} />}
        {field.kind === "text" && <Words field={field} {...props} />}
        {field.kind === "closed" && <Closed field={field} {...props} />}
        {field.hint && <p className="mt-2 text-xs text-muted">{field.hint}</p>}
        {field.closedOnly && field.kind !== "closed" && <p className="mt-2 text-xs text-muted">This looks at closed listings.</p>}
      </div>
      <div className="mt-3 flex items-center justify-between">
        <button
          type="button"
          className="text-sm text-brand underline"
          onClick={() => {
            change(Object.fromEntries(paramsOf(field).map((n) => [n, null])));
            setHolding(null);
            setCleared(cleared + 1);
          }}
        >
          Clear
        </button>
        <button type="button" className="btn" disabled={!!holding} onClick={close}>
          {holding ?? (updating ? "Updating…" : `Show ${total.toLocaleString("en-US")} ${total === 1 ? "listing" : "listings"}`)}
        </button>
      </div>
    </div>
  );
}

const KIND_WORDS = { many: "Choose", one: "Choose", text: "Words", range: "Range", closed: "Dates" } as const;

/** Every filter, found by typing part of its name, one of its choices, or the name of its group. */
function Picker({ fields, params, pick }: { fields: SearchField[]; params: URLSearchParams; pick: (f: SearchField) => void }) {
  const [typed, setTyped] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const q = typed.trim().toLowerCase();
  const named = fields.filter((f) => [f.label, ...("options" in f ? f.options.map((o) => o.label) : [])].join(" ").toLowerCase().includes(q));
  const found = named.length ? named : fields.filter((f) => f.group.toLowerCase().includes(q));
  const step = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    // The common filters are in the list on a phone only, so not every button can be reached.
    const all = [...list.current!.querySelectorAll("button")].filter((b) => b.offsetParent !== null);
    const next = all[all.indexOf(document.activeElement as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : -1)];
    (next ?? event.currentTarget.querySelector("input"))?.focus();
  };
  return (
    <div onKeyDown={step}>
      <div className="p-3">
        <input
          type="search"
          className="field !mt-0 max-md:!text-base"
          placeholder="Find a filter"
          aria-label="Find a filter"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            [...list.current!.querySelectorAll("button")].find((b) => b.offsetParent !== null)?.click();
          }}
        />
      </div>
      <div ref={list} className="max-h-[min(24rem,50dvh)] overflow-auto border-t border-line pb-2">
        {found.length === 0 && <p className="p-4 text-sm text-muted">No filter by that name.</p>}
        {[...new Set(found.map((f) => f.group))].map((group) => (
          <div key={group} className={found.some((f) => f.group === group && !f.common) ? "" : "md:hidden"}>
            <h3 className="px-4 pb-1 pt-3 text-xs font-semibold text-muted">{group}</h3>
            {found
              .filter((f) => f.group === group)
              .map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => pick(f)}
                  className={`flex min-h-10 w-full items-center justify-between gap-3 px-4 py-1.5 text-left text-sm hover:bg-tint focus-visible:bg-tint ${f.common ? "md:hidden" : ""}`}
                >
                  <span>{f.label}</span>
                  <span className="text-xs text-muted">{isAsked(f, params) ? sayFilter(f, params).replace(`${f.label}: `, "") : KIND_WORDS[f.kind]}</span>
                </button>
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- Which view ----

const VIEWS = { both: "List and map", list: "List", map: "Map" } as const;
type View = keyof typeof VIEWS;
const VIEW_CHANGED = "osmls-view";
const watchView = (heard: () => void) => {
  window.addEventListener(VIEW_CHANGED, heard);
  window.addEventListener("storage", heard);
  return () => {
    window.removeEventListener(VIEW_CHANGED, heard);
    window.removeEventListener("storage", heard);
  };
};
/** The view this browser was left in, kept apart for phones and wider screens. Storage may be refused, and then nothing is remembered. */
function useView(size: "wide" | "phone", fallback: View): [View, (v: View) => void] {
  const key = `osmls-search-view-${size}`;
  const [unsaved, setUnsaved] = useState<View | null>(null);
  const kept = useSyncExternalStore(
    watchView,
    () => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null,
  );
  const view = unsaved ?? kept;
  return [
    view === "list" || view === "map" || (view === "both" && size === "wide") ? view : fallback,
    (v) => {
      try {
        localStorage.setItem(key, v);
        window.dispatchEvent(new Event(VIEW_CHANGED));
      } catch {
        setUnsaved(v);
      }
    },
  ];
}
function ViewButtons({ views, view, setView, className }: { views: View[]; view: View; setView: (v: View) => void; className: string }) {
  return (
    <div role="group" aria-label="View" className={`inline-flex ${className}`}>
      {views.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === view}
          onClick={() => setView(v)}
          className="-ml-px border border-line bg-white px-3 py-1.5 text-sm first:ml-0 first:rounded-l-md last:rounded-r-md aria-pressed:relative aria-pressed:border-brand aria-pressed:bg-tint aria-pressed:font-semibold"
        >
          {VIEWS[v]}
        </button>
      ))}
    </div>
  );
}

// ---- The page ----

/** How many filters in use are listed on a phone before the rest are folded away. */
const PHONE_CHIPS = 5;

export function SearchControls({
  fields,
  query,
  startOver,
  atStart,
  saved,
  notice,
  sorts,
  total,
  nameLimit,
  heading,
  list,
  map,
}: {
  fields: SearchField[];
  /** The search as the server understood it. */
  query: string;
  startOver: string;
  atStart: boolean;
  /** The saved search this page was opened from. */
  saved: { key: string; name: string } | null;
  /** What saving just did. */
  notice?: string;
  sorts: Record<string, string>;
  /** How many listings match, whatever is being shown. */
  total: number;
  nameLimit: number;
  heading: ReactNode;
  list: ReactNode;
  map: ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState(query);
  const [waiting, setWaiting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // With nothing on its way, the server's understanding is the search.
  if (!waiting && !pending && draft !== query) setDraft(query);
  const params = new URLSearchParams(draft);
  const updating = waiting || pending;

  const send = useCallback(
    (next: URLSearchParams, wait = false) => {
      setDraft(next.toString());
      setWaiting(true);
      clearTimeout(timer.current);
      const go = () => {
        setWaiting(false);
        const address = new URLSearchParams(next);
        if (saved) address.set("saved", saved.key);
        startTransition(() => router.replace(`/search?${address}`, { scroll: false }));
      };
      if (wait) timer.current = setTimeout(go, TYPING_MS);
      else go();
    },
    [router, saved],
  );
  useEffect(() => () => clearTimeout(timer.current), []);

  // ---- Filters ----
  const [added, setAdded] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Saved: the form has done its work.
  const outcome = `${saved?.key} ${notice}`;
  const [lastOutcome, setLastOutcome] = useState(outcome);
  if (outcome !== lastOutcome) {
    setLastOutcome(outcome);
    setSaving(false);
  }
  const [allChips, setAllChips] = useState(false);
  /** The statuses asked for before a filter on sales turned the search to closed listings. */
  const before = useRef<string[] | null>(null);

  const change = (field: SearchField, values: Values, wait?: boolean) => {
    const next = new URLSearchParams(draft);
    write(next, values);
    const statuses = next.getAll("status");
    if (field.id === "status") before.current = null;
    if (field.closedOnly) {
      const asking = fields.some((f) => f.closedOnly && isAsked(f, next));
      if (asking && statuses.length > 0 && !statuses.includes("Closed")) {
        before.current = statuses;
        write(next, { status: ["Closed"] });
      } else if (!asking && before.current) {
        write(next, { status: before.current });
        before.current = null;
      }
    }
    send(next, wait);
  };
  const remove = (field: SearchField) => {
    setAdded(added.filter((id) => id !== field.id));
    setOpen(null);
    change(field, Object.fromEntries(paramsOf(field).map((n) => [n, null])));
  };

  const asked = fields.filter((f) => isAsked(f, params));
  const inView = fields.filter((f) => f.common || added.includes(f.id) || isAsked(f, params));
  const extras: { label: string; clear: Values }[] = [
    ...(params.get("mine") ? [{ label: "Only my listings", clear: { mine: null } }] : []),
    ...(params.get("bounds") ? [{ label: "Inside the map area", clear: { bounds: null } }] : []),
  ];
  const onPhone = (f: SearchField) => isAsked(f, params) && (allChips || asked.length <= PHONE_CHIPS + 1 || asked.indexOf(f) < PHONE_CHIPS);

  // ---- The panel a filter is edited in: below its button, or along the bottom of a phone ----
  const row = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const p = panel.current;
    if (!open || !p) return;
    const from = opener(open);
    if (from && row.current && !isPhone()) {
      const [b, r] = [from.getBoundingClientRect(), row.current.getBoundingClientRect()];
      p.style.left = `${Math.max(0, Math.min(b.left - r.left, r.width - p.offsetWidth))}px`;
      p.style.top = `${b.bottom - r.top + 8}px`;
    }
    // On a phone the list is worth more than the keyboard that typing would bring up over it.
    const first = p.querySelector<HTMLElement>("input:checked, input");
    if (open === "more" && isPhone()) p.focus();
    else (first ?? p).focus({ preventScroll: true });
  }, [open]);
  const close = () => {
    if (open) (opener(open) ?? opener("more"))?.focus({ preventScroll: true });
    setOpen(null);
  };
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      (opener(open) ?? opener("more"))?.focus({ preventScroll: true });
      setOpen(null);
    };
    const down = (e: PointerEvent) => {
      if (!(e.target as Element).closest("[data-filter-panel],[data-filter]")) setOpen(null);
    };
    // A phone's keyboard covers the bottom of the page, so the panel stands on top of it.
    const screen = window.visualViewport;
    const stand = () => panel.current?.style.setProperty("--keyboard", `${Math.max(0, window.innerHeight - screen!.height - screen!.offsetTop)}px`);
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down);
    screen?.addEventListener("resize", stand);
    screen?.addEventListener("scroll", stand);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", down);
      screen?.removeEventListener("resize", stand);
      screen?.removeEventListener("scroll", stand);
    };
  }, [open]);
  const editing = fields.find((f) => f.id === open);

  // ---- The one box ----
  const box = useRef<HTMLInputElement>(null);
  const type = useCallback(
    (text: string) => {
      const next = new URLSearchParams(draft);
      write(next, { q: text.trim() || null });
      send(next, true);
    },
    [draft, send],
  );
  const text = new URLSearchParams(query).get("q") ?? "";
  useEffect(() => {
    // Changed from somewhere else, such as Back or Start over. Never while someone is typing in it.
    if (box.current && document.activeElement !== box.current) box.current.value = text;
  }, [text]);
  const early = useRef(type);
  useEffect(() => {
    // Typed before the page was ready to listen.
    if (box.current && box.current.value !== box.current.defaultValue) early.current(box.current.value);
  }, []);

  const [wide, setWide] = useView("wide", "both");
  const [phone, setPhone] = useView("phone", "list");
  const ready = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const hidden = [...params.entries()].map(([name, value], i) => <input key={`${name}-${i}`} type="hidden" name={name} value={value} />);
  const saveButton = (className: string) => (
    <button type="button" className={`btn !py-1.5 ${className}`} aria-expanded={saving} onClick={() => setSaving(!saving)}>
      Save search
    </button>
  );

  return (
    <div data-testid="search" data-ready={ready && !updating ? "" : undefined} >
      {/* On a wide screen the box and filters stay in view together; on a phone, the box and the buttons under it. */}
      <div className="z-20 border-line bg-paper max-md:contents md:sticky md:top-0 md:border-b md:pb-3">
        <div className="z-20 bg-paper pt-2 max-md:sticky max-md:top-0 max-md:-mx-4 max-md:border-b max-md:border-line max-md:px-4 max-md:pb-2">
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              type(box.current!.value);
            }}
          >
            <input
              ref={box}
              type="search"
              name="q"
              defaultValue={text}
              onChange={(e) => type(e.target.value)}
              placeholder="Address, city, ZIP or listing number"
              aria-label="Address, city, ZIP or listing number"
              className="field !mt-0 h-11 !text-base"
            />
          </form>
          <div className="mt-2 flex gap-2 md:hidden">
            <button type="button" data-filter="more" className="btn-secondary !px-3 !py-1.5" aria-haspopup="dialog" onClick={() => setOpen(open === "more" ? null : "more")}>
              Filters ({asked.length + extras.length})
            </button>
            <ViewButtons className="ml-auto" views={["list", "map"]} view={phone} setView={setPhone} />
            {saveButton("!px-3")}
          </div>
        </div>

        <div ref={row} className="relative mt-3 flex flex-wrap items-center gap-2" data-testid="filters">
          {inView.map((f) => {
            const on = isAsked(f, params);
            return (
              <span
                key={f.id}
                className={`inline-flex h-9 max-w-full items-center rounded-full border bg-white text-sm ${on ? "border-brand !bg-tint font-semibold text-brand-dark" : "border-line"} ${onPhone(f) ? "" : "max-md:hidden"}`}
              >
                <button type="button" data-filter={f.id} aria-haspopup="dialog" aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)} className="h-full truncate rounded-full px-3.5">
                  {sayFilter(f, params)}
                  {f.common && <span aria-hidden="true"> ▾</span>}
                </button>
                {!f.common && (
                  <button type="button" aria-label={`Remove ${f.label}`} onClick={() => remove(f)} className="h-full rounded-full pl-1 pr-3 text-base text-muted">
                    ×
                  </button>
                )}
              </span>
            );
          })}
          {asked.length > PHONE_CHIPS + 1 && (
            <button type="button" className="text-sm text-brand underline md:hidden" onClick={() => setAllChips(!allChips)}>
              {allChips ? "Show fewer" : `and ${asked.length - PHONE_CHIPS} more`}
            </button>
          )}
          {extras.map(({ label, clear }) => (
            <span key={label} className="inline-flex h-9 items-center rounded-full border border-brand bg-tint pl-3.5 text-sm font-semibold text-brand-dark">
              {label}
              <button
                type="button"
                aria-label={`Remove ${label}`}
                className="h-full rounded-full pl-2 pr-3 text-base text-muted"
                onClick={() => {
                  const next = new URLSearchParams(draft);
                  write(next, clear);
                  send(next);
                }}
              >
                ×
              </button>
            </span>
          ))}
          <button
            type="button"
            data-filter="more"
            aria-haspopup="dialog"
            aria-expanded={open === "more"}
            onClick={() => setOpen(open === "more" ? null : "more")}
            className="h-9 rounded-full border border-dashed border-brand bg-white px-3.5 text-sm font-semibold text-brand max-md:hidden"
          >
            + More filters
          </button>
          {!atStart && (
            <button
              type="button"
              className="text-sm text-brand underline"
              onClick={() => {
                clearTimeout(timer.current);
                before.current = null;
                setWaiting(false);
                setAdded([]);
                setOpen(null);
                if (box.current) box.current.value = "";
                startTransition(() => router.replace(startOver, { scroll: false }));
              }}
            >
              Start over
            </button>
          )}

          {open && <div aria-hidden="true" className="fixed inset-0 z-30 bg-ink/40 md:hidden" onClick={() => setOpen(null)} />}
          {open && (open === "more" || editing) && (
            <div
              ref={panel}
              key={open}
              data-filter-panel=""
              role="dialog"
              aria-label={editing?.label ?? "Filters"}
              tabIndex={-1}
              className="z-40 border border-line bg-white shadow-xl outline-none max-md:fixed max-md:inset-x-0 max-md:bottom-[var(--keyboard,0px)] max-md:rounded-t-2xl max-md:pb-[env(safe-area-inset-bottom)] md:absolute md:w-96 md:rounded-lg"
            >
              {editing ? (
                <Editor field={editing} params={params} change={(v, wait) => change(editing, v, wait)} total={total} updating={updating} close={close} />
              ) : (
                <Picker
                  fields={fields}
                  params={params}
                  pick={(f) => {
                    if (!f.common && !added.includes(f.id)) setAdded([...added, f.id]);
                    setOpen(f.id);
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {(saving || saved) && (
        <section className="card mt-3 !p-4" aria-label="Save this search" data-testid="save-search">
          {saved && (
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-sm font-semibold">Saved search: {saved.name}</h2>
              {notice && <Message tone="done">{notice}</Message>}
              {saving && (
                <ActionForm action={updateSavedSearch.bind(null, saved.key)}>
                  {hidden}
                  <button className="btn !py-1.5" disabled={updating}>Update &ldquo;{saved.name}&rdquo; with these filters</button>
                </ActionForm>
              )}
            </div>
          )}
          {saving && (
            <ActionForm action={saveSearch} className={`flex flex-wrap items-end gap-3 ${saved ? "mt-3" : ""}`}>
              {hidden}
              <label className="label">
                {saved ? "Save as a new search named" : "Name this search"}
                <input name="name" required maxLength={nameLimit} className="field max-md:!text-base" />
                <FieldError name="name" />
              </label>
              <button className={saved ? "btn-secondary" : "btn"} disabled={updating}>Save</button>
              <p className="w-full text-xs text-muted">Saves the filters and the sort order, not the results. Only you can see your saved searches.</p>
            </ActionForm>
          )}
        </section>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
        {heading}
        <div className="flex flex-wrap items-center gap-2 md:ml-auto">
          <label className="flex items-center gap-2 text-sm">
            Sort
            <select
              className="select"
              value={params.get("sort") ?? "changed"}
              onChange={(e) => {
                const next = new URLSearchParams(draft);
                write(next, { sort: e.target.value === "changed" ? null : e.target.value });
                send(next);
              }}
            >
              {Object.entries(sorts).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <ViewButtons className="max-md:hidden" views={["both", "list", "map"]} view={wide} setView={setWide} />
          {saveButton("max-md:hidden")}
        </div>
      </div>

      <div
        aria-busy={updating}
        className={`grid items-start gap-4 transition-opacity aria-busy:opacity-60 ${wide === "both" ? "md:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]" : ""}`}
      >
        <div className={`min-w-0 ${phone === "map" ? "max-md:hidden" : ""} ${wide === "map" ? "md:hidden" : ""}`}>{list}</div>
        <div className={`min-w-0 md:sticky md:top-32 ${phone === "list" ? "max-md:hidden" : ""} ${wide === "list" ? "md:hidden" : ""}`}>{map}</div>
      </div>
    </div>
  );
}
