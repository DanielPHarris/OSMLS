import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { aiUsage } from "../db/schema";
import { isActive } from "./access";
import { aiProvider, askAi, type AiProvider } from "./ai-provider";
import { latestFairHousingSettings } from "./fair-housing-settings";
import type { RemarksReader } from "./fair-housing";
import { canEdit, getListing, localDate, type Actor } from "./listings";
import type { StandardStatus } from "./lookups";
import { currentSettings } from "./market-time";
import { isTerminal } from "./rules/status";

/*
 * The optional second reader of remarks for fair-housing wording: an AI
 * provider the MLS has an account with, asked one question as the remarks are
 * written. It is still advice to the person writing and nothing more. See
 * fair-housing.ts for what the reminders are, and are not.
 *
 * One reader at a time. Where the MLS has chosen AI reading and the server has
 * a provider, the AI's reminder is shown and the built-in rules' are not. The
 * rules answer instead, with nobody doing anything, whenever the AI cannot:
 * no provider, the month's limit reached, a time limit, an error, a refusal,
 * an answer that is not the shape asked for, or one that points at words that
 * are not in the remarks. They also answer for anyone who may not write the
 * listing, and on a page that named a different provider from the one the
 * server now has: remarks go only where the writer was told they go.
 *
 * What the AI decides is small on purpose: whether to point something out, and
 * which of the writer's own words. OSMLS checks those words are in the remarks
 * exactly, and writes the sentence around them itself.
 *
 * Sent to the provider: the remarks as typed, and the instruction below.
 * Nothing else about the listing, the member or the MLS. Kept here: a count
 * for the month. No remarks and no answers.
 */

/**
 * The instruction, exactly as it was tested. It has a version because what it
 * says decides what agents are reminded about: change the wording, change the
 * number, and test it again before it ships.
 */
export const AI_INSTRUCTION_VERSION = 3;
const INSTRUCTION = `You are checking one real-estate listing remark for fair-housing wording, the way a checker built into a listing-entry screen would. A flag shows the writer a gentle, advisory reminder; it is not a finding that anything is unlawful.

Flag the remark only if an ordinary reader would take it to state or suggest a preference, limitation or discrimination about WHO may live there, who is wanted, or who belongs in the neighbourhood or community, based on race, colour, religion, sex, disability, familial status (children, families, pregnancy), national origin, age, marital status, sexual orientation, or source of income (for example refusing housing vouchers). The suggestion counts even when no group is named outright. This includes:
- saying which kind of household the home suits or is meant for, when that turns on one of those characteristics ("perfect for a young couple", "ideal for empty nesters", "perfect for a growing family", "families with children preferred");
- describing the neighbourhood or community by who lives there or who it suits ("family-friendly neighborhood").

Do not flag:
- the word "family" naming the property or its type ("family home", "single-family home", "family room"), or rooms and features named for who might use them ("playroom", "nursery", "in-law suite");
- a feature described by how anyone might use or enjoy it, children and pets included ("a yard the kids and the dog will love");
- an interest, hobby, occupation or purpose the home suits ("for the golfer", "for a home business", "for first-time buyers");
- rules that apply to everyone, nearby places such as schools, parks and churches, or lawful programmes ("Section 8 accepted", a lawfully described 55+ community, a wheelchair ramp, a pet or smoking rule).

Answer with flag true or false. For true, give the words that concern you copied exactly from the remark as one unbroken stretch; for false, an empty phrase.`;

const ANSWER = {
  name: "verdict",
  schema: { type: "object", properties: { flag: { type: "boolean" }, phrase: { type: "string" } }, required: ["flag", "phrase"], additionalProperties: false },
  check: z.object({ flag: z.boolean(), phrase: z.string() }),
};

/** The longest remarks a listing can have (listing-input.ts). Nothing longer is read. */
export const MAX_REMARKS = 4000;

export type AiReminder = { phrase: string; message: string };
/** `read: false` means the AI did not answer for this text, and the built-in rules do. */
export type AiReading = { read: true; reminder: AiReminder | null } | { read: false };

/** The sentence is OSMLS's own. Only the quoted words come from the AI, and they are the writer's. */
const said = (phrase: string): AiReminder => ({
  phrase,
  message: `\u201c${phrase}\u201d may suggest a preference for who should live in the home. Consider describing the home instead.`,
});

type Asked = { reading: AiReading; inputTokens: number; outputTokens: number };

/** One reading of some remarks by the provider, checked. `ask` is for tests. */
export async function readWithAi(remarks: string, ask: typeof askAi = askAi): Promise<Asked> {
  const reply = await ask({ instruction: INSTRUCTION, text: remarks, answer: ANSWER });
  if (!reply.ok) return { reading: { read: false }, inputTokens: 0, outputTokens: 0 };
  const tokens = { inputTokens: reply.inputTokens, outputTokens: reply.outputTokens };
  const { flag, phrase } = reply.answer;
  if (!flag) return { reading: { read: true, reminder: null }, ...tokens };
  // It says there is something and cannot show where: that is a failed check, not a clean one.
  if (!phrase.trim() || !remarks.includes(phrase)) return { reading: { read: false }, ...tokens };
  return { reading: { read: true, reminder: said(phrase) }, ...tokens };
}

