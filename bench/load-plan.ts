/*
 * The busiest hour of an MLS of a given size, and the arithmetic of playing it: when each request is to be
 * sent, and what is said afterwards about how it went. Nothing here touches a network or a database.
 *
 * The figures are assumptions. No MLS has published how many searches its members make in an hour. They
 * were chosen to be round and somewhat heavy, and each should give way to a real MLS's own figure.
 */

// ---- What the busiest hour is assumed to hold ----

/** One subscriber in ten is at work at the busiest time: searching, opening listings and saving. */
export const AT_WORK = 1 / 10;
/** Searches a minute for each subscriber: 60 a minute for 1,000 subscribers, 900 for 15,000. */
export const SEARCHES_A_MINUTE = 0.06;
/** Listings opened for each search made. */
export const OPENED_FOR_EACH_SEARCH = 2;
/** Changes saved in a month for each subscriber: 2 changes to listings, 0.4 new listings, 0.3 sales closed. */
export const SAVED_IN_A_MONTH = 2.7;
/** The busiest hour's share of a month's saving: about three times an ordinary working hour's. */
export const BUSIEST_HOUR_OF_A_MONTH = 1 / 60;
/** Outside systems reading the feed: 5 for 1,000 subscribers and 50 for 15,000, and on the straight line through those two for any other number. */
export const readersFor = (subscribers: number) => Math.max(1, Math.round(5 + ((subscribers - 1000) * 45) / 14000));
/** How often each of them checks for changes, in minutes. */
export const CHECKS_EVERY = 15;

/**
 * What a speed is compared with, in milliseconds. Measurements are reported against these; they are not pass
 * marks. A reader's whole check for changes has none: it asks for as many pages as there are changes to fetch,
 * and the target is for one page of the feed.
 */
export const TARGETS = { search: 2000, open: 2000, save: 3000, check: null, checkPage: 3000, copy: 3000 } as const;

/** What is begun at a planned moment, whatever has or has not been answered. */
export const PLANNED_KINDS = ["search", "open", "save", "check"] as const;
export type PlannedKind = (typeof PLANNED_KINDS)[number];
/** And what follows from those: each page a reader asks for while checking, and each page of a full copy, which is asked for when the last has arrived. */
export type Kind = PlannedKind | "checkPage" | "copy";
export const KINDS: readonly Kind[] = [...PLANNED_KINDS, "checkPage", "copy"];

export const KIND_NAMES: Record<Kind, string> = {
  search: "A search",
  open: "Opening a listing",
  save: "Saving a change",
  check: "The feed: a reader's whole check for changes",
  checkPage: "The feed: one page, during a check",
  copy: "The feed: one page of a full copy",
};

export type BusyHour = {
  subscribers: number;
  /** Members signed in and working. */
  atWork: number;
  /** Outside systems reading the feed. One of them is taking its weekly full copy from the start. */
  readers: number;
  /** Every reader checks for changes once in this many minutes, each at its own moment. */
  checksEvery: number;
  /** How many of each planned kind there are in a minute. */
  perMinute: Record<PlannedKind, number>;
};

/** The busiest hour for this many subscribers. `times` plays its requests that many times as often, to find where an installation gives way. */
export function busyHour(subscribers: number, times = 1): BusyHour {
  const readers = readersFor(subscribers);
  const searches = SEARCHES_A_MINUTE * subscribers;
  const checksEvery = CHECKS_EVERY / times;
  return {
    subscribers,
    atWork: Math.max(1, Math.round(subscribers * AT_WORK)),
    readers,
    checksEvery,
    perMinute: {
      search: searches * times,
      open: searches * OPENED_FOR_EACH_SEARCH * times,
      save: ((SAVED_IN_A_MONTH * subscribers * BUSIEST_HOUR_OF_A_MONTH) / 60) * times,
      check: readers / checksEvery,
    },
  };
}

// ---- When each request is sent ----

/** A small generator of its own, so that a run can be played again exactly. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Planned = { kind: PlannedKind; /** Milliseconds from the start of the run. */ at: number; /** Which of its kind it is, from 0. */ n: number; /** For a check: which reader makes it, from 0. */ reader?: number };

/**
 * Everything planned for a run, in the order it is to be begun. The moments are fixed before anything is
 * sent, and nothing that happens during the run moves them. A player that waited for each answer before
 * sending the next would slow down with the installation it was measuring, and the delays it was there to
 * find would never be counted.
 *
 * What members do arrives as people do, independently of one another: the gaps are random, and their
 * average is what the rate says. Feed readers are programs on a timer: each checks once in every
 * `checksEvery` minutes, and their moments are spread evenly across that time.
 */
