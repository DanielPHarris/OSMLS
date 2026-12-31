/*
 * AI reading of remarks, against the test database and the stand-in provider,
 * which calls nobody: that it is the MLS's choice and only where the server has
 * a provider; that the AI decides only whether and which words; that the
 * built-in rules answer whenever it cannot; and that the month's limit holds.
 */
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, pool } from "../src/db";
import { aiUsage, fairHousingSettings, member, type Member } from "../src/db/schema";
import type { askAi } from "../src/lib/ai-provider";
import { withBrokerage } from "../src/lib/brokerage";
import { aiReadingStatus, readRemarks, readWithAi, remarksReader } from "../src/lib/fair-housing-ai";
import { getFairHousingSettingsHistory, latestFairHousingSettings, saveFairHousingSettings } from "../src/lib/fair-housing-settings";
import { createListing } from "../src/lib/listings";

type Loaded = NonNullable<Awaited<ReturnType<typeof withBrokerage<Member>>>>;
let agent: Loaded;
let outsider: Loaded;
let staff: Loaded;
let listingKey: string;

const run = Date.now();
const STAND_IN = "Stand-in for tests (sends nothing)";
/** What a page asks: by default a draft's remarks, on a page that named the provider the server has. */
const says = (remarks: unknown, where: { provider?: unknown; listing?: string | null } = {}) => ({ remarks, provider: STAND_IN, listing: null, ...where });

const asInstalled = async () => {
  await db.delete(fairHousingSettings).where(sql`"Version" > 1`);
  await db.delete(aiUsage);
};
/** AI reading on, with this limit, as the next version. */
const aiOn = async (limit: number) => saveFairHousingSettings(staff, "ai", String(limit), (await latestFairHousingSettings()).version, "AI reading for the test");
const counted = async () => {
  const { checks, unanswered, overLimit } = await aiReadingStatus();
  return { checks, unanswered, overLimit };
};

beforeAll(async () => {
  const members = await db.select().from(member);
  const loaded = async (id: string) => (await withBrokerage(db, members.find((m) => m.MemberMlsId === id)!))!;
  [agent, outsider, staff] = [await loaded("AG1001"), await loaded("AG2001"), await loaded("ST0001")];
  const listing = await createListing(agent, {
    StandardStatus: "Active", PropertyType: "Residential", ListPrice: "410000", ListingContractDate: "2026-01-01", ExpirationDate: "2999-12-31",
    StreetNumber: "15", StreetName: `Reader Way ${run}`, City: `Reading${run}`, StateOrProvince: "WA", PostalCode: "96577",
    BedroomsTotal: "3", BathroomsTotalInteger: "2", Latitude: "26.6", Longitude: "86.6", PublicRemarks: "A new roof.",
  });
  listingKey = listing.ListingKey;
});
beforeEach(async () => {
  await asInstalled();
  vi.stubEnv("AI_PROVIDER", "stand-in");
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await asInstalled();
  await pool.end();
});

describe("what the AI decides", () => {
  const answers = (answer: { flag: boolean; phrase: string }) => (async () => ({ ok: true, answer, inputTokens: 500, outputTokens: 20 })) as unknown as typeof askAi;
  const REMARKS = "A new roof. Perfect for a young couple.";

  it("is whether to remind, and which of the writer's words: the sentence is OSMLS's", async () => {
    expect(await readWithAi(REMARKS, answers({ flag: true, phrase: "Perfect for a young couple" }))).toEqual({
      reading: { read: true, reminder: { phrase: "Perfect for a young couple", message: "\u201cPerfect for a young couple\u201d may suggest a preference for who should live in the home. Consider describing the home instead." } },
      inputTokens: 500,
      outputTokens: 20,
    });
    expect((await readWithAi(REMARKS, answers({ flag: false, phrase: "" }))).reading).toEqual({ read: true, reminder: null });
    // Words given with "no" are not shown: there is nothing to remind about.
    expect((await readWithAi(REMARKS, answers({ flag: false, phrase: "young couple" }))).reading).toEqual({ read: true, reminder: null });
  });

  it("counts as no reading when it says yes and cannot show where", async () => {
    for (const phrase of ["", "  ", "perfect for a young couple", "Perfect for a young  couple", "ideal for newlyweds"]) {
      expect((await readWithAi(REMARKS, answers({ flag: true, phrase }))).reading, phrase).toEqual({ read: false });
    }
  });

  it("counts as no reading when the provider fails, for whatever reason", async () => {
    for (const why of ["not set up", "timed out", "refused", "failed", "malformed"] as const) {
      const fails = (async () => ({ ok: false, why })) as unknown as typeof askAi;
      expect(await readWithAi(REMARKS, fails), why).toEqual({ reading: { read: false }, inputTokens: 0, outputTokens: 0 });
    }
  });
});

