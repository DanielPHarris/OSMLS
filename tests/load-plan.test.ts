/*
 * The arithmetic of the load player (bench/load-plan.ts): what the busiest hour is assumed to hold, when
 * each request is sent, and what is said about how a run went. The player itself needs a running
 * installation and is not part of the checks.
 */
import { describe, expect, it } from "vitest";
import { busyHour, byMinute, percentile, schedule, summarize, type Outcome, type Sample } from "../bench/load-plan";

describe("the busiest hour", () => {
  it("is what the assumptions say for 1,000 and for 15,000 subscribers", () => {
    expect(busyHour(1000)).toMatchObject({ atWork: 100, readers: 4, perMinute: { search: 60, open: 120 } });
    expect(busyHour(15000)).toMatchObject({ atWork: 1500, readers: 50, perMinute: { search: 900, open: 1800 } });
    // 2.7 saves a subscriber in a month, a sixtieth of them in the busiest hour.
    expect(busyHour(15000).perMinute.save).toBeCloseTo(11.25);
    // Fifty readers, each asking every fifteen minutes.
    expect(busyHour(15000).perMinute.changes).toBeCloseTo(50 / 15);
  });

  it("has someone at work and something reading the feed, however small the MLS", () => {
    expect(busyHour(3)).toMatchObject({ atWork: 1, readers: 1 });
  });

  it("sends the requests more often, and changes nobody, when played several times over", () => {
    const [once, four] = [busyHour(5000), busyHour(5000, 4)];
    expect(four.perMinute.search).toBe(once.perMinute.search * 4);
    expect(four.perMinute.save).toBeCloseTo(once.perMinute.save * 4);
    expect([four.atWork, four.readers]).toEqual([once.atWork, once.readers]);
  });
});

describe("the moments requests are sent", () => {
  it("are settled by the rates, the length and the seed, and so can be played again", () => {
    const rates = busyHour(1000).perMinute;
    expect(schedule(rates, 10, 1)).toEqual(schedule(rates, 10, 1));
    expect(schedule(rates, 10, 2)).not.toEqual(schedule(rates, 10, 1));
  });

  it("come as often as the rate says, within what chance allows, and all inside the run", () => {
    const plan = schedule({ search: 600, open: 0, save: 0, changes: 0 }, 10, 3);
    // 6,000 are expected, give or take about 77: five times that is allowed.
    expect(plan.length).toBeGreaterThan(5600);
    expect(plan.length).toBeLessThan(6400);
    expect(plan.every((p) => p.kind === "search" && p.at >= 0 && p.at < 600_000)).toBe(true);
  });

  it("are in order, every kind together, each kind numbered from 0", () => {
    const plan = schedule({ search: 60, open: 120, save: 6, changes: 6 }, 5, 1);
    expect(plan.every((p, i) => i === 0 || p.at >= plan[i - 1].at)).toBe(true);
    for (const kind of ["search", "open", "save", "changes"] as const) {
      const ofKind = plan.filter((p) => p.kind === kind);
      expect(ofKind.length).toBeGreaterThan(0);
      expect(ofKind.map((p) => p.n)).toEqual(ofKind.map((_, i) => i));
    }
  });

  it("plans nothing of a kind whose rate is nothing", () => {
    expect(schedule({ search: 0, open: 0, save: 0, changes: 0 }, 60, 1)).toEqual([]);
  });
});

describe("what is said about a run", () => {
  const asked = (planned: number, sent: number, finished: number | null, outcome: Outcome, said?: string): Sample => ({ kind: "search", planned, sent, finished, outcome, said });

  it("times a request from the moment it was to be sent, not from when it was", () => {
    // Both were sent on time. The second waited 28 seconds in the installation's queue and was answered in two.
    const summary = summarize([asked(1000, 1000, 1500, "answered"), asked(2000, 2000, 32_000, "answered")], 2000);
    expect(summary.ms).toMatchObject({ middle: 500, slowest: 30_000 });
    expect([summary.answered, summary.withinTarget, summary.sentLate]).toEqual([2, 1, 0]);
  });

  it("counts a request the player itself sent late, and still times it from its moment", () => {
    const summary = summarize([asked(1000, 1400, 1600, "answered")], 2000);
    expect([summary.sentLate, summary.ms.slowest]).toEqual([1, 600]);
  });

  it("counts everything planned, whatever became of it", () => {
    const summary = summarize(
      [asked(0, 0, 100, "answered"), asked(0, 0, 200, "refused", "answered 500"), asked(0, 0, 300, "refused", "answered 500"), asked(0, 0, 400, "failed", "ECONNRESET"), asked(0, 0, 60_000, "timed out"), asked(0, 0, null, "not answered")],
      2000,
    );
    expect(summary).toMatchObject({ planned: 6, answered: 1, refused: 2, failed: 1, timedOut: 1, notAnswered: 1 });
    expect(summary.refusals).toEqual({ "answered 500": 2, ECONNRESET: 1, "timed out": 1, "not answered": 1 });
    // Only what was answered has a time.
    expect(summary.ms).toEqual({ middle: 100, p95: 100, p99: 100, slowest: 100 });
  });

  it("says nothing of speed when nothing was answered", () => {
    expect(summarize([asked(0, 0, null, "not answered")], 2000).ms).toEqual({ middle: null, p95: null, p99: null, slowest: null });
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
