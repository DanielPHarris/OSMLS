/*
 * Builds the list of passwords OSMLS refuses (src/lib/password-marks.bin) from a
 * published collection of passwords, plus a few obvious ones written by hand.
 *
 *   pnpm exec tsx scripts/build-password-list.ts <path to the collection, one password a line>
 *
 * The collection is not kept in the repository, and no password from it is: what is
 * written is the first eight bytes of the SHA-256 of each one that is long enough to
 * pass the length rule, in the folded form a password is compared in, sorted.
 *
 * The list as shipped (built 2026-12-25):
 *   Source   xato-net-10-million-passwords.txt, from the SecLists project
 *            (github.com/danielmiessler/SecLists, Passwords/Common-Credentials),
 *            48,312,893 bytes, sha256 c95989fecfae9c91aa9f5c730344d5cabd6335bb094c9c60aba16bf1742a72fe
 *   Author   Mark Burnett, 2015, who released the collection to the public domain.
 *   Holds    141,033 of its 5,189,402 passwords: those of 15 to 128 characters.
 *   Age      It knows nothing chosen since 2015. It is a floor, not a census.
 *
 * To bring it up to date: fetch a newer collection whose terms allow it to be shipped
 * in this form, run this script on it, check the count it prints, and commit the new
 * file with these notes changed to match. Nothing else refers to the old one.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { ADDED_BY_HAND, markOf } from "../src/lib/breached-passwords";
import { passwordLength, MAX_PASSWORD_LENGTH } from "../src/lib/password-rules";
import { MIN_PASSWORD_LENGTH } from "../src/lib/rules/local";

const source = process.argv[2];
if (!source) throw new Error("Give the path to the collection.");
const bytes = readFileSync(source);
const lines = new Set(bytes.toString("utf8").split(/\r?\n/));
const kept = [...lines].filter((p) => passwordLength(p) >= MIN_PASSWORD_LENGTH && passwordLength(p) <= MAX_PASSWORD_LENGTH);
const marks = [...new Set([...kept, ...ADDED_BY_HAND].map((p) => markOf(p).toString("hex")))].sort();
writeFileSync(new URL("../src/lib/password-marks.bin", import.meta.url), Buffer.from(marks.join(""), "hex"));
console.log(`source: ${bytes.length} bytes, sha256 ${createHash("sha256").update(bytes).digest("hex")}`);
console.log(`${lines.size} different passwords; ${kept.length} of ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters; ${ADDED_BY_HAND.length} added by hand`);
console.log(`${marks.length} marks written, ${marks.length * 8} bytes`);