describe("choosing AI reading", () => {
  it("is not possible on a server with no provider", async () => {
    vi.stubEnv("AI_PROVIDER", "");
    await expect(saveFairHousingSettings(staff, "ai", "500", 1, "Trying")).rejects.toThrow("This server has no AI provider set up.");
    expect(await latestFairHousingSettings()).toMatchObject({ version: 1, reader: "rules" });
    expect((await aiReadingStatus()).provider).toBeNull();
  });

  it("is the MLS's setting, with a monthly limit, changed with a reason and on record", async () => {
    await expect(saveFairHousingSettings(agent, "ai", "500", 1, "An agent trying")).rejects.toThrow("Not found.");
    for (const limit of ["", "0", "-5", "2.5", "many", "10000001"]) {
      await expect(saveFairHousingSettings(staff, "ai", limit, 1, "A limit"), limit).rejects.toThrow(/Give a whole number of checks a month/);
    }
    expect(await saveFairHousingSettings(staff, "ai", " 500 ", 1, "A better reader")).toEqual({ version: 2, reader: "ai", aiMonthlyLimit: 500 });
    // Saving what is already so adds no version. A different limit is a change.
    expect(await saveFairHousingSettings(staff, "ai", "500", 2, "Again")).toMatchObject({ version: 2 });
    expect(await saveFairHousingSettings(staff, "ai", "800", 2, "More use than expected")).toEqual({ version: 3, reader: "ai", aiMonthlyLimit: 800 });
    // Going back to the rules asks for no limit and keeps the one there was.
    expect(await saveFairHousingSettings(staff, "rules", "", 3, "Back to the rules")).toEqual({ version: 4, reader: "rules", aiMonthlyLimit: 800 });
    expect((await getFairHousingSettingsHistory(staff))!.map((h) => [h.version, h.reader, h.aiMonthlyLimit])).toEqual([[4, "rules", 800], [3, "ai", 800], [2, "ai", 500], [1, "rules", 10000]]);
  });

  it("decides how a page reads its remarks box", async () => {
    expect(await remarksReader(null)).toEqual({ reader: "rules" });
    await aiOn(50);
    expect(await remarksReader(null)).toEqual({ reader: "ai", provider: STAND_IN, listing: null });
    expect(await remarksReader(listingKey)).toEqual({ reader: "ai", provider: STAND_IN, listing: listingKey });
    // The key taken away: the rules read, and the writer is not told an AI service does.
    vi.stubEnv("AI_PROVIDER", "");
    expect(await remarksReader(null)).toEqual({ reader: "rules" });
    vi.stubEnv("AI_PROVIDER", "stand-in");
    await saveFairHousingSettings(staff, "off", "", 2, "Another tool is used");
    expect(await remarksReader(null)).toBeNull();
  });
});

