/*
 * Run by `pnpm start` before the application is. An installation of somebody's
 * own does not start with a secret that is published or missing, however it got
 * there. One that says it is a demonstration (OSMLS_DEMONSTRATION=yes) does.
 * `pnpm dev` does not ask.
 */
import { beforeStarting } from "../src/lib/installation";

const found = beforeStarting();
if (found && "warn" in found) console.warn(`Warning: ${found.warn} Make a longer one with: openssl rand -hex 32`);
if (found && "refuse" in found) {
  console.error(
    [
      `OSMLS did not start. ${found.refuse}`,
      "Anyone who knows the secret can sign in as any member.",
      "Make one with: openssl rand -hex 32",
      "Set it, keep a copy, and start again. Changing it signs everyone out. See docs/installation.md.",
    ].join("\n"),
  );
  process.exit(1);
}
// Says what it found and is done: it must not wait for a database it did not use.
process.exit(0);
