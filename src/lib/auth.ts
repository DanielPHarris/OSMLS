import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins/two-factor";
import { passkey } from "@better-auth/passkey";
import { and, eq, ne } from "drizzle-orm";
import { db } from "../db";
import * as schema from "../db/schema";
import { MIN_PASSWORD_LENGTH } from "./rules/local";

/**
 * Accounts are created by MLS staff processes (in 0.1, the seed script), never
 * by public sign-up, so sign-up is off unless a script asks for it.
 */
export function createAuth(options: { allowSignUp?: boolean } = {}) {
  return betterAuth({
    // `transaction`: what the library does in several steps, it does in one database transaction. Without it, setting a
    // password with a link spends the link and then writes the password as two separate acts, and something done to
    // the account between them (an administrator's access restored, which ends every link and password) is undone by
    // the second: the old link's password would stand. It is off unless asked for.
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !options.allowSignUp,
      // The rules are OSMLS's own (src/lib/password-rules.ts), and count each character once. The library counts
      // some characters twice, so its limits are set where they cannot refuse what the rules allow: its shortest
      // is never longer than the rules' count, and its longest is twice theirs.
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: 256,
      // Setting a password through a link signs the member out everywhere else.
      revokeSessionsOnPasswordReset: true,
      // Whoever used the link is the member, so wrong guesses made before it no longer keep them out.
      onPasswordReset: async ({ user }) => {
        await db.delete(schema.signInAttempt).where(eq(schema.signInAttempt.Email, user.email.toLowerCase()));
        // A device trusted under the old password is trusted no longer. Sending the link already forgot those there
        // were; this forgets one trusted since, between the link being sent and being used. (The library keeps a
        // trusted device as a row naming the account: forgetTrustedDevices, src/lib/members.ts, says what else goes.)
        // One row is spared: on a locked-down account, the link staff sent to end the lock-down. A link from before
        // the lock-down that finishes late must not take that one away with it.
        const [security] = await db.select({ recovery: schema.accountSecurity.RecoveryLink }).from(schema.accountSecurity).where(eq(schema.accountSecurity.UserId, user.id));
        await db
          .delete(schema.verification)
          .where(security?.recovery ? and(eq(schema.verification.value, user.id), ne(schema.verification.identifier, security.recovery)) : eq(schema.verification.value, user.id));
        // And the password they chose has just been checked against today's rules. A lock-down is not ended
        // here: this runs after the link is spent, for any link, and only the link staff sent to end it may
        // (setPasswordWithLink, src/lib/members.ts).
        await db.update(schema.accountSecurity).set({ PasswordChangeRequired: false, ModificationTimestamp: new Date() }).where(eq(schema.accountSecurity.UserId, user.id));
      },
    },
    // Password links are kept only as hashes, so one cannot be read back from the database.
    verification: { storeIdentifier: "hashed" },
    // nextCookies must be last: it writes the session cookie from server actions.
    // A second step at sign-in: a code from an authenticator app, and recovery codes. "Remember this device" is in
    // the library and is never offered. OSMLS does not expose the library's own web addresses, so every use of
    // this goes through OSMLS's pages, and its limit on guesses (src/lib/second-step.ts).
    //
    // Passkeys: sign-in by face, fingerprint or device PIN (src/lib/passkeys.ts). Two things are insisted on here and
    // checked by the library on every use: the device must itself have checked the person ("required"), so that a
    // passkey is something they hold and something they are or know; and the passkey must be one the device can
    // offer without being told whose it is, since sign-in asks before anyone has typed an address.
    plugins: [twoFactor({ issuer: "OSMLS" }), passkey({ rpName: "OSMLS", authenticatorSelection: { userVerification: "required", residentKey: "required" } }), nextCookies()],
  });
}

export const auth = createAuth();
