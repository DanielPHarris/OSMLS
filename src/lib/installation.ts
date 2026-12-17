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

/**
 * Why an installation that is not the demonstration must not start, or null.
 * With a secret anyone can read, anyone can sign in as anyone.
 *
 * One that is merely short is let by, with a warning where it starts: it is
 * still secret, and an installation that runs today is not to stop for it.
 */
export function unsafeSecret(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const secret = env.BETTER_AUTH_SECRET?.trim() ?? "";
  if (!secret) return "BETTER_AUTH_SECRET is not set.";
  return PUBLISHED_SECRETS.includes(secret) ? "BETTER_AUTH_SECRET is the sample published with OSMLS, which anyone can read." : null;
}

const shortSecret = (env: Readonly<Record<string, string | undefined>>): string | null =>
  (env.BETTER_AUTH_SECRET?.trim().length ?? 0) < SHORTEST_SECRET ? `BETTER_AUTH_SECRET is shorter than ${SHORTEST_SECRET} characters.` : null;

/** What has to be put right before a real installation is given its first administrator. Empty when nothing does. */
export function settingsToFix(env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  const url = env.BETTER_AUTH_URL?.trim() ?? "";
  const secret = unsafeSecret(env) ?? shortSecret(env);
  return [
    ...(secret ? [secret] : []),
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

/** Asked by `pnpm start` before anything is served. Says why not to start, or what to warn of, or nothing. */
export async function beforeStarting(env: Readonly<Record<string, string | undefined>> = process.env): Promise<{ refuse: string } | { warn: string } | null> {
  const unsafe = unsafeSecret(env);
  if (unsafe) {
    // The demonstration is public by design. If that cannot be found out, it is not assumed.
    const demonstration = await isDemonstration().catch(() => false);
    return demonstration ? null : { refuse: unsafe };
  }
  const short = shortSecret(env);
  return short && !(await isDemonstration().catch(() => false)) ? { warn: short } : null;
}
