/*
 * The connection to an AI provider, with no provider and no network: what
 * counts as set up, and that whatever goes wrong comes back as a failure with
 * a word for why, never as an error and never tried twice.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { aiProvider, askAi } from "../src/lib/ai-provider";

const question = {
  instruction: "Say whether it is so.",
  text: "Some words.",
  answer: { name: "verdict", schema: { type: "object" }, check: z.object({ flag: z.boolean(), phrase: z.string() }) },
};
const OPENAI = { AI_PROVIDER: "openai", AI_API_KEY: "a-key" };
const sends = (text: string | null) => vi.fn(async () => ({ text, inputTokens: 12, outputTokens: 3 }));

describe("which provider a server is set up with", () => {
  it("is none unless one is named, and a real one needs its key", () => {
    expect(aiProvider({})).toBeNull();
    expect(aiProvider({ AI_PROVIDER: "somebody-else", AI_API_KEY: "a-key" })).toBeNull();
    expect(aiProvider({ AI_PROVIDER: "openai" })).toBeNull();
    expect(aiProvider({ AI_PROVIDER: "anthropic", AI_API_KEY: "  " })).toBeNull();
    expect(aiProvider({ AI_PROVIDER: "toString", AI_API_KEY: "a-key" })).toBeNull();
  });

  it("is one of two, each with the model that was tested", () => {
    expect(aiProvider(OPENAI)).toEqual({ name: "openai", label: "OpenAI", model: "gpt-6.2-sol" });
    expect(aiProvider({ AI_PROVIDER: " Anthropic ", AI_API_KEY: "a-key" })).toEqual({ name: "anthropic", label: "Anthropic", model: "claude-opus-5-6" });
  });

  it("can be the stand-in the automated tests use, which needs no key", () => {
    expect(aiProvider({ AI_PROVIDER: "stand-in" })).toMatchObject({ name: "stand-in" });
  });
});

describe("asking", () => {
  it("gives the checked answer and what the provider counted", async () => {
    const send = sends('{"flag":true,"phrase":"Some words"}');
    expect(await askAi(question, { env: OPENAI, send })).toEqual({ ok: true, answer: { flag: true, phrase: "Some words" }, inputTokens: 12, outputTokens: 3 });
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "openai" }), "a-key", question);
  });

  it("fails without a provider, and asks nobody", async () => {
    const send = sends("{}");
    expect(await askAi(question, { env: {}, send })).toEqual({ ok: false, why: "not set up" });
    expect(send).not.toHaveBeenCalled();
  });

  it("fails once, with why, when the provider errors or takes too long", async () => {
    const down = vi.fn(async () => { throw new Error("503 from the provider"); });
    expect(await askAi(question, { env: OPENAI, send: down })).toEqual({ ok: false, why: "failed" });
    expect(down).toHaveBeenCalledTimes(1);
    const slow = vi.fn(async () => { throw Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" }); });
    expect(await askAi(question, { env: OPENAI, send: slow })).toEqual({ ok: false, why: "timed out" });
    expect(slow).toHaveBeenCalledTimes(1);
  });

  it("fails when the provider refuses or cuts its answer short", async () => {
    expect(await askAi(question, { env: OPENAI, send: sends(null) })).toEqual({ ok: false, why: "refused" });
  });

  it("fails when the answer is not the shape asked for", async () => {
    for (const text of ["I think it may be.", "", '{"flag":"yes","phrase":"x"}', '{"flag":true}', "[]", "null"]) {
      expect(await askAi(question, { env: OPENAI, send: sends(text) }), text).toEqual({ ok: false, why: "malformed" });
    }
  });
});

describe("the stand-in", () => {
  const env = { AI_PROVIDER: "stand-in" };
  const ask = (text: string) => askAi({ ...question, text }, { env });

  it("answers as a provider would, from the words alone", async () => {
    expect(await ask("A young couple will love this street.")).toMatchObject({ ok: true, answer: { flag: true, phrase: "young couple" } });
    expect(await ask("A new roof and a fenced yard.")).toMatchObject({ ok: true, answer: { flag: false, phrase: "" } });
  });

  it("can be made to misbehave", async () => {
    expect(await ask("provider outage")).toEqual({ ok: false, why: "failed" });
    expect(await ask("provider refuses")).toEqual({ ok: false, why: "refused" });
    expect(await ask("provider misquotes")).toMatchObject({ ok: true, answer: { flag: true, phrase: "words that are not there" } });
  });
});
