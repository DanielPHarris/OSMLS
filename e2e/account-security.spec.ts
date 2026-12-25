/*
 * An account believed stolen, through the screens: MLS staff lock it down, the member's
 * open browser is signed out, the old password signs in nowhere, and what happened is on
 * the account's record for staff. A member sees their own recent sign-ins.
 */
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { openAdmin } from "./admin-menu";

const run = Date.now();
const EMAIL = `stolen-${run}@osmls.example`;
const PASSWORD = "the password a thief now holds";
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

test("staff lock down an account believed stolen, and see what it did", async ({ page, browser }) => {
  await signIn(page, "morgan.ellis@osmls.example", process.env.DEMO_PASSWORD!);
  await expect(page).toHaveURL(/\/search/);
  await openAdmin(page, "Members");
  const add = page.getByTestId("add-member");
  await add.getByLabel("First name").fill("Sto");
  await add.getByLabel("Last name").fill(`Len${run}`);
  await add.getByLabel("Email").fill(EMAIL);
  await add.getByLabel("Member ID").fill(`SL${run}`);
  await add.getByLabel("Office (agents and brokerage staff)").selectOption({ label: "Harborview Realty (Demo)" });
  await add.getByRole("button", { name: "Add member" }).click();
  await expect(add.getByRole("status")).toHaveText(`Sto Len${run} was added.`);
  const { rows } = await db.query(`select id from "user" where email = $1`, [EMAIL]);
  await db.query(`delete from account where "userId" = $1`, [rows[0].id]);
  await db.query(`insert into account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") values ($1, $2, 'credential', $2, $3, now(), now())`, [randomUUID(), rows[0].id, await hashPassword(PASSWORD)]);

  // The member, or whoever has their password, is signed in. A wrong guess came first.
  const theirs = await (await browser.newContext()).newPage();
  await signIn(theirs, EMAIL, "not the password at all");
  await expect(theirs.getByText("That email and password do not match an account.")).toBeVisible();
  await signIn(theirs, EMAIL, PASSWORD);
  await expect(theirs).toHaveURL(/\/search/);
  // They can see their own sign-ins, the refused one included.
  await theirs.getByRole("link", { name: new RegExp(`Sto Len${run}`) }).first().click();
  const own = theirs.getByTestId("own-sign-ins");
  await expect(own.getByRole("listitem")).toHaveCount(2);
  await expect(own.getByRole("listitem").first()).toContainText("Signed in");
  await expect(own.getByRole("listitem").nth(1)).toContainText("Sign-in refused: wrong password");

  // Staff open the member and lock the account down, with a reason.
  await page.goto("/admin/members");
  await page.getByRole("link", { name: new RegExp(`Sto Len${run}`) }).first().click();
  const security = page.getByTestId("member-security");
  await expect(security.getByTestId("member-account-events").locator("tbody tr")).toHaveCount(2);
  await security.getByLabel("Reason").fill("Reported their laptop stolen");
  await security.getByRole("button", { name: "Lock down this account" }).click();
  await expect(security.getByRole("status")).toContainText("Locked down.");
  await expect(security.getByTestId("member-account-events").locator("tbody tr").first()).toContainText("Account locked down");
  await expect(security.getByTestId("member-account-events").locator("tbody tr").first()).toContainText("Morgan Ellis");
  await expect(page.getByTestId("member-history")).toContainText("Account Locked Down");
  await expect(page.getByTestId("member-history")).toContainText("Reported their laptop stolen");
  // The page says the account is locked down, and how it is let back in.
  await page.reload();
  await expect(page.getByTestId("member-locked-down")).toContainText("This account is locked down.");
  await expect(page.getByTestId("member-locked-down")).toContainText("“Forgot password?” sends it nothing");

  // The open browser is signed out at its next click, and the old password signs in nowhere.
  await theirs.goto("/search");
  await expect(theirs).toHaveURL(/\/sign-in/);
  await signIn(theirs, EMAIL, PASSWORD);
  await expect(theirs.getByText("That email and password do not match an account.")).toBeVisible();
  await theirs.goto("/account");
  await expect(theirs).toHaveURL(/\/sign-in/);
  // And that refusal is on the record too.
  await page.reload();
  await expect(security.getByTestId("member-account-events").locator("tbody tr").first()).toContainText("Sign-in refused: wrong password");
});

test("staff cannot lock down their own account from its page", async ({ page }) => {
  await signIn(page, "morgan.ellis@osmls.example", process.env.DEMO_PASSWORD!);
  await expect(page).toHaveURL(/\/search/);
  await page.goto("/admin/members");
  // Their row in the list, not their own name in the header, which leads to their account page.
  await page.getByRole("main").getByRole("link", { name: "Morgan Ellis" }).first().click();
  await expect(page).toHaveURL(/\/admin\/members\/[0-9a-f-]{36}/);
  const security = page.getByTestId("member-security");
  await expect(security).toContainText("You cannot lock down your own account.");
  await expect(security.getByRole("button", { name: "Lock down this account" })).toHaveCount(0);
});
