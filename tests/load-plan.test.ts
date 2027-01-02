/*
 * The arithmetic of the load player (bench/load-plan.ts): what the busiest hour is assumed to hold, when
 * each request is sent, and what is said about how a run went. The player itself needs a running
 * installation and is not part of the checks.
 */
import { describe, expect, it } from "vitest";
import { busyHour, byMinute, canStillBeSent, percentile, readersFor, schedule, summarize, writeOffUnsent, type Outcome, type Sample } from "../bench/load-plan";

describe("the busiest hour", () => {
  it("is what the assumptions say for 1,000 and for 15,000 subscribers", () => {
    expect(busyHour(1000)).toMatchObject({ atWork: 100, readers: 5, checksEvery: 15, perMinute: { search: 60, open: 120 } });
    expect(busyHour(15000)).toMatchObject({ atWork: 1500, readers: 50, checksEvery: 15, perMinute: { search: 900, open: 1800 } });
    // 2.7 saves a subscriber in a month, a sixtieth of them in the busiest hour.
    expect(busyHour(15000).perMinute.save).toBeCloseTo(11.25);
    // Fifty readers, each checking every fifteen minutes.
    expect(busyHour(15000).perMinute.check).toBeCloseTo(50 / 15);
  });

  it("has the feed read by five systems for 1,000 subscribers and fifty for 15,000, and on the line between and beyond", () => {
    expect([100, 1000, 5000, 15000].map(readersFor)).toEqual([2, 5, 18, 50]);
    expect(readersFor(3)).toBe(2);
    expect(readersFor(30000)).toBe(98);
  });

  it("has someone at work, however small the MLS", () => {
    expect(busyHour(3)).toMatchObject({ atWork: 1 });
  });

  it("sends the requests more often, and changes nobody, when played several times over", () => {
    const [once, four] = [busyHour(5000), busyHour(5000, 4)];
    expect(four.perMinute.search).toBe(once.perMinute.search * 4);
    expect(four.perMinute.save).toBeCloseTo(once.perMinute.save * 4);
    expect(four.checksEvery).toBe(once.checksEvery / 4);
    expect([four.atWork, four.readers]).toEqual([once.atWork, once.readers]);
  });
});

describe("the moments requests are sent", () => {
  const nobody = { readers: 0, checksEvery: 15 };

  it("are settled by the rates, the length and the seed, and so can be played again", () => {
    const hour = busyHour(1000);
    expect(schedule(hour, 10, 1)).toEqual(schedule(hour, 10, 1));
    expect(schedule(hour, 10, 2)).not.toEqual(schedule(hour, 10, 1));
  });

  it("come as often as the rate says, within what chance allows, and all inside the run", () => {
    const plan = schedule({ ...nobody, perMinute: { search: 600, open: 0, save: 0, check: 0 } }, 10, 3);
    // 6,000 are expected, give or take about 77: five times that is allowed.
    expect(plan.length).toBeGreaterThan(5600);
    expect(plan.length).toBeLessThan(6400);
    expect(plan.every((p) => p.kind === "search" && p.at >= 0 && p.at < 600_000)).toBe(true);
  });

  it("are in order, every kind together, each kind numbered from 0", () => {
    const plan = schedule({ readers: 6, checksEvery: 1, perMinute: { search: 60, open: 120, save: 6, check: 6 } }, 5, 1);
    expect(plan.every((p, i) => i === 0 || p.at >= plan[i - 1].at)).toBe(true);
    for (const kind of ["search", "open", "save", "check"] as const) {
      const ofKind = plan.filter((p) => p.kind === kind);
      expect(ofKind.length).toBeGreaterThan(0);
      expect(ofKind.map((p) => p.n)).toEqual(ofKind.map((_, i) => i));
    }
  });

  it("plan nothing for members whose rate is nothing", () => {
    expect(schedule({ ...nobody, perMinute: { search: 0, open: 0, save: 0, check: 0 } }, 60, 1)).toEqual([]);
  });

  it("have every feed reader check once in fifteen minutes, each at its own moment", () => {
    const checks = schedule(busyHour(1000), 15, 1).filter((p) => p.kind === "check");
    expect(checks.map((p) => p.reader).sort()).toEqual([0, 1, 2, 3, 4]);
    // Five readers in fifteen minutes: three minutes apart.
    expect(checks.slice(1).map((p, i) => Math.round(p.at - checks[i].at))).toEqual([180_000, 180_000, 180_000, 180_000]);
    expect(schedule(busyHour(15000), 15, 1).filter((p) => p.kind === "check")).toHaveLength(50);
  });

  it("have each reader check again fifteen minutes after its last, for as long as the run lasts", () => {
    const checks = schedule(busyHour(1000), 60, 7).filter((p) => p.kind === "check");
    expect(checks).toHaveLength(20);
    for (let reader = 0; reader < 5; reader++) {
      const its = checks.filter((p) => p.reader === reader).map((p) => p.at);
      expect(its).toHaveLength(4);
      expect(its.slice(1).map((at, i) => Math.round(at - its[i]))).toEqual([900_000, 900_000, 900_000]);
    }
  });

  it("have readers check that many times as often when the hour is played several times over", () => {
    expect(schedule(busyHour(1000, 5), 15, 1).filter((p) => p.kind === "check")).toHaveLength(25);
  });
});