describe("reading remarks as they are written", () => {
  it("is for active members, and asks the AI only where the MLS has chosen it", async () => {
    expect(await readRemarks(null, says("A young couple will love it."))).toBeNull();
    expect(await readRemarks({ ...agent, MemberStatus: "Inactive" }, says("A young couple will love it."))).toBeNull();
    // As installed, the built-in rules read, in the browser. Nothing is asked or counted here.
    expect(await readRemarks(agent, says("A young couple will love it."))).toEqual({ reader: "rules" });
    expect(await counted()).toEqual({ checks: 0, unanswered: 0, overLimit: 0 });
  });

  it("gives the AI's reminder, or none, and counts each check", async () => {
    await aiOn(50);
    expect(await readRemarks(agent, says("A new roof. A young couple will love this street."))).toEqual({
      reader: "ai",
      reminder: { phrase: "young couple", message: "\u201cyoung couple\u201d may suggest a preference for who should live in the home. Consider describing the home instead." },
    });
    expect(await readRemarks(staff, says("A new roof and a fenced yard.", { listing: listingKey }))).toEqual({ reader: "ai", reminder: null });
    // Nothing written is nothing to read.
    expect(await readRemarks(agent, says("   "))).toEqual({ reader: "ai", reminder: null });
    expect(await counted()).toEqual({ checks: 2, unanswered: 0, overLimit: 0 });
    expect(await aiReadingStatus()).toMatchObject({ provider: { label: STAND_IN }, month: expect.stringMatching(/^\d{4}-\d{2}$/) });
    expect((await aiReadingStatus()).inputTokens).toBeGreaterThan(0);
    // Numbers only: nothing of the remarks or the answer is anywhere in the row.
    const [row] = await db.select().from(aiUsage);
    expect(Object.keys(row).sort()).toEqual(["Checks", "InputTokens", "Month", "OutputTokens", "OverLimit", "Unanswered"]);
  });

  it("hands over to the built-in rules whenever the AI cannot answer", async () => {
    await aiOn(50);
    for (const remarks of ["No kids. provider outage", "No kids. provider refuses", "No kids. provider misquotes"]) {
      expect(await readRemarks(agent, says(remarks)), remarks).toEqual({ reader: "rules" });
    }
    expect(await counted()).toEqual({ checks: 3, unanswered: 3, overLimit: 0 });
    // Not remarks at all, or longer than remarks can be: not sent.
    expect(await readRemarks(agent, says(42))).toEqual({ reader: "rules" });
    expect(await readRemarks(agent, says("x".repeat(4001)))).toEqual({ reader: "rules" });
    // The key taken away while AI reading is still the setting.
    vi.stubEnv("AI_PROVIDER", "");
    expect(await readRemarks(agent, says("A young couple will love it."))).toEqual({ reader: "rules" });
    expect(await counted()).toEqual({ checks: 3, unanswered: 3, overLimit: 0 });
  });

  it("asks only for someone who may write those remarks, and nobody else spends a check", async () => {
    await aiOn(50);
    const FLAGGED = "A young couple will love it.";
    // A draft is an agent's. MLS staff and brokerage staff have none.
    expect(await readRemarks(staff, says(FLAGGED))).toEqual({ reader: "rules" });
    expect(await readRemarks({ ...agent, OsmlsRole: "brokerage" }, says(FLAGGED))).toEqual({ reader: "rules" });
    // A listing: its agent and MLS staff may change it. Another brokerage's agent, and brokerage staff with no position over it, may not.
    expect(await readRemarks(outsider, says(FLAGGED, { listing: listingKey }))).toEqual({ reader: "rules" });
    expect(await readRemarks({ ...agent, OsmlsRole: "brokerage", OsmlsPositions: [], OsmlsAssists: [] }, says(FLAGGED, { listing: listingKey }))).toEqual({ reader: "rules" });
    // A listing that is not there, and something that is not a listing's key.
    expect(await readRemarks(agent, says(FLAGGED, { listing: "00000000-0000-4000-8000-000000000000" }))).toEqual({ reader: "rules" });
    expect(await readRemarks(agent, says(FLAGGED, { listing: "not a key" }))).toEqual({ reader: "rules" });
    expect(await counted()).toEqual({ checks: 0, unanswered: 0, overLimit: 0 });

    expect((await readRemarks(agent, says(FLAGGED, { listing: listingKey })))?.reader).toBe("ai");
    expect((await readRemarks(staff, says(FLAGGED, { listing: listingKey })))?.reader).toBe("ai");
    expect((await readRemarks(agent, says(FLAGGED)))?.reader).toBe("ai");
    expect(await counted()).toEqual({ checks: 3, unanswered: 0, overLimit: 0 });
  });

  it("sends nothing from a page that named a different provider from the one the server now has", async () => {
    await aiOn(50);
    for (const provider of ["OpenAI", "Anthropic", "", undefined, 7]) {
      expect(await readRemarks(agent, says("A young couple will love it.", { provider })), String(provider)).toEqual({ reader: "rules" });
    }
    expect(await counted()).toEqual({ checks: 0, unanswered: 0, overLimit: 0 });
    expect((await readRemarks(agent, says("A young couple will love it.")))?.reader).toBe("ai");
  });

  it("stops asking at the month's limit, and says how often the rules answered instead", async () => {
    await aiOn(2);
    const ask = () => readRemarks(agent, says("A young couple will love it."));
    expect((await ask())?.reader).toBe("ai");
    expect((await ask())?.reader).toBe("ai");
    expect(await ask()).toEqual({ reader: "rules" });
    expect(await ask()).toEqual({ reader: "rules" });
    expect(await counted()).toEqual({ checks: 2, unanswered: 0, overLimit: 2 });
    // Raising the limit lets it ask again.
    await aiOn(3);
    expect((await ask())?.reader).toBe("ai");
    expect(await counted()).toEqual({ checks: 3, unanswered: 0, overLimit: 2 });
  });

  it("holds the limit when many members are writing at once", async () => {
    await aiOn(4);
    const answers = await Promise.all(Array.from({ length: 12 }, () => readRemarks(agent, says("A young couple will love it."))));
    expect(answers.filter((a) => a?.reader === "ai")).toHaveLength(4);
    expect(await counted()).toEqual({ checks: 4, unanswered: 0, overLimit: 8 });
  });
});
