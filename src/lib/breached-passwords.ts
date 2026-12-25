import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

/*
 * Passwords that are commonly used, or have appeared in a data breach, and are long
 * enough to pass the length rule.
 *
 * Nothing a member types is sent anywhere to be checked: the list ships with OSMLS,
 * in src/lib/password-marks.bin. It holds no passwords, only the first eight bytes of
 * the SHA-256 of each, sorted. Where it came from, how old it is and how to replace it
 * are written in scripts/build-password-list.ts, which builds it.
 *
 * It is a floor. A password's length, the limit on guesses and the second step at
 * sign-in do the rest.
 */

/** Obvious long passwords the published collection happens not to hold. */
export const ADDED_BY_HAND = [
  "passwordpassword", "password1234567", "123456789012345", "1234567890123456", "qwertyuiopasdfgh", "qwertyuiopasdfghjkl", "aaaaaaaaaaaaaaa",
  "111111111111111", "letmeinletmeinletmein", "iloveyouiloveyou", "abcdefghijklmnop", "abcdefghijklmno", "password12345678",
  "correcthorsebatterystaple", "000000000000000", "qwerty123456789", "adminadminadmin", "welcomewelcome1", "changemechangeme", "passw0rdpassw0rd",
];

/** What a password is compared by: folded as the sign-in library folds it (NFKC), and without regard to capitals. */
export const markOf = (password: string): Buffer => createHash("sha256").update(password.normalize("NFKC").toLowerCase()).digest().subarray(0, 8);

let marks: Buffer | undefined;

/** Whether this password is on the list. The file is read once, the first time one is asked about. */
export function isCommonOrBreached(password: string): boolean {
  marks ??= readFileSync(path.join(process.cwd(), "src/lib/password-marks.bin"));
  const wanted = markOf(password);
  let low = 0;
  let high = marks.length / 8 - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const order = marks.compare(wanted, 0, 8, middle * 8, middle * 8 + 8);
    if (order === 0) return true;
    // `compare` says how the list's entry stands to the wanted one.
    if (order < 0) low = middle + 1;
    else high = middle - 1;
  }
  return false;
}