/** The month the limit is counted in: the MLS's own calendar. */
const thisMonth = async (): Promise<string> => localDate(new Date(), (await currentSettings()).timeZone).slice(0, 7);

/**
 * How the remarks box on a page is read, decided when the page is made: not at
 * all, by the built-in rules, or by the AI. AI only where the MLS has chosen it
 * and this server has a provider. At the month's limit the page still says AI,
 * because the writer was told an AI service reads the box, and each reading
 * then comes back as the rules'.
 */
export async function remarksReader(listing: string | null): Promise<RemarksReader | null> {
  const settings = await latestFairHousingSettings();
  if (settings.reader === "off") return null;
  const provider = settings.reader === "ai" ? aiProvider() : null;
  return provider ? { reader: "ai", provider: provider.label, listing } : { reader: "rules" };
}

/**
 * Whether these are remarks the member may write: a draft, which only an agent
 * has (drafts.ts), or a listing they may change, as its edit page decides. A
 * check costs the MLS money, so nobody else causes one.
 */
async function mayWriteRemarks(actor: Actor, listing: string | null): Promise<boolean> {
  if (listing === null) return actor.OsmlsRole === "agent";
  const found = await getListing(listing, actor);
  if (!found || !canEdit(actor, found.listing)) return false;
  return actor.OsmlsRole === "staff" || !isTerminal(found.listing.StandardStatus as StandardStatus);
}

export type ReadingAnswer = { reader: "ai"; reminder: AiReminder | null } | { reader: "rules" };

const RULES: ReadingAnswer = { reader: "rules" };

/** What a page asks: the remarks, the provider it told the writer about, and whose remarks they are. */
export type ReadingAsked = { remarks: unknown; provider: unknown; listing: string | null };

/**
 * Reads remarks as they are written, for the page. Answers with the AI's
 * reminder (or none), or says the built-in rules should answer, which the page
 * then does by itself. Null for anyone who is not an active member.
 */
export async function readRemarks(actor: Actor | null, asked: ReadingAsked, ask: typeof askAi = askAi): Promise<ReadingAnswer | null> {
  if (!actor || !isActive(actor)) return null;
  const { remarks, listing } = asked;
  if (typeof remarks !== "string" || remarks.length > MAX_REMARKS) return RULES;
  const settings = await latestFairHousingSettings();
  const provider = settings.reader === "ai" ? aiProvider() : null;
  // The page named a provider when it opened. If that is no longer the one, nothing is sent from that page.
  if (!provider || asked.provider !== provider.label) return RULES;
  if (!(await mayWriteRemarks(actor, listing))) return RULES;
  // Nothing written is nothing to read, and not a check.
  if (!remarks.trim()) return { reader: "ai", reminder: null };

  const month = await thisMonth();
  // Counted before it is sent, in one statement, so that many members writing at once cannot go past the limit together.
  const [counted] = await db
    .insert(aiUsage)
    .values({ Month: month, Checks: 1 })
    .onConflictDoUpdate({ target: aiUsage.Month, set: { Checks: sql`${aiUsage.Checks} + 1` }, setWhere: sql`${aiUsage.Checks} < ${settings.aiMonthlyLimit}` })
    .returning({ checks: aiUsage.Checks });
  if (!counted) {
    await db.update(aiUsage).set({ OverLimit: sql`${aiUsage.OverLimit} + 1` }).where(eq(aiUsage.Month, month));
    return RULES;
  }

  const { reading, inputTokens, outputTokens } = await readWithAi(remarks, ask);
  await db
    .update(aiUsage)
    .set({
      Unanswered: sql`${aiUsage.Unanswered} + ${reading.read ? 0 : 1}`,
      InputTokens: sql`${aiUsage.InputTokens} + ${inputTokens}`,
      OutputTokens: sql`${aiUsage.OutputTokens} + ${outputTokens}`,
    })
    .where(eq(aiUsage.Month, month));
  return reading.read ? { reader: "ai", reminder: reading.reminder } : RULES;
}

export type AiReadingStatus = {
  /** The provider this server is set up with, or null. */
  provider: Pick<AiProvider, "label" | "model"> | null;
  month: string;
  checks: number;
  unanswered: number;
  overLimit: number;
  inputTokens: number;
  outputTokens: number;
};

/** For the settings page: whether a provider is connected, and this month's count. */
export async function aiReadingStatus(): Promise<AiReadingStatus> {
  const month = await thisMonth();
  const [row] = await db.select().from(aiUsage).where(eq(aiUsage.Month, month));
  const provider = aiProvider();
  return {
    provider: provider && { label: provider.label, model: provider.model },
    month,
    checks: row?.Checks ?? 0,
    unanswered: row?.Unanswered ?? 0,
    overLimit: row?.OverLimit ?? 0,
    inputTokens: row?.InputTokens ?? 0,
    outputTokens: row?.OutputTokens ?? 0,
  };
}
