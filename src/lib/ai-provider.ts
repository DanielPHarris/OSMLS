import type { z } from "zod";

/*
 * The one connection OSMLS has to an AI provider. It is optional: an
 * installation with no provider set works fully, and nothing here is loaded.
 *
 * One question goes in: an instruction, a text, and the shape the answer must
 * have. A checked answer comes out, or a failure. A failure is never an error
 * to the caller, who must have something else to do (for fair-housing
 * reminders, the built-in rules). There are no automatic retries: a second try
 * is a second charge, and the person waiting has moved on.
 *
 * Two providers, each with the one model that was tested, and the MLS's own
 * account with it. The operator sets AI_PROVIDER and AI_API_KEY in the
 * server's environment, the way email is set up. The key is read from there
 * and nowhere else: it is not in the database and no screen shows it.
 *
 * Only fair-housing-ai.ts uses this.
 */

export type AiProvider = { name: "openai" | "anthropic" | "stand-in"; label: string; model: string };

const PROVIDERS: Record<AiProvider["name"], Omit<AiProvider, "name">> = {
  openai: { label: "OpenAI", model: "gpt-6.2-sol" },
  anthropic: { label: "Anthropic", model: "claude-opus-5-6" },
  // For the automated tests, which must never call out. It sends nothing anywhere.
  "stand-in": { label: "Stand-in for tests (sends nothing)", model: "none" },
};

/** How long a provider is waited for. Someone is at the remarks box meanwhile. */
export const AI_TIME_LIMIT_MS = 8000;

/** The provider this server is set up with, or null. A real one needs its key. */
export function aiProvider(env: Record<string, string | undefined> = process.env): AiProvider | null {
  const name = env.AI_PROVIDER?.trim().toLowerCase() as AiProvider["name"] | undefined;
  if (!name || !Object.hasOwn(PROVIDERS, name)) return null;
  if (name !== "stand-in" && !env.AI_API_KEY?.trim()) return null;
  return { name, ...PROVIDERS[name] };
}

export type AiQuestion<T> = {
  instruction: string;
  text: string;
  /** The answer's shape: a name, its JSON Schema for the provider, and the same shape to check what comes back. */
  answer: { name: string; schema: Record<string, unknown>; check: z.ZodType<T> };
};

export type AiFailure = "not set up" | "timed out" | "refused" | "failed" | "malformed";
export type AiReply<T> = { ok: true; answer: T; inputTokens: number; outputTokens: number } | { ok: false; why: AiFailure };

/** What a provider's own library gave back, before it is checked. Null text is a refusal or an answer cut short. */
type Raw = { text: string | null; inputTokens: number; outputTokens: number };
type Send = (provider: AiProvider, key: string, question: AiQuestion<unknown>) => Promise<Raw>;

/** The settings each provider was tested with: a short answer, little deliberation, and the answer held to the shape. */
const MAX_ANSWER_TOKENS = 1500;

const viaOpenAi: Send = async (provider, key, q) => {
  const { default: OpenAI } = await import("openai");
  const client = new OpenAI({ apiKey: key, timeout: AI_TIME_LIMIT_MS, maxRetries: 0 });
  const made = await client.chat.completions.create({
    model: provider.model,
    max_completion_tokens: MAX_ANSWER_TOKENS,
    reasoning_effort: "low",
    // Nothing kept for later retrieval, whatever the account's own default is.
    store: false,
    messages: [
      { role: "system", content: q.instruction },
      { role: "user", content: q.text },
    ],
    response_format: { type: "json_schema", json_schema: { name: q.answer.name, schema: q.answer.schema, strict: true } },
  });
  const choice = made.choices[0];
  const whole = choice && choice.finish_reason === "stop" && !choice.message.refusal;
  return { text: whole ? choice.message.content : null, inputTokens: made.usage?.prompt_tokens ?? 0, outputTokens: made.usage?.completion_tokens ?? 0 };
};

const viaAnthropic: Send = async (provider, key, q) => {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey: key, timeout: AI_TIME_LIMIT_MS, maxRetries: 0 });
  const made = await client.messages.create({
    model: provider.model,
    max_tokens: MAX_ANSWER_TOKENS,
    system: q.instruction,
    messages: [{ role: "user", content: q.text }],
    output_config: { format: { type: "json_schema", schema: q.answer.schema }, effort: "low" },
  });
  // Anything but a finished turn (a refusal, an answer cut short, one the shape could not be held to) is no answer.
  const whole = made.stop_reason === "end_turn";
  const text = made.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  return { text: whole ? text : null, inputTokens: made.usage.input_tokens, outputTokens: made.usage.output_tokens };
};

/**
 * The stand-in. It reads the text for a few fixed wordings and answers as a
 * provider would, so that the automated tests exercise everything after the
 * provider without calling one. Words in the text make it misbehave:
 * "provider outage" fails, "provider refuses" refuses, and "provider misquotes"
 * points at words that are not in the text.
 */
const STAND_IN_FLAGS = /growing family|young couple|empty nesters/i;
const viaStandIn: Send = async (_provider, _key, q) => {
  const tokens = { inputTokens: Math.ceil(q.text.length / 4) + 650, outputTokens: 40 };
  if (/provider outage/i.test(q.text)) throw new Error("The stand-in provider is out.");
  if (/provider refuses/i.test(q.text)) return { text: null, ...tokens };
  if (/provider misquotes/i.test(q.text)) return { text: JSON.stringify({ flag: true, phrase: "words that are not there" }), ...tokens };
  const found = q.text.match(STAND_IN_FLAGS);
  return { text: JSON.stringify({ flag: Boolean(found), phrase: found?.[0] ?? "" }), ...tokens };
};

const SENDERS: Record<AiProvider["name"], Send> = { openai: viaOpenAi, anthropic: viaAnthropic, "stand-in": viaStandIn };

const timedOut = (err: unknown) => err instanceof Error && /timeout|timed out|abort/i.test(`${err.name} ${err.message}`);

/**
 * Asks the provider one question. Never throws: whatever goes wrong is a
 * failure with a word for why. `send` is for tests.
 */
export async function askAi<T>(question: AiQuestion<T>, options: { env?: Record<string, string | undefined>; send?: Send } = {}): Promise<AiReply<T>> {
  const env = options.env ?? process.env;
  const provider = aiProvider(env);
  if (!provider) return { ok: false, why: "not set up" };
  let raw: Raw;
  try {
    raw = await (options.send ?? SENDERS[provider.name])(provider, env.AI_API_KEY?.trim() ?? "", question);
  } catch (err) {
    return { ok: false, why: timedOut(err) ? "timed out" : "failed" };
  }
  if (raw.text === null) return { ok: false, why: "refused" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.text);
  } catch {
    return { ok: false, why: "malformed" };
  }
  const checked = question.answer.check.safeParse(parsed);
  if (!checked.success) return { ok: false, why: "malformed" };
  return { ok: true, answer: checked.data, inputTokens: raw.inputTokens, outputTokens: raw.outputTokens };
}
