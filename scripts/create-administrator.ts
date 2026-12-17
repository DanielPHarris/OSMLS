/*
 * Makes the first administrator of a new installation, and prints a link with
 * which they set their own password. For the person setting OSMLS up: anyone
 * who can run it already has the database.
 *
 *   pnpm admin:create --first Pat --last Lee --email pat@example.org
 *
 * It works once. When the installation has any member it changes nothing.
 */
import { parseArgs } from "node:util";
import { pool } from "../src/db";
import { settingsToFix } from "../src/lib/installation";
import { ListingError } from "../src/lib/listings";
import { createFirstAdministrator } from "../src/lib/members";
import { PASSWORD_LINK_HOURS } from "../src/lib/rules/local";

const USAGE = "Usage: pnpm admin:create --first <first name> --last <last name> --email <address> [--id <member ID, ADMIN1 unless given>]";
const stop = (...lines: string[]) => {
  console.error(["No administrator was made.", ...lines].join("\n"));
  process.exitCode = 1;
};

try {
  const { values } = parseArgs({ options: { first: { type: "string" }, last: { type: "string" }, email: { type: "string" }, id: { type: "string", default: "ADMIN1" } } });
  const wrong = settingsToFix();
  if (wrong.length > 0) stop(...wrong);
  else {
    const made = await createFirstAdministrator({ firstName: values.first ?? "", lastName: values.last ?? "", email: values.email ?? "", memberId: values.id });
    console.log(
      [
        `${made.member.MemberFullName} (${made.member.MemberEmail}) is the first administrator.`,
        "",
        "They choose their password here:",
        "",
        `  ${made.link}`,
        "",
        `The link works once, for ${PASSWORD_LINK_HOURS} hours. Whoever opens it first becomes the administrator, so give it only to them.`,
      ].join("\n"),
    );
  }
} catch (err) {
  if (err instanceof ListingError) stop(...(Object.keys(err.fieldErrors).length ? [...Object.values(err.fieldErrors), USAGE] : [err.message]));
  else if ((err as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) stop((err as Error).message, USAGE);
  else throw err;
} finally {
  await pool.end();
}
