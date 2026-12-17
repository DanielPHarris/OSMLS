/*
 * One way of saying what happened, on every screen: a message is made with the
 * shared pieces in src/components/messages.tsx and not styled where it is used.
 */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const files = readdirSync("src", { recursive: true, encoding: "utf8" }).map((f) => `src/${f}`).filter((f) => f.endsWith(".tsx") && f !== "src/components/messages.tsx");
const linesWith = (pattern: RegExp) =>
  files.flatMap((f) => readFileSync(f, "utf8").split("\n").filter((line) => pattern.test(line)).map((line) => `${f}: ${line.trim()}`));

describe("messages", () => {
  it("come from the shared pieces, whatever they say", () => {
    // Amber things that are not messages: a link and an answer in search, a part of the correction form, and what is left to do on a draft.
    const others = ["src/app/search/page.tsx", "src/components/listing-form.tsx: <fieldset", "src/app/drafts/[key]/review/page.tsx: <section"];
    expect(linesWith(/bg-(green|red|amber)-50\b/).filter((line) => !others.some((o) => line.startsWith(o)))).toEqual([]);
    // A field in the search filters says what is wrong with it as it is typed. Nothing else announces by hand.
    expect(linesWith(/role="alert"/).filter((line) => !line.includes("<Message") && !line.startsWith("src/components/search-controls.tsx"))).toEqual([]);
    expect(linesWith(/state\.message &&|\?\s*"status"\s*:\s*"alert"/)).toEqual([]);
  });
});
