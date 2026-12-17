import { sql } from "drizzle-orm";
import { cache } from "react";
import { db } from "../db";
import { member } from "../db/schema";

/*
 * What kind of installation this is: a demonstration, or somebody's own.
 */

/** Secrets printed in this repository. Anyone can read them, so anyone could forge a sign-in with one. */
const PUBLISHED_SECRETS: readonly string[] = ["dev-only-secret-change-me-before-any-real-use"];
const SHORTEST_SECRET = 32;

/** What has to be put right before a real installation is given its first administrator. Empty when nothing does. */
export function settingsToFix(env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  const secret = env.BETTER_AUTH_SECRET?.trim() ?? "";
  const url = env.BETTER_AUTH_URL?.trim() ?? "";
  return [
    ...(!secret ? ["BETTER_AUTH_SECRET is not set."] : PUBLISHED_SECRETS.includes(secret) ? ["BETTER_AUTH_SECRET is the sample published with OSMLS, which anyone can read."] : secret.length < SHORTEST_SECRET ? [`BETTER_AUTH_SECRET is shorter than ${SHORTEST_SECRET} characters.`] : []),
    ...(!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol) ? ["BETTER_AUTH_URL is not set to this installation's address, such as https://mls.example.org."] : []),
  ];
}

/**
 * Whether this installation holds the demonstration's people. Their addresses
 * end in a name that is reserved and can never be anyone's, so an installation
 * does not have to say what it is, and one made before this asked is known too.
 */
export const isDemonstration = cache(async (): Promise<boolean> => {
  const [found] = await db.select({ key: member.MemberKey }).from(member).where(sql`${member.MemberEmail} like '%@osmls.example'`).limit(1);
  return found !== undefined;
});
