/*
 * The limit on guessing a password, through the sign-in form itself: after
 * too many wrong passwords for an address, the form refuses further attempts
 * on it, the right password included, and other members sign in as usual.
 *
 * The account used here is one no other test signs in with, and its attempts
 * are cleared afterwards.
 */
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

const password = process.env.DEMO_PASSWORD!;
const GUESSED = "chris.dubois@osmls.example";
const OTHER = "sam.whitfield@osmls.example";
let db: Client;

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
});
test.afterAll(async () => {
  await db.query(`delete from "OsmlsSignInAttempt" where "Email" = $1`, [GUESSED]);
  await db.end();
});

async function attempt(page: Page, email: string, secret: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("the sign-in form stops accepting guesses at a password, and still signs other members in", async ({ page, browser }) => {
  // The right password works to begin with.
  await attempt(page, GUESSED, password);
  await expect(page).toHaveURL(/\/search/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in/);

  for (let guess = 1; guess <= 5; guess++) {
    await attempt(page, GUESSED, `wrong-password-${guess}`);
    await expect(page.getByText("That email and password do not match an account.")).toBeVisible();
  }
  // The sixth is refused without being tried, and so is the right password.
  await attempt(page, GUESSED, "wrong-password-6");
  await expect(page.getByText(/Too many sign-in attempts for this email address\. Try again in \d+ minutes?\./)).toBeVisible();
  await attempt(page, GUESSED, password);
  await expect(page.getByText(/Too many sign-in attempts for this email address/)).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/);

  // Someone else is not held up.
  const other = await (await browser.newContext()).newPage();
  await attempt(other, OTHER, password);
  await expect(other).toHaveURL(/\/search/);
});