describe("what is said about a run", () => {
  const asked = (planned: number, sent: number | null, finished: number | null, outcome: Outcome, said?: string): Sample => ({ kind: "search", planned, sent, finished, outcome, said });

  it("times a request from the moment it was to be sent, not from when it was", () => {
    // Both were sent on time. The second waited 28 seconds in the installation's queue and was answered in two.
    const summary = summarize([asked(1000, 1000, 1500, "answered"), asked(2000, 2000, 32_000, "answered")], 2000);
    expect(summary.ms).toMatchObject({ middle: 500, slowest: 30_000 });
    expect([summary.answered, summary.withinTarget, summary.sentLate]).toEqual([2, 1, 0]);
  });

  it("counts a request sent late, and still times it from its moment", () => {
    const summary = summarize([asked(1000, 1400, 1600, "answered")], 2000);
    expect([summary.sentLate, summary.ms.slowest]).toEqual([1, 600]);
  });

  it("counts what was never sent apart from what was refused or sent late, and gives it no time of sending", () => {
    // Three saves were planned. One was made late; the pages the other two are made from never opened.
    const summary = summarize(
      [asked(1000, 9000, 9500, "answered"), asked(2000, null, null, "never sent", "the edit page did not open"), asked(3000, null, null, "never sent", "the edit page did not open")],
      3000,
    );
    expect(summary).toMatchObject({ planned: 3, sentLate: 1, neverSent: 2, answered: 1, refused: 0, notAnswered: 0 });
    expect(summary.refusals).toEqual({ "the edit page did not open": 2 });
  });

  it("writes off at the end what was never sent, and lets none of it be sent afterwards", () => {
    // Three saves when the run ends: one whose page is still opening, one submitted and not yet answered, one answered.
    const [opening, submitted, done] = [asked(1000, null, null, "not answered"), asked(2000, 2100, null, "not answered"), asked(3000, 3000, 3400, "answered")];
    expect([opening, submitted, done].map(canStillBeSent)).toEqual([true, false, false]);
    expect(writeOffUnsent([opening, submitted, done], "its page was still opening when the run ended")).toBe(1);
    expect(opening).toMatchObject({ outcome: "never sent", sent: null, finished: null, said: "its page was still opening when the run ended" });
    // The page turning up late changes nothing: the save may no longer be sent, so what was written stands.
    expect(canStillBeSent(opening)).toBe(false);
    expect([submitted.outcome, done.outcome]).toEqual(["not answered", "answered"]);
    expect(writeOffUnsent([opening, submitted, done], "again")).toBe(0);
  });

  it("counts everything planned, whatever became of it", () => {
    const summary = summarize(
      [asked(0, 0, 100, "answered"), asked(0, 0, 200, "refused", "answered 500"), asked(0, 0, 300, "refused", "answered 500"), asked(0, 0, 400, "failed", "ECONNRESET"), asked(0, 0, 60_000, "timed out"), asked(0, 0, null, "not answered")],
      2000,
    );
    expect(summary).toMatchObject({ planned: 6, answered: 1, refused: 2, failed: 1, timedOut: 1, notAnswered: 1, neverSent: 0 });
    expect(summary.refusals).toEqual({ "answered 500": 2, ECONNRESET: 1, "timed out": 1, "not answered": 1 });
    // Only what was answered has a time.
    expect(summary.ms).toEqual({ middle: 100, p95: 100, p99: 100, slowest: 100 });
  });

  it("says nothing of speed when nothing was answered", () => {
    expect(summarize([asked(0, 0, null, "not answered")], 2000).ms).toEqual({ middle: null, p95: null, p99: null, slowest: null });
  });

  it("holds a reader's whole check to no target: it is many pages, and the target is for one", () => {
    const summary = summarize([asked(0, 0, 9000, "answered")], null);
    expect([summary.answered, summary.withinTarget, summary.ms.slowest]).toEqual([1, null, 9000]);
  });

  it("puts each request in the minute it was to be sent, so a growing queue shows", () => {
    const minutes = byMinute([asked(10_000, 10_000, 11_000, "answered"), asked(70_000, 70_000, 95_000, "answered"), asked(119_999, 119_999, null, "not answered")], 3, 2000);
    expect(minutes.map((m) => [m.planned, m.answered, m.ms.slowest])).toEqual([[1, 1, 1000], [2, 1, 25_000], [0, 0, null]]);
  });

  it("finds the value that a share of the numbers fall within", () => {
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    expect([percentile(hundred, 0.5), percentile(hundred, 0.95), percentile(hundred, 0.99), percentile(hundred, 1)]).toEqual([50, 95, 99, 100]);
    expect(percentile([], 0.95)).toBeNull();
  });
});
