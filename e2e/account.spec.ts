/*
 * A member's own account, through the screens: a password accepted under older
 * rules lets its owner in only as far as choosing another; choosing one is refused
 * with the reason when it is commonly used or breached, or when the current password
 * is wrong; and a changed password signs the member out everywhere else.
 */
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { openAdmin } from "./admin-menu";

const run = Date.now();
const EMAIL = `older-password-${run}@osmls.example`;
const OLDER = "twelve-chars"; // allowed when 12 characters were enough
const NEW = "four plain words here";
let db: Client;

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
});
test.afterAll(() => db.end());

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("a member with a password from older rules chooses a new one, and is signed out everywhere else", async ({ page, browser }) => {
  // MLS staff add a member, who is then given a password as it would have been stored under the older rules.
  await signIn(page, "morgan.ellis@osmls.example", process.env.DEMO_PASSWORD!);
  await expect(page).toHaveURL(/\/search/);
  await openAdmin(page, "Members");
  const add = page.getByTestId("add-member");
  await add.getByLabel("First name").fill("Older");
  await add.getByLabel("Last name").fill(`Password${run}`);
  await add.getByLabel("Email").fill(EMAIL);
  await add.getByLabel("Member ID").fill(`OP${run}`);
  await add.getByLabel("Office (agents and brokerage staff)").selectOption({ label: "Harborview Realty (Demo)" });
  await add.getByRole("button", { name: "Add member" }).click();
  await expect(add.getByRole("status")).toHaveText(`Older Password${run} was added.`);
  const { rows } = await db.query(`select id from "user" where email = $1`, [EMAIL]);
  await db.query(`delete from account where "userId" = $1`, [rows[0].id]);
  await db.query(`insert into account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") values ($1, $2, 'credential', $2, $3, now(), now())`, [randomUUID(), rows[0].id, await hashPassword(OLDER)]);

  // Signed in on two browsers.
  const elsewhere = await (await browser.newContext()).newPage();
  await signIn(elsewhere, EMAIL, OLDER);
  await expect(elsewhere).toHaveURL(/\/account$/);
  const here = await (await browser.newContext()).newPage();
  await signIn(here, EMAIL, OLDER);

  // The password still works, and leads only to choosing another.
  await expect(here).toHaveURL(/\/account$/);
  await expect(here.getByTestId("must-change-password")).toContainText("Choose a new password to carry on.");
  await here.goto("/search");
  await expect(here).toHaveURL(/\/account$/);
  for (const elsewhereInTheSite of ["/drafts/new", "/saved-searches", "/collections", "/admin/members"]) {
    await here.goto(elsewhereInTheSite);
    await expect(here).toHaveURL(/\/account$/);
  }
  // No menu is offered meanwhile, and they can sign out.
  await expect(here.getByRole("link", { name: "Search", exact: true })).toHaveCount(0);
  await expect(here.getByRole("button", { name: "Sign out" })).toBeVisible();

  const form = here.getByTestId("change-password");
  await expect(form).toContainText("At least 15 characters.");
  const choose = async (current: string, next: string, again = next) => {
    await form.getByLabel("Current password").fill(current);
    await form.getByLabel("New password", { exact: true }).fill(next);
    await form.getByLabel("New password again").fill(again);
    await form.getByRole("button", { name: "Change password" }).click();
  };
  // Commonly used or breached: refused, and why.
  await choose(OLDER, "passwordpassword");
  await expect(form.getByRole("alert")).toContainText("This password is commonly used or has appeared in a data breach.");
  // Their own name, however it is capitalised. (Each refusal here differs from the one before it, so
  // that seeing it means this try was answered, and not that the last answer is still showing.)
  await choose(OLDER, `older password${run}`);
  await expect(form.getByRole("alert")).toContainText("Do not use your own name or email address");
  // The two do not match.
  await choose(OLDER, NEW, "four plain words there");
  await expect(form.getByRole("alert")).toContainText("The two new passwords do not match.");
  // Not their current password.
  await choose("not-my-current-password", NEW);
  await expect(form.getByRole("alert")).toContainText("That is not your current password.");
  // Their own email address.
  await choose(OLDER, EMAIL);
  await expect(form.getByRole("alert")).toContainText("Do not use your own name or email address");

  await choose(OLDER, NEW);
  await expect(form.getByRole("heading", { name: "Your password is changed" })).toBeVisible();
  await expect(form.getByRole("textbox")).toHaveCount(0);
  // Still signed in here, and now everything opens.
  await form.getByRole("link", { name: "Carry on" }).click();
  await expect(here).toHaveURL(/\/search/);
  await expect(here.getByRole("link", { name: "Search", exact: true }).first()).toBeVisible();
  // Signed out in the other browser.
  await elsewhere.goto("/account");
  await expect(elsewhere).toHaveURL(/\/sign-in/);
  // The old password is gone, and the new one signs in without being asked to change it.
  await signIn(elsewhere, EMAIL, OLDER);
  await expect(elsewhere.getByText("That email and password do not match an account.")).toBeVisible();
  await signIn(elsewhere, EMAIL, NEW);
  await expect(elsewhere).toHaveURL(/\/search/);
});

test("any member reaches their account from their name, and changes their password there", async ({ page }) => {
  await signIn(page, "priya.nair@osmls.example", process.env.DEMO_PASSWORD!);
  await expect(page).toHaveURL(/\/search/);
  await page.getByRole("link", { name: /Priya Nair/ }).first().click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your account");
  await expect(page.getByTestId("must-change-password")).toHaveCount(0);
  await expect(page.getByTestId("account-who")).toContainText("priya.nair@osmls.example");
  // A browser's password manager is told whose password the form asks for, so that it does not fill their address
  // into some other box. The telling is not shown, and is not something to tab to.
  const whose = page.getByTestId("change-password").locator('input[name="username"]');
  await expect(whose).toHaveValue("priya.nair@osmls.example");
  await expect(whose).toHaveAttribute("autocomplete", "username");
  await expect(whose).toHaveAttribute("tabindex", "-1");
  // The menu is still there: nothing is asked of them.
  await expect(page.getByRole("link", { name: "Search", exact: true }).first()).toBeVisible();
});
