/*
 * Plays the busiest hour of an MLS against a running installation of invented data, through its web
 * server, and writes down how it went: members searching, opening listings and saving changes, and outside
 * systems reading the feed, all at once.
 *
 *   LOAD_PASSWORD=… pnpm load --url http://localhost:3000 --minutes 15
 *
 *   --url URL            the installation's address (default http://localhost:3000)
 *   --population FILE    what `pnpm load:population` wrote (default data/load/population.json)
 *   --minutes N          how long to play (default 60)
 *   --times N            send the hour's requests this many times as often, to find where it gives way (default 1)
 *   --seed N             another number plays other requests at other moments (default 1)
 *   --browsers N         browser pages for signing members in and for saving (default 6)
 *   --wait N             seconds to wait for an answer before giving up on it (default 60)
 *   --probe NAME=COMMAND a number to note every five seconds: the first number COMMAND prints. May be repeated.
 *                        The player cannot see the server's processor, memory or disk for itself.
 *   --during NAME@MINUTE=COMMAND   a command to start at that minute, such as a backup. May be repeated.
 *   --note TEXT          what the player cannot find out: the server, and what it is running
 *   --out DIR            where the results are written (default data/load/results)
 *
 * LOAD_PASSWORD is the password the invented members share.
 *
 * Searches, listings opened, saves and the feed's readers asking what changed are each sent at a moment
 * fixed before the run begins (bench/load-plan.ts), whether or not earlier ones have been answered, and are
 * timed from that moment. So when the installation falls behind, the requests keep coming, as they would
 * from people, and the time each spent waiting is counted. One feed reader takes a full copy throughout; it
 * asks for the next page when it has the last, as a reader does.
 *
 * Signing in and saving are done in real browser pages, because they go through the application's own
 * forms. Everything else is a plain request with the cookie or key a browser or reader would send.
 *
 * Only for invented data: it changes listing prices. It is a measuring exercise and is not part of the checks.
 */
