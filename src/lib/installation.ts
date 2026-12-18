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
 * Whether whoever runs this installation has said that it is a demonstration,
 * as docker-compose.demo.yml does. Only this lets a published secret be used.
 * Nothing in the database does: who the members are, which staff can change,
 * never decides how an installation is protected.
 */
export const isDeclaredDemonstration = (env: Readonly<Record<string, string | undefined>> = process.env): boolean => env.OSMLS_DEMONSTRATION?.trim() === "yes";

/** What is wrong with the secret, for anything but a demonstration, or null. With a secret anyone can read, anyone can sign in as anyone. */
export function unsafeSecret(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const secret = env.BETTER_AUTH_SECRET?.trim() ?? "";
  if (!secret) return "BETTER_AUTH_SECRET is not set.";
  return PUBLISHED_SECRETS.includes(secret) ? "BETTER_AUTH_SECRET is the sample published with OSMLS, which anyone can read." : null;
}

const shortSecret = (env: Readonly<Record<string, string | undefined>>): string | null =>
  (env.BETTER_AUTH_SECRET?.trim().length ?? 0) < SHORTEST_SECRET ? `BETTER_AUTH_SECRET is shorter than ${SHORTEST_SECRET} characters.` : null;

/** What is wrong with the address that links are made with, or null. */
export function unusableAddress(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const url = env.BETTER_AUTH_URL?.trim() ?? "";
  return !URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol) ? "BETTER_AUTH_URL is not set to this installation's address, such as https://mls.example.org." : null;
}

/** What has to be put right before a real installation is given its first administrator. Empty when nothing does. */
export function settingsToFix(env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  return [unsafeSecret(env) ?? shortSecret(env), unusableAddress(env)].filter((wrong) => wrong !== null);
}

/**
 * Whether the demonstration's people are here, for the notice that says the data
 * is invented, and for nothing else. Their addresses end in a name that is
 * reserved and can never be anyone's, so one made before this asked is known too.
 */
export const hasInventedPeople = cache(async (): Promise<boolean> => {
  const [found] = await db.select({ key: member.MemberKey }).from(member).where(sql`${member.MemberEmail} like '%@osmls.example'`).limit(1);
  return found !== undefined;
});

/**
 * Asked by `pnpm start` before anything is served. Says why not to start, or what
 * to warn of, or nothing. A secret that is merely short is let by with a warning:
 * it is still secret, and an installation that runs today is not to stop for it.
 */
export function beforeStarting(env: Readonly<Record<string, string | undefined>> = process.env): { refuse: string } | { warn: string } | null {
  if (isDeclaredDemonstration(env)) return null;
  const unsafe = unsafeSecret(env);
  if (unsafe) return { refuse: unsafe };
  const short = shortSecret(env);
  return short ? { warn: short } : null;
}
