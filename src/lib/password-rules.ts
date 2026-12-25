import { createHash } from "node:crypto";
import { BREACHED_PASSWORD_MARKS } from "./breached-passwords";
import { MIN_PASSWORD_LENGTH } from "./rules/local";

/*
 * What a password must be, in one place: where one is chosen (a link, or a
 * member changing their own), and where one is typed at sign-in, so that a
 * password accepted under older rules is noticed the next time it is used.
 *
 * No rules about capitals, digits or symbols, and no forced changes: length,
 * and not being one that is already known, are what help.
 */
export const MAX_PASSWORD_LENGTH = 128;

const mark = (password: string) => createHash("sha256").update(password.normalize("NFKC").toLowerCase()).digest("hex").slice(0, 16);

/**
 * How long a password is, as a person counts it: each character once. A string's own `length`
 * counts many characters twice (an emoji, and letters of several scripts), which would let a
 * password of eight such characters pass as sixteen. NIST SP 800-63B-4 asks for one each.
 */
export const passwordLength = (password: string) => [...password.normalize("NFKC")].length;

/** Why this password cannot be used, in words for the person choosing it, or null if it can. */
export function passwordProblem(password: unknown, about: { email?: string | null; name?: string | null } = {}): string | null {
  if (typeof password !== "string" || passwordLength(password) < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (passwordLength(password) > MAX_PASSWORD_LENGTH) return `Use ${MAX_PASSWORD_LENGTH} characters or fewer.`;
  const lower = password.normalize("NFKC").trim().toLowerCase();
  const own = [about.email, about.name].filter((v): v is string => !!v).map((v) => v.trim().toLowerCase());
  if (own.includes(lower)) return "Do not use your own name or email address as your password.";
  if (BREACHED_PASSWORD_MARKS.has(mark(password))) return "That password is on a list of passwords known from data breaches, so someone could guess it. Choose another.";
  return null;
}
