/*
 * Where the MLS requires a second step of everyone: a member who has none is offered their face or
 * fingerprint first, that alone lets them carry on, and from then on their password alone opens
 * nothing. Changing the MLS's rule changes it for every member, so this runs apart from the other
 * tests (playwright.config.ts) and puts the rule back.
 */
import { expect, test } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { Client } from "pg";

const run = Date.now();
const EMAIL = `passkey-rule-${run}@osmls.example`;
const PASSWORD = "a password beside a passkey";
let db: Client;

const rule = async (who: "nobody" | "everyone") =>
  db.query(
    `insert into "OsmlsSignInSettings" ("Version", "SecondStepRequiredFor", "TrustedDevicesAllowed", "Reason")
     select "Version" + 1, $1, "TrustedDevicesAllowed", 'for a test' from "OsmlsSignInSettings" order by "Version" desc limit 1`,
    [who],
  );

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
});
test.afterAll(async () => {
  await rule("nobody");
  await db.end();
});

test("a member who owes a second step sets up their face or fingerprint, and that is enough", async ({ browser }) => {
  test.setTimeout(120_000);
  // A member with a password, made as another already is: same office, their own name and address.
  const { rows } = await db.query(`select "OfficeKey" from "Member" where "MemberMlsId" = 'AG1001'`);
  const userId = randomUUID();
  await db.query(`insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ($1, $2, $3, true, now(), now())`, [userId, `Rule Key${run}`, EMAIL]);
  await db.query(`insert into account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") values ($1, $2, 'credential', $2, $3, now(), now())`, [randomUUID(), userId, await hashPassword(PASSWORD)]);
  await db.query(
    `insert into "Member" ("MemberKey", "MemberMlsId", "MemberFirstName", "MemberLastName", "MemberFullName", "MemberEmail", "MemberStatus", "OsmlsRole", "OfficeKey", "OsmlsUserId")
     values ($1, $2, 'Rule', $3, $4, $5, 'Active', 'agent', $6, $7)`,
    [randomUUID(), `RK${run}`, `Key${run}`, `Rule Key${run}`, EMAIL, rows[0].OfficeKey, userId],
  );
  await rule("everyone");

  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

  // Their password lets them in only as far as setting a second step up.
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/account\/second-step$/);
  await expect(page.getByTestId("must-set-up-second-step")).toContainText("Choose one of the two ways below.");
  // The easy way is first, and the authenticator app is still there below it.
  const easy = page.getByTestId("passkey-as-second-step");
  await expect(easy).toBeVisible();
  await expect(page.getByTestId("second-step-set-up")).toBeVisible();
  expect((await easy.boundingBox())!.y).toBeLessThan((await page.getByTestId("second-step-set-up").boundingBox())!.y);
  await easy.getByRole("button", { name: "Use my face or fingerprint" }).click();
  // One press, and they carry on: no authenticator app was asked of them.
  await expect(page).toHaveURL(/\/search/);
  await page.goto("/account");
  await expect(page.getByTestId("passkey-state")).toHaveText("On");
  await expect(page.getByTestId("second-step-state")).toHaveText("Off");
  await expect(page.getByTestId("own-second-step")).toContainText("your face or fingerprint sign-in is one");

  // From now on the password alone opens nothing, and says where to turn.
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page).toHaveURL(/\/sign-in/);
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "This account signs in with your face or fingerprint" })).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/);
  // Their face or fingerprint does.
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
});