import { exec, execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { KINDS, KIND_NAMES, TARGETS, busyHour, byMinute, canStillBeSent, percentile, random, schedule, summarize, writeOffUnsent, type Kind, type Outcome, type Planned, type Sample } from "./load-plan";
import type { Population } from "./load-population";

// ---- What was asked for ----

const args = process.argv.slice(2);
const options = (name: string) => args.flatMap((a, i) => (a === `--${name}` && args[i + 1] !== undefined ? [args[i + 1]] : []));
const option = (name: string, fallback: string) => options(name)[0] ?? fallback;
const url = option("url", "http://localhost:3000").replace(/\/$/, "");
const minutes = Number(option("minutes", "60"));
const times = Number(option("times", "1"));
const seed = Number(option("seed", "1"));
const browsers = Number(option("browsers", "6"));
const waitMs = Number(option("wait", "60")) * 1000;
const note = option("note", "");
const out = path.resolve(option("out", "data/load/results"));
const named = (text: string) => ({ name: text.slice(0, text.indexOf("=")), command: text.slice(text.indexOf("=") + 1) });
const probes = options("probe").map(named);
const during = options("during").map(named).map(({ name, command }) => ({ name: name.split("@")[0], minute: Number(name.split("@")[1] ?? 0), command }));
const password = process.env.LOAD_PASSWORD;
if (!password) throw new Error("Set LOAD_PASSWORD to the password the invented members share.");
const population = JSON.parse(readFileSync(path.resolve(option("population", "data/load/population.json")), "utf8")) as Population;
if (population.towns.length === 0 || population.forSale.length === 0) throw new Error("The population has no towns or no listings for sale to search and open.");
const hour = busyHour(population.subscribers, times);
const plan = schedule(hour, minutes, seed);
// Every request not yet answered holds a connection open, and an installation that has stopped answering
// leaves them all open for as long as the player waits. A player that runs out of them fails requests itself.
const mostAtOnce = Math.ceil((plan.length / (minutes * 60)) * (waitMs / 1000)) + 500;
const openFiles = ((said) => (said === "unlimited" ? Infinity : Number(said)))(execSync("ulimit -n", { shell: "/bin/sh" }).toString().trim());
const tooFew = openFiles < mostAtOnce ? `This player may open only ${openFiles} files at once and could need ${mostAtOnce}. If the installation falls behind, the player will fail requests itself. Raise the limit first: ulimit -n ${Math.max(10240, mostAtOnce)}` : "";
const pick = random(seed + 7);
const one = <T>(from: readonly T[]) => from[Math.floor(pick() * from.length)];
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const say = (text: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${text}`);
if (tooFew) say(tooFew);

// ---- Members sign in, in real browser pages ----

const browser = await chromium.launch();
async function signIn(email: string): Promise<{ context: BrowserContext; page: Page; cookie: string }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${url}/sign-in`, { timeout: waitMs });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((at) => !at.pathname.startsWith("/sign-in"), { timeout: waitMs });
  return { context, page, cookie: (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ") };
}

type Saver = { email: string; listings: string[]; page: Page; next: number; ready: Promise<{ key: string; price: number } | null> };
const cookies: string[] = [];
const savers: Saver[] = [];
const signInMs: number[] = [];
let signInsRefused = 0;
let firstRefusal = "";
{
  // Those who will save come first, and keep their page: the rest are signed in for their cookie alone.
  const saving = new Map(population.savers.slice(0, browsers).map((s) => [s.email, s]));
  const order = [...saving.keys(), ...population.atWork.filter((email) => !saving.has(email))];
  let next = 0;
  say(`${order.length} members signing in, ${browsers} at a time`);
  await Promise.all(
    Array.from({ length: browsers }, async () => {
      for (let i = next++; i < order.length; i = next++) {
        const from = performance.now();
        try {
          const signedIn = await signIn(order[i]);
          signInMs.push(performance.now() - from);
          cookies.push(signedIn.cookie);
          const saver = saving.get(order[i]);
          if (saver) savers.push({ ...saver, page: signedIn.page, next: 0, ready: Promise.resolve(null) });
          else await signedIn.context.close();
        } catch (error) {
          signInsRefused++;
          firstRefusal ||= String((error as Error).message).split("\n")[0].slice(0, 200);
        }
      }
    }),
  );
  say(`${cookies.length} signed in, ${signInsRefused} could not${firstRefusal ? `: ${firstRefusal}` : ""}`);
  if (cookies.length === 0 || savers.length === 0) throw new Error("Nobody who could save was signed in, so there is nothing to play.");
}

// ---- One request, and what came of it ----

let zero = 0;
const now = () => performance.now() - zero;
const samples: Sample[] = [];
const begin = (kind: Kind, planned: number, sent: number | null = now()): Sample => {
  const sample: Sample = { kind, planned, sent, finished: null, outcome: "not answered" };
  samples.push(sample);
  return sample;
};
/** Set when the results are about to be written. What happens after that, such as a page failing as its browser is shut, changes nothing. */
let closed = false;
const end = (sample: Sample, outcome: Outcome, said?: string) => (closed ? sample : Object.assign(sample, { finished: now(), outcome, ...(said ? { said } : {}) }));

/** Asks for one address and reads the whole answer. */
async function get(address: string, headers: Record<string, string>): Promise<{ outcome: Outcome; said?: string; body: string }> {
  try {
    const response = await fetch(`${url}${address}`, { headers, redirect: "manual", signal: AbortSignal.timeout(waitMs) });
    const body = await response.text();
    return response.status === 200 ? { outcome: "answered", body } : { outcome: "refused", said: `answered ${response.status}`, body };
  } catch (error) {
    const timedOut = (error as Error).name === "TimeoutError";
    const code = String((error as { cause?: { code?: string } }).cause?.code ?? (error as Error).name);
    // EMFILE and its kin are the player's own shortage, not the installation's, and are named so that nobody mistakes them.
    const said = /^(EMFILE|ENFILE|EBADF)$/.test(code) ? `the player had no connection left (${code})` : code;
    return { outcome: timedOut ? "timed out" : "failed", said: timedOut ? undefined : said, body: "" };
  }
}

// ---- A search, and opening a listing ----

const FOR_SALE = ["Active", "Coming Soon"];
const query = (params: Record<string, string | string[]>) => {
  const q = new URLSearchParams({ s: "1" });
  for (const [k, v] of Object.entries(params)) for (const each of [v].flat()) q.append(k, each);
  return `/search?${q}`;
};
/** What members are assumed to search for: mostly what is for sale, as the page opens or narrowed; sometimes what sold. */
function aSearch(): string {
  const r = pick();
  const town = one(population.towns);
  const beds = String(1 + Math.floor(pick() * 4));
  if (r < 0.3) return "/search";
  if (r < 0.55) return query({ status: FOR_SALE, city: town.city, minPrice: String(population.prices.low), maxPrice: String(population.prices.high), minBeds: "3" });
  if (r < 0.67) return query({ status: FOR_SALE, sort: pick() < 0.5 ? "price_low" : "price_high", minBeds: beds });
  if (r < 0.77 && town.latitude !== null && town.longitude !== null)
    return query({ status: FOR_SALE, bounds: [town.longitude - 0.05, town.latitude - 0.05, town.longitude + 0.05, town.latitude + 0.05].join(",") });
  if (r < 0.87 && population.words.length) return query({ status: FOR_SALE, q: one(population.words) });
  if (r < 0.93) return query({ status: "Closed", closedWithin: "6m", city: town.city });
  if (r < 0.97) return query({ status: "Closed", closedWithin: "12m", sort: "closed_recent", minBeds: beds });
  return query({ status: FOR_SALE, sort: pick() < 0.5 ? "dom_low" : "dom_high", minBeds: beds });
}
async function asMember(kind: "search" | "open", planned: number, address: string) {
  const sample = begin(kind, planned);
  const { outcome, said } = await get(address, { cookie: one(cookies) });
  end(sample, outcome, said);
}

// ---- The feed ----

// Each reader asks for pages as large as the feed gives, and follows the link to the next until there is none.
const readers = population.readers.map((key) => ({ headers: { authorization: `Bearer ${key}`, prefer: "odata.maxpagesize=200" }, last: population.lastChange }));
const follow = (link: unknown) => (typeof link === "string" ? ((at) => `${at.pathname}${at.search}`)(new URL(link)) : null);

/** One page of the feed, timed by itself from when it was asked for. */
async function feedPage(kind: "checkPage" | "copy", address: string, headers: Record<string, string>) {
  const sample = begin(kind, now());
  const page = await get(address, headers);
  end(sample, page.outcome, page.said);
  return page;
}

const pagesOfChecks: number[] = [];
/**
 * A reader's check for changes: it asks what has changed since the last number it read, then for each listing
 * named, fifty at a time. The check is timed as a whole, and has no target; each page it asks for is timed too.
 */
async function whatChanged(planned: number, which: number) {
  const reader = readers[which % readers.length];
  const sample = begin("check", planned);
  const listings = new Set<string>();
  let last = reader.last;
  let pages = 0;
  const done = (outcome: Outcome, said?: string) => {
    pagesOfChecks.push(pages);
    end(sample, outcome, said);
  };
  for (let address: string | null = `/api/reso/EntityEvent?$filter=${encodeURIComponent(`EntityEventSequence gt ${reader.last}`)}`; address; ) {
    const page = await feedPage("checkPage", address, reader.headers);
    pages++;
    if (page.outcome !== "answered") return done(page.outcome, page.said);
    const read = JSON.parse(page.body) as { value: { EntityEventSequence: number; ResourceName: string; ResourceRecordKey: string }[]; "@odata.nextLink"?: string };
    for (const row of read.value) {
      last = Math.max(last, row.EntityEventSequence);
      if (row.ResourceName === "Property") listings.add(row.ResourceRecordKey);
    }
    address = follow(read["@odata.nextLink"]);
  }
  const keys = [...listings];
  for (let from = 0; from < keys.length; from += 50) {
    const asked = keys.slice(from, from + 50).map((key) => `ListingKey eq '${key}'`).join(" or ");
    for (let address: string | null = `/api/reso/Property?$filter=${encodeURIComponent(asked)}`; address; ) {
      const page = await feedPage("checkPage", address, reader.headers);
      pages++;
      if (page.outcome !== "answered") return done(page.outcome, page.said);
      address = follow((JSON.parse(page.body) as { "@odata.nextLink"?: string })["@odata.nextLink"]);
    }
  }
  reader.last = Math.max(reader.last, last);
  done("answered");
}

/**
 * One reader takes its full copy of the listings, from the start of the run: page after page, each asked for
 * when the last has arrived, until there are no more or the run ends. Returns the second it finished, if it did.
 */
async function fullCopy(until: number): Promise<number | null> {
  const reader = readers.at(-1)!;
  for (let address: string | null = "/api/reso/Property"; address; ) {
    if (now() >= until) return null;
    const page = await feedPage("copy", address, reader.headers);
    // A page that was not given is asked for again, after a pause, as a reader would.
    if (page.outcome !== "answered") await sleep(5000);
    else address = follow((JSON.parse(page.body) as { "@odata.nextLink"?: string })["@odata.nextLink"]);
  }
  return now() / 1000;
}

// ---- Saving a change, in a real browser page ----

/** Opens the next of this member's listings for editing and types a new price, ready for the moment the save is due. */
async function prepare(saver: Saver): Promise<{ key: string; price: number } | null> {
  const key = saver.listings[saver.next++ % saver.listings.length];
  try {
    await saver.page.goto(`${url}/listings/${key}/edit`, { timeout: waitMs });
    const field = saver.page.getByLabel("List price");
    const current = Number((await field.inputValue({ timeout: waitMs })).replace(/[^0-9.]/g, ""));
    // A thousand up or a thousand down, so that a listing's price does not drift over a long run.
    const price = current % 2000 === 0 ? current + 1000 : current - 1000;
    await field.fill(String(price));
    return { key, price };
  } catch {
    return null;
  }
}
const waiting: number[] = [];
const free: Saver[] = [];
/** Set when the run's results are closed. No page is opened for another save after that. */
let over = false;
/** A save is the click on "Save changes" until the listing's own page shows the new price. */
async function save(saver: Saver, planned: number) {
  // Not sent yet: a save waiting for its member's page has no moment of sending, and may never have one.
  const sample = begin("save", planned, null);
  const form = await saver.ready;
  // The run can end, and this save be written down as never sent, while its page is still opening. Nothing is submitted after that.
  if (!canStillBeSent(sample)) return;
  if (!form) Object.assign(sample, { outcome: "never sent", said: "the edit page did not open" });
  else {
    // Sent now: later than planned if this member's page was still busy with the save before.
    sample.sent = now();
    try {
      await saver.page.getByRole("button", { name: "Save changes" }).click({ noWaitAfter: true, timeout: waitMs });
      await saver.page.waitForFunction(
        ([at, want]: string[]) => location.pathname === at && (document.querySelector('[data-testid="list-price"]')?.textContent ?? "").replace(/[^0-9]/g, "") === want,
        [`/listings/${form.key}`, String(form.price)],
        { polling: "raf", timeout: waitMs },
      );
      end(sample, "answered");
    } catch (error) {
      end(sample, (error as Error).name === "TimeoutError" ? "timed out" : "failed", (error as Error).name === "TimeoutError" ? undefined : "the page broke");
    }
  }
  if (over) return;
  saver.ready = prepare(saver);
  const next = waiting.shift();
  if (next === undefined) free.push(saver);
  else void save(saver, next);
}
const aSave = (planned: number) => {
  const saver = free.shift();
  if (saver) void save(saver, planned);
  else waiting.push(planned);
};

// ---- Numbers noted along the way, and commands run meanwhile ----

const run = (command: string, timeout: number) =>
  new Promise<{ code: number; said: string }>((done) => {
    try {
      exec(command, { timeout, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => done({ code: error ? ((error as { code?: number }).code ?? 1) : 0, said: `${stdout}${stderr}` }));
    } catch (error) {
      // Nothing could be started, as when the player has no file left to open. The run goes on without this reading.
      done({ code: -1, said: String((error as Error).message) });
    }
  });
const noted: { name: string; at: number; value: number }[] = [];
const asking = new Set<string>();
async function probe() {
  await Promise.all(
    probes.map(async ({ name, command }) => {
      if (asking.has(name)) return;
      asking.add(name);
      const at = now();
      const found = /-?\d+(\.\d+)?/.exec((await run(command, 4500)).said);
      if (found) noted.push({ name, at, value: Number(found[0]) });
      asking.delete(name);
    }),
  );
}
const ran: { name: string; startedAtMinute: number; seconds: number; code: number; lastLine: string }[] = [];
let behind = 0;

// ---- The run ----

for (const saver of savers) saver.ready = prepare(saver);
await Promise.all(savers.map((s) => s.ready));
free.push(...savers);
say(`${KIND_NAMES.search}: ${hour.perMinute.search.toFixed(1)} a minute; ${KIND_NAMES.open}: ${hour.perMinute.open.toFixed(1)}; ${KIND_NAMES.save}: ${hour.perMinute.save.toFixed(2)}; ${hour.readers} feed readers, each checking for changes every ${hour.checksEvery} minutes. ${plan.length} planned over ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`);

zero = performance.now();
const length = minutes * 60_000;
const probing = setInterval(() => void probe(), 5000);
void probe();
let tick = now();
const lagging = setInterval(() => {
  behind = Math.max(behind, now() - tick - 100);
  tick = now();
}, 100);
for (const { name, minute, command } of during)
  setTimeout(async () => {
    const from = now();
    say(`${name}: started`);
    const { code, said } = await run(command, 6 * 3600_000);
    ran.push({ name, startedAtMinute: minute, seconds: (now() - from) / 1000, code, lastLine: said.trim().split("\n").at(-1)?.slice(0, 200) ?? "" });
    say(`${name}: ended after ${((now() - from) / 1000).toFixed(0)} s, exit ${code}`);
  }, minute * 60_000);
const copying = fullCopy(length);
const fire = (p: Planned) => {
  if (p.kind === "search") void asMember("search", p.at, aSearch());
  else if (p.kind === "open") void asMember("open", p.at, `/listings/${pick() < 0.85 ? one(population.forSale) : one(population.sold.length ? population.sold : population.forSale)}`);
  else if (p.kind === "check") void whatChanged(p.at, p.reader ?? p.n);
  else aSave(p.at);
};
let minute = 0;
for (const p of plan) {
  const wait = p.at - now();
  if (wait > 0) await sleep(wait);
  fire(p);
  if (Math.floor(p.at / 60_000) > minute) {
    minute = Math.floor(p.at / 60_000);
    const sofar = samples.filter((s) => s.kind === "search");
    say(`minute ${minute}: ${sofar.length} searches sent, ${sofar.filter((s) => s.outcome === "not answered").length} not yet answered`);
  }
}
await sleep(Math.max(0, length - now()));
// Everything has been sent. What is still out is given the longest wait, and no more.
for (const from = now(); now() - from < waitMs + 5000 && (samples.some((s) => s.outcome === "not answered" && s.kind !== "copy") || waiting.length > 0); ) await sleep(250);
for (const planned of waiting.splice(0)) samples.push({ kind: "save", planned, sent: null, finished: null, outcome: "never sent", said: "no browser page came free" });
over = true;
writeOffUnsent(samples, "its page was still opening when the run ended");
const copied = await Promise.race([copying, sleep(waitMs).then(() => null)]);
clearInterval(probing);
clearInterval(lagging);
for (const from = now(); ran.length < during.length && now() - from < 30 * 60_000; ) await sleep(1000);
closed = true;
await browser.close();

// ---- What is written down ----

const kinds = KINDS;
const results = Object.fromEntries(kinds.map((kind) => [kind, summarize(samples.filter((s) => s.kind === kind), TARGETS[kind])]));
const everyMinute = { search: byMinute(samples.filter((s) => s.kind === "search"), minutes, TARGETS.search), open: byMinute(samples.filter((s) => s.kind === "open"), minutes, TARGETS.open) };
const probed = Object.fromEntries(
  probes.map(({ name }) => {
    const values = noted.filter((n) => n.name === name).map((n) => n.value);
    return [name, values.length ? { first: values[0], last: values.at(-1)!, lowest: Math.min(...values), highest: Math.max(...values), average: values.reduce((a, b) => a + b, 0) / values.length, readings: values.length } : null];
  }),
);
const signIns = { asked: population.atWork.length, signedIn: cookies.length, refused: signInsRefused, firstRefusal, ms: { middle: percentile([...signInMs].sort((a, b) => a - b), 0.5), slowest: Math.max(0, ...signInMs) } };
const record = {
  when: new Date().toISOString(),
  url,
  note,
  player: { machine: `${os.cpus()[0]?.model ?? "unknown"}, ${os.cpus().length} cores`, node: process.version, browsers, longestWaitSeconds: waitMs / 1000, fellBehindByAtMostMs: Math.round(behind), openFiles: Number.isFinite(openFiles) ? openFiles : "unlimited", warning: tooFew },
  played: { minutes, times, seed, subscribers: population.subscribers, listings: population.listings, atWork: hour.atWork, readers: hour.readers, checksEvery: hour.checksEvery, perMinute: hour.perMinute, planned: plan.length },
  signIns,
  results,
  everyMinute,
  probes: probed,
  readings: noted,
  during: ran,
  fullCopyFinishedAtSecond: copied,
};
mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, "results.json"), JSON.stringify(record, null, 1));

const seconds = (ms: number | null) => (ms === null ? "" : (ms / 1000).toFixed(2));
const lines = [
  `# The busiest hour, played: ${population.subscribers.toLocaleString("en-US")} subscribers${times === 1 ? "" : `, ${times} times as often`}`,
  "",
  `Played ${record.when.slice(0, 16).replace("T", " ")} UTC for ${minutes} ${minutes === 1 ? "minute" : "minutes"} against ${url}.${note ? ` ${note}` : ""}`,
  `The installation held ${population.listings.toLocaleString("en-US")} listings. ${hour.atWork.toLocaleString("en-US")} members were to be at work, and ${hour.readers === 1 ? "one outside system was" : `${hour.readers} outside systems were`} reading the feed. One reader took a full copy of the listings from the start: ${copied === null ? `it had read ${results.copy.answered} pages of 200 when the run ended` : `${results.copy.answered} pages of 200, finished after ${copied.toFixed(0)} seconds`}.`,
  "",
  "Searches, listings opened, saves and readers' checks were each begun at a moment fixed beforehand, answered or not, and are timed from that moment, in seconds. A page of the feed is timed from when it was asked for. Within target counts those answered; the targets are assumptions, and these are measurements, not pass marks.",
  "",
  "| | A minute | Planned | Sent late | Never sent | Answered | Refused | Failed | Timed out | Not answered | Middle | 95 in 100 within | 99 in 100 within | Slowest | Within target |",
  "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  ...kinds.map((kind) => {
    const r = results[kind];
    const rate = kind === "copy" || kind === "checkPage" ? "as they come" : hour.perMinute[kind].toFixed(kind === "search" || kind === "open" ? 0 : 2);
    return `| ${KIND_NAMES[kind]} | ${rate} | ${r.planned} | ${r.sentLate} | ${r.neverSent} | ${r.answered} | ${r.refused} | ${r.failed} | ${r.timedOut} | ${r.notAnswered} | ${seconds(r.ms.middle)} | ${seconds(r.ms.p95)} | ${seconds(r.ms.p99)} | ${seconds(r.ms.slowest)} | ${r.withinTarget === null ? "no target" : `${r.withinTarget} of ${r.answered} (${TARGETS[kind]! / 1000} s)`} |`;
  }),
  "",
  ...kinds.flatMap((kind) => (Object.keys(results[kind].refusals).length ? [`- ${KIND_NAMES[kind]}, not answered as asked: ${Object.entries(results[kind].refusals).map(([what, n]) => `${what} (${n})`).join(", ")}.`] : [])),
  `- Sent late: sent more than a tenth of a second after its moment. For a search, a listing or a check that means the player fell behind; its own clock fell behind by at most ${Math.round(behind)} ms. For a save it means the member's page was still busy with the save before.`,
  "- Never sent: the page a save is made from did not open, or no page came free. These were planned and are counted, but nothing was submitted, so they are not refusals.",
  ...(pagesOfChecks.length ? [`- A reader's check asks what changed and then for the changed listings, fifty at a time: ${(pagesOfChecks.reduce((a, b) => a + b, 0) / pagesOfChecks.length).toFixed(1)} pages a check on average, ${Math.max(...pagesOfChecks)} at most. It is timed as a whole and has no target; the target is for one page.`] : []),
  ...(tooFew ? [`- **${tooFew}**`] : []),
  `- Signing in: ${signIns.signedIn} of ${signIns.asked} members signed in, ${browsers} at a time, before the run began; the middle one took ${seconds(signIns.ms.middle)} s and the slowest ${seconds(signIns.ms.slowest)} s.${signIns.refused ? ` ${signIns.refused} could not: ${firstRefusal}` : ""}`,
  "",
  "## Searches, minute by minute",
  "",
  "By the minute in which each was to be sent. A queue that is growing shows as minutes that get slower.",
  "",
  "| Minute | Planned | Answered | Middle | 95 in 100 within | Slowest | Not answered or refused |",
  "|---:|---:|---:|---:|---:|---:|---:|",
  ...everyMinute.search.map((r, i) => `| ${i + 1} | ${r.planned} | ${r.answered} | ${seconds(r.ms.middle)} | ${seconds(r.ms.p95)} | ${seconds(r.ms.slowest)} | ${r.planned - r.answered} |`),
  "",
  ...(probes.length
    ? ["## Noted every five seconds", "", "| | First | Lowest | Average | Highest | Last | Readings |", "|---|---:|---:|---:|---:|---:|---:|", ...probes.map(({ name }) => ((p) => (p ? `| ${name} | ${p.first} | ${p.lowest} | ${p.average.toFixed(1)} | ${p.highest} | ${p.last} | ${p.readings} |` : `| ${name} | no reading | | | | | 0 |`))(probed[name])), ""]
    : []),
  ...(ran.length ? ["## Run meanwhile", "", ...ran.map((r) => `- ${r.name}: started at minute ${r.startedAtMinute}, took ${r.seconds.toFixed(0)} s, exit ${r.code}. ${r.lastLine}`), ""] : []),
  "## What this does not say",
  "",
  "- How many members a real MLS has at work, or what they do: the rates are assumptions (bench/load-plan.ts).",
  "- Anything about a server other than the one played against, or about real listings: the data is invented.",
  "- What a person waits for a page to draw. A search or a listing is timed until its whole answer has arrived, not until a browser has shown it.",
  "",
];
writeFileSync(path.join(out, "RESULTS.md"), lines.join("\n"));
say(`written to ${out}`);
console.log(lines.slice(7, 9 + kinds.length).join("\n"));
process.exit(0);
