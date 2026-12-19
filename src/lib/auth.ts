import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { eq } from "drizzle-orm";
import { db } from "../db";
import * as schema from "../db/schema";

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
      minPasswordLength: 12,
      // Setting a password through a link signs the member out everywhere else.
      revokeSessionsOnPasswordReset: true,
      // Whoever used the link is the member, so wrong guesses made before it no longer keep them out.
      onPasswordReset: async ({ user }) => {
        await db.delete(schema.signInAttempt).where(eq(schema.signInAttempt.Email, user.email.toLowerCase()));
      },
    },
    // Password links are kept only as hashes, so one cannot be read back from the database.
    verification: { storeIdentifier: "hashed" },
    // nextCookies must be last: it writes the session cookie from server actions.
    plugins: [nextCookies()],
  });
}

export const auth = createAuth();
