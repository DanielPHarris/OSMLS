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
 * A password as it is handed to the sign-in library, wherever one is set: in the form (NFC) its
 * length is counted in. The library measures what it is given by a string's own `length`, which is
 * never less than the count below for the same NFC text, so it cannot refuse for length what these
 * rules allow; its longest is set to twice theirs for the same reason (src/lib/auth.ts). It stores
 * every password in a further folded form (NFKC), so the same password signs in however it is typed.
 */
export const asStored = (password: string) => password.normalize("NFC");

/**
 * How long a password is: each character once, after the text is put in one form (NFC), so a letter
 * typed as a letter and an accent counts as the one letter it is. A string's own `length` counts
 * an emoji, and letters of several scripts, twice, which would pass eight of them as sixteen. The
 * wider folding (NFKC) is not used for counting: it turns some single characters into many, and
 * would pass one such character as a whole password.
 */
export const passwordLength = (password: string) => [...asStored(password)].length;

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