export function schedule(hour: Pick<BusyHour, "perMinute" | "readers" | "checksEvery">, minutes: number, seed: number): Planned[] {
  const length = minutes * 60_000;
  const all: Planned[] = [];
  (["search", "open", "save"] as const).forEach((kind, index) => {
    const rate = hour.perMinute[kind] / 60_000;
    if (!(rate > 0)) return;
    const next = random(seed * 31 + index);
    for (let at = -Math.log(1 - next()) / rate, n = 0; at < length; at += -Math.log(1 - next()) / rate, n++) all.push({ kind, at, n });
  });
  const every = hour.checksEvery * 60_000;
  const shift = random(seed * 31 + 3)();
  const checks: Planned[] = [];
  for (let reader = 0; reader < hour.readers && every > 0; reader++)
    for (let at = ((reader + shift) / hour.readers) * every; at < length; at += every) checks.push({ kind: "check", at, n: 0, reader });
  checks.sort((a, b) => a.at - b.at).forEach((check, n) => all.push({ ...check, n }));
  return all.sort((a, b) => a.at - b.at);
}

// ---- What is said about how it went ----

export type Outcome =
  /** Answered as it should be. */
  | "answered"
  /** Answered, but not with what was asked for: an error page, a refusal, a redirect to sign in. */
  | "refused"
  /** The connection failed. */
  | "failed"
  /** Given up on after the longest time the player waits. */
  | "timed out"
  /** Still waiting when the run ended. */
  | "not answered"
  /** Never sent at all: what had to happen first did not, as when the page a save is made from never opened. */
  | "never sent";

export type Sample = {
  kind: Kind;
  /** When it was to be sent, in milliseconds from the start of the run. */
  planned: number;
  /** When it was sent, or null if it never was. Later than planned only if the player, or the page it is sent from, was not ready. */
  sent: number | null;
  /** When the whole answer had arrived, or null if it never did. */
  finished: number | null;
  outcome: Outcome;
  /** What the refusal was: an HTTP status, or a few words. */
  said?: string;
};

/** Whether something planned may still be sent: only while it has neither been sent nor been written down as anything else. */
export const canStillBeSent = (sample: Sample) => sample.outcome === "not answered" && sample.sent === null;

/**
 * At the end of a run, whatever was planned and has still not been sent never will be, and is written down so.
 * Returns how many there were. After this the player sends none of them, however late the page one was
 * waiting for turns up: a run's results do not change once they are written, and nothing is done to the
 * installation in their name afterwards.
 */
export function writeOffUnsent(samples: Sample[], said: string): number {
  const unsent = samples.filter(canStillBeSent);
  for (const sample of unsent) Object.assign(sample, { outcome: "never sent", said });
  return unsent.length;
}

/** The value below which `share` of the numbers fall (nearest rank). */
export function percentile(sorted: readonly number[], share: number): number | null {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))];
}

export type Summary = {
  /** How many were to be sent. */
  planned: number;
  /** Sent more than `lateAfter` milliseconds after their moment. */
  sentLate: number;
  /** Never sent: what had to happen first did not. */
  neverSent: number;
  answered: number;
  refused: number;
  failed: number;
  timedOut: number;
  notAnswered: number;
  /** What was refused, and how often. */
  refusals: Record<string, number>;
  /** Of those answered, how many within the target for their kind, counted from the moment they were to be sent. Null for a kind that has no target. */
  withinTarget: number | null;
  /** Milliseconds from the moment a request was to be sent until its whole answer had arrived, for those answered. */
  ms: { middle: number | null; p95: number | null; p99: number | null; slowest: number | null };
};

/**
 * Counts and speeds for some samples of one kind. Time is counted from the moment a request was to be sent,
 * not from when it was: a request that waited its turn took that long, as the person who made it saw.
 */
export function summarize(samples: readonly Sample[], target: number | null, lateAfter = 100): Summary {
  const answered = samples.filter((s) => s.outcome === "answered");
  const ms = answered.map((s) => s.finished! - s.planned).sort((a, b) => a - b);
  const count = (outcome: Outcome) => samples.filter((s) => s.outcome === outcome).length;
  const refusals: Record<string, number> = {};
  for (const s of samples) if (s.outcome !== "answered") refusals[s.said ?? s.outcome] = (refusals[s.said ?? s.outcome] ?? 0) + 1;
  return {
    planned: samples.length,
    sentLate: samples.filter((s) => s.sent !== null && s.sent - s.planned > lateAfter).length,
    neverSent: count("never sent"),
    answered: answered.length,
    refused: count("refused"),
    failed: count("failed"),
    timedOut: count("timed out"),
    notAnswered: count("not answered"),
    refusals,
    withinTarget: target === null ? null : ms.filter((t) => t <= target).length,
    ms: { middle: percentile(ms, 0.5), p95: percentile(ms, 0.95), p99: percentile(ms, 0.99), slowest: ms.at(-1) ?? null },
  };
}

/** The same, minute by minute of when each was to be sent: a queue that is growing shows as minutes that get slower. */
export function byMinute(samples: readonly Sample[], minutes: number, target: number | null): Summary[] {
  return Array.from({ length: minutes }, (_, minute) => summarize(samples.filter((s) => Math.floor(s.planned / 60_000) === minute), target));
}
