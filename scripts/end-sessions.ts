/*
 * Signs everyone out: ends every session, so that each member signs in again.
 * For the person who runs the installation, on the day it changes hands or
 * straight after a backup is restored, before anyone is let in (docs/handoff.md).
 * It needs only the database, so it works before OSMLS is started.
 *
 *   pnpm sessions:end          says how many sessions are open, and changes nothing
 *   pnpm sessions:end --yes    ends them
 *
 * It changes nobody's password, second step or face or fingerprint sign-in.
 */
import { parseArgs } from "node:util";
import { pool } from "../src/db";
import { endEverySession, openSessions } from "../src/lib/sessions";

const USAGE = "Usage: pnpm sessions:end --yes";
const sessions = (n: number) => `${n} ${n === 1 ? "session" : "sessions"}`;

try {
  const { values } = parseArgs({ options: { yes: { type: "boolean" } } });
  if (values.yes) {
    const ended = await endEverySession();
    console.log(`Ended ${sessions(ended)}. Everyone signs in again. Nobody's password, second step or face or fingerprint sign-in was changed.`);
  } else {
    const open = await openSessions();
    console.error(
      [
        `Nothing was changed. ${sessions(open)} ${open === 1 ? "is" : "are"} open.`,
        "This signs out everyone, everywhere, at once. To go ahead:",
        "",
        "  pnpm sessions:end --yes",
      ].join("\n"),
    );
    process.exitCode = 1;
  }
} catch (err) {
  if (!(err as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) throw err;
  console.error(["Nothing was changed.", (err as Error).message, USAGE].join("\n"));
  process.exitCode = 1;
} finally {
  await pool.end();
}
