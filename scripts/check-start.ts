/*
 * Run by `pnpm start` before the application is. An installation of somebody's
 * own does not start with a secret that is published or missing, however it got
 * there. The demonstration does. `pnpm dev` does not ask.
 */
import { pool } from "../src/db";
import { beforeStarting } from "../src/lib/installation";

const found = await beforeStarting();
if (found && "warn" in found) console.warn(`Warning: ${found.warn} Make a longer one with: openssl rand -hex 32`);
if (found && "refuse" in found) {
  console.error(
    [
      `OSMLS did not start. ${found.refuse}`,
      "Anyone who knows the secret can sign in as any member.",
      "Make one with: openssl rand -hex 32",
      "Set it, keep a copy, and start again. Changing it signs everyone out. See docs/operations.md.",
    ].join("\n"),
  );
  process.exitCode = 1;
}
await pool.end();
