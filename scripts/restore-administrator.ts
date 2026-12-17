/*
 * Lets an administrator who cannot sign in choose a new password, without email.
 * For the person who runs the installation: anyone who can run it already has
 * the database.
 *
 *   pnpm admin:restore --email pat@example.org
 *
 * It works only for someone who is an administrator now. It makes no one an
 * administrator, and reinstates no one who is suspended.
 */
import { parseArgs } from "node:util";
import { pool } from "../src/db";
import { unusableAddress } from "../src/lib/installation";
import { ListingError } from "../src/lib/listings";
import { restoreAdministrator } from "../src/lib/members";
import { PASSWORD_LINK_HOURS } from "../src/lib/rules/local";

const USAGE = "Usage: pnpm admin:restore --email <the address they sign in with>";
const stop = (...lines: string[]) => {
  console.error(["Nothing was changed.", ...lines].join("\n"));
  process.exitCode = 1;
};

try {
  const { values } = parseArgs({ options: { email: { type: "string" } } });
  // A weak secret is not a reason to refuse: they are locked out of an installation that is already running.
  const wrong = unusableAddress();
  if (wrong) stop(wrong);
  else {
    const { member, link } = await restoreAdministrator(values.email);
    console.log(
      [
        `${member.MemberFullName} (${member.MemberEmail}) can choose a new password here:`,
        "",
        `  ${link}`,
        "",
        `The link works once, for ${PASSWORD_LINK_HOURS} hours. Whoever opens it first gets this administrator's account, so give it only to them.`,
        "Their old password, any earlier link, and everywhere they were signed in have stopped working.",
      ].join("\n"),
    );
  }
} catch (err) {
  if (err instanceof ListingError) stop(err.message);
  else if ((err as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) stop((err as Error).message, USAGE);
  else throw err;
} finally {
  await pool.end();
}
