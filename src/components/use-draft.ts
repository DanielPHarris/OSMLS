"use client";

import { useEffect, useRef, useState } from "react";
import type { Change, DraftState } from "@/lib/drafts";

type Values = Record<string, string>;
export type SaveStatus = "untouched" | "saving" | "saved" | "waiting" | "signed-out" | "gone" | "published" | "refused";

/** Longest that typing waits to be saved. */
const SAVE_AFTER = 1000;
const GIVE_UP_AFTER = 15_000;
const LONGEST_RETRY = 30_000;

/**
 * Keeps a draft saved as it is typed, and never says it is when it is not.
 *
 * `saved` is what the server last said it holds. An answer that differs from it is
 * waiting, and is sent until the server says it has it. So is one that is the same
 * but was sent as something else since, with no reply: the server may hold that. Each is sent with every
 * value this page could have left there, so that a save whose reply was lost is
 * not mistaken for someone else's change, and someone else's change is never
 * mistaken for this page's own.
 */
export function useDraft(draftKey: string, initial: DraftState, begun: boolean, onLeft: () => void) {
  const [values, setValues] = useState<Values>(initial.answers);
  const [state, setState] = useState(initial);
  const [status, setStatus] = useState<SaveStatus>(begun ? "saved" : "untouched");
  const [message, setMessage] = useState<string | null>(null);
  /** What it was published as, from another page or device, while it was open here. */
  const [listingKey, setListingKey] = useState<string | null>(null);
  /** Answers changed here and elsewhere too, with what they are elsewhere. They wait for the agent to choose. */
  const [conflicts, setConflicts] = useState<Values>({});

  const now = useRef({ values: initial.answers, saved: { ...initial.answers } as Values, sent: {} as Record<string, { value: string; nth: number }[]>, conflicts: {} as Values, started: begun, stopped: false, failures: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sending = useRef<Promise<boolean> | null>(null);
  /** Counts what is sent, so that a reply settles what went before it and nothing sent since. */
  const sends = useRef(0);

  const is = (v: Values, name: string) => (Object.hasOwn(v, name) ? v[name] : "");
  const waiting = (): Record<string, Change> => {
    const { values, saved, sent, conflicts } = now.current;
    const names = new Set([...Object.keys(values), ...Object.keys(saved), ...Object.keys(sent)]);
    const unsure = (n: string) => (sent[n] ?? []).some((s) => s.value !== is(values, n));
    return Object.fromEntries(
      [...names].filter((n) => (is(values, n) !== is(saved, n) || unsure(n)) && !Object.hasOwn(conflicts, n)).map((n) => [n, { was: [is(saved, n), ...new Set((sent[n] ?? []).map((s) => s.value))], now: is(values, n) }]),
    );
  };
  const show = (values: Values) => {
    now.current.values = values;
    setValues(values);
  };

  const request = (changes: Record<string, Change>, options: RequestInit = {}) => {
    const nth = ++sends.current;
    for (const [name, change] of Object.entries(changes)) now.current.sent[name] = [...(now.current.sent[name] ?? []).filter((s) => s.value !== change.now), { value: change.now, nth }];
    return fetch(`/drafts/${draftKey}/save`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ started: now.current.started, changes }), ...options });
  };

  /** Sends what is waiting, and whatever is typed meanwhile, until nothing is. True if everything is then saved. */
  const send = async (look: boolean): Promise<boolean> => {
    clearTimeout(timer.current);
    timer.current = undefined;
    for (let first = true; ; first = false) {
      const changes = waiting();
      const any = Object.keys(changes).length > 0;
      if (now.current.stopped) return !any;
      if (!any && !(look && first && now.current.started)) {
        // Nothing to send, perhaps because what was typed was taken back.
        setStatus(now.current.started ? "saved" : "untouched");
        return Object.keys(now.current.conflicts).length === 0;
      }
      if (any) setStatus((s) => (s === "waiting" || s === "signed-out" ? s : "saving"));
      const nth = sends.current + 1;
      let response: Response;
      let content: DraftState & { conflicts: string[]; message?: string; listingKey?: string };
      try {
        response = await request(changes, { signal: AbortSignal.timeout(GIVE_UP_AFTER) });
        content = await response.json();
      } catch {
        return any ? later("waiting") : true;
      }
      if (!any && (response.status === 401 || response.status >= 500)) return true;
      if (response.status === 401) return later("signed-out");
      if (response.status >= 500) return later("waiting");
      if (!response.ok) {
        // Sending it again would be answered the same.
        now.current.stopped = true;
        setMessage(content.message ?? null);
        setListingKey(content.listingKey ?? null);
        setStatus(response.status === 404 ? "gone" : response.status === 409 ? "published" : "refused");
        return false;
      }

      const next = now.current;
      next.started = true;
      next.failures = 0;
      const shown = { ...next.values };
      for (const name of new Set([...Object.keys(next.saved), ...Object.keys(content.answers), ...Object.keys(changes)])) {
        const there = is(content.answers, name);
        if (content.conflicts.includes(name)) {
          next.conflicts = { ...next.conflicts, [name]: there };
          next.saved[name] = there;
        } else if (Object.hasOwn(changes, name)) {
          next.saved[name] = changes[name].now;
        } else if (Object.hasOwn(next.conflicts, name)) {
          // Still for the agent to choose, against what it is there now.
          next.conflicts = { ...next.conflicts, [name]: there };
          next.saved[name] = there;
        } else if (is(next.saved, name) !== there && is(shown, name) === is(next.saved, name)) {
          // Changed elsewhere and not touched here.
          shown[name] = there;
          next.saved[name] = there;
        }
        next.sent[name] = (next.sent[name] ?? []).filter((s) => s.nth > nth);
      }
      show(shown);
      setConflicts(next.conflicts);
      setState(content);
      setMessage(null);
    }
  };
  const flush = async (look = false): Promise<boolean> => {
    // One at a time. What is typed while one is on its way goes in the next.
    if (sending.current) return sending.current;
    sending.current = send(look).finally(() => {
      sending.current = null;
    });
    return sending.current;
  };
  const later = (why: "waiting" | "signed-out"): false => {
    setStatus(why);
    const wait = Math.min(LONGEST_RETRY, 2000 * 2 ** now.current.failures++);
    timer.current = setTimeout(() => void flush(), wait);
    return false;
  };

  const change = (changes: Values) => {
    show({ ...now.current.values, ...changes });
    if (now.current.stopped) return;
    setStatus((s) => (s === "waiting" || s === "signed-out" ? s : "saving"));
    // Not put off by each key, so that typing without a pause is saved as it goes.
    timer.current ??= setTimeout(() => void flush(), SAVE_AFTER);
  };

  /** Settles an answer changed in two places: what is here, or what is there. */
  const choose = (name: string, mine: boolean) => {
    const there = is(now.current.conflicts, name);
    const rest = { ...now.current.conflicts };
    delete rest[name];
    now.current.conflicts = rest;
    setConflicts(rest);
    change(mine ? {} : { [name]: there });
  };

  /** Deleted elsewhere while it was open here: begins it again with what is on this page. */
  const beginAgain = () => {
    Object.assign(now.current, { started: false, stopped: false, saved: {}, sent: {}, conflicts: {} });
    setConflicts({});
    setMessage(null);
    void flush();
  };

  const act = useRef({ flush, waiting, request, onLeft });
  useEffect(() => {
    act.current = { flush, waiting, request, onLeft };
  });
  useEffect(() => {
    // Going to another app or closing the page, which a phone may never tell us more about: send what is waiting now.
    const last = async () => {
      const changes = act.current.waiting();
      if (now.current.stopped || Object.keys(changes).length === 0) return;
      await act.current.request(changes, { keepalive: true }).catch(() => {});
    };
    const seen = () => {
      if (document.visibilityState === "hidden") void last();
      // Back again: see what was done elsewhere meanwhile.
      else void act.current.flush(true);
    };
    const online = () => void act.current.flush();
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("online", online);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("online", online);
      clearTimeout(timer.current);
      // Gone to another page without a chance to wait, as by the browser's Back button.
      void last().then(() => act.current.onLeft());
    };
  }, []);

  return {
    values,
    state,
    status,
    message,
    listingKey,
    conflicts,
    change,
    choose,
    beginAgain,
    flush: () => flush(),
    /** A photo added to a draft not saved before has started it. */
    noteStarted: () => {
      now.current.started = true;
      setStatus((s) => (s === "untouched" ? "saved" : s));
    },
    isStarted: () => now.current.started,
  };
}
