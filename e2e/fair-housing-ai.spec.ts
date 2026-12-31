/*
 * AI reading of remarks, end to end through the running application, with the
 * stand-in provider, which calls nobody. Staff choose it and set a monthly
 * limit. The agent is told, before anything is sent, that an AI service reads
 * the remarks box, and is reminded about wording the built-in rules have no
 * rule for. When the provider fails, or the limit is reached, the built-in
 * rules answer and the agent is told nothing. Staff see the count.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { Client } from "pg";
import { openAdmin } from "./admin-menu";

const password = process.env.DEMO_PASSWORD!;
const run = Date.now();

let db: Client;
let listingKey: string;
const asInstalled = async () => {
  await db.query(`delete from "OsmlsFairHousingSettings" where "Version" > 1`);
  await db.query(`delete from "OsmlsAiUsage"`);
};

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  await asInstalled();
  const { rows } = await db.query(
    `select p."ListingKey" from "Property" p join "Member" m on m."MemberKey" = p."ListAgentKey"
     where m."MemberEmail" = 'alex.rivera@osmls.example' and p."StandardStatus" = 'Active' order by p."ListingKey" limit 1`,
  );
  listingKey = rows[0].ListingKey;
});
test.afterAll(async () => {
  await asInstalled();
  await db.end();
});

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
  return page;
}

test("an MLS can have an AI service read remarks, and the built-in rules answer whenever it cannot", async ({ browser }) => {
  test.setTimeout(180_000);
  const alex = await signedIn(browser, "alex.rivera@osmls.example");
  const morgan = await signedIn(browser, "morgan.ellis@osmls.example");
  const reminders = alex.getByTestId("fair-housing-reminders");
  const notice = alex.getByTestId("fair-housing-ai-notice");
  const draft = async () => {
    await alex.goto("/drafts");
    await alex.getByRole("main").getByRole("link", { name: "New listing" }).click();
    await expect(alex.getByRole("heading", { level: 1, name: "New listing" })).toBeVisible();
    await alex.getByRole("button", { name: "Open all sections" }).click();
    return alex.getByLabel("Public remarks");
  };
  /** Writes remarks and waits for them to have been read, so that the count of checks is known. */
  const write = async (remarks: ReturnType<Page["getByLabel"]>, text: string) => {
    const read = alex.waitForResponse((r) => r.url().endsWith("/fair-housing/read"));
    await remarks.fill(text);
    return (await read).json();
  };

  // ---- As installed: the built-in rules read, in the browser, and no AI service is mentioned ----
  let remarks = await draft();
  await expect(notice).toHaveCount(0);
  await remarks.fill("A new roof. A young couple will love this street.");
  await expect(alex.getByText("Describe the property, not the people who might live there.")).toBeVisible();
  await expect(reminders).toHaveCount(0);

  // ---- Staff choose AI reading, with a limit on checks a month ----
  await openAdmin(morgan, "Fair housing");
  const status = morgan.getByTestId("fair-housing-ai");
  await expect(morgan.getByTestId("fair-housing-ai-provider")).toHaveText("Stand-in for tests (sends nothing)");
  await expect(status).toContainText("AI reading is not on.");
  await morgan.getByRole("radio", { name: /by an AI service/ }).check();
  await morgan.getByLabel("AI checks allowed each month").fill("5");
  await morgan.getByLabel("Reason for the change").fill(`A better reader ${run}`);
  await morgan.getByRole("button", { name: "Save" }).click();
  await expect(morgan.getByTestId("fair-housing-rule-version")).toHaveText("2");
  await expect(status).toContainText("AI reading is on.");
  await expect(morgan.getByTestId("fair-housing-ai-usage")).toContainText("0 of 5 checks used");
  await expect(morgan.getByTestId("fair-housing-rule-history")).toContainText("Up to 5 AI checks a month.");

  // ---- The agent is told an AI service reads the box, before anything is sent ----
  remarks = await draft();
  await expect(notice).toContainText("Your MLS has an AI service (Stand-in for tests (sends nothing)) read what is typed in the public remarks box");
  await expect(notice).toContainText("That includes remarks not yet saved or published.");

  // ---- Wording the built-in rules have no rule for: a reminder, in the writer's own words ----
  await write(remarks, "A new roof. A young couple will love this street.");
  await expect(reminders).toContainText("Fair housing reminder");
  await expect(reminders).toContainText("\u201cyoung couple\u201d may suggest a preference for who should live in the home. Consider describing the home instead.");
  await expect(reminders).toContainText("You can change the wording, or leave it as written and save.");

  // ---- Changing the wording takes it away at once, and the new wording is read ----
  const reworded = write(remarks, "A new roof on a quiet street.");
  await expect(reminders).toHaveCount(0);
  expect(await reworded).toEqual({ reader: "ai", reminder: null });
  await expect(reminders).toHaveCount(0);

  // ---- A listing's remarks are read the same way, for someone who may change it, once they are changed ----
  await alex.goto(`/listings/${listingKey}/edit`);
  await alex.getByRole("button", { name: "Open all sections" }).click();
  await expect(notice).toBeVisible();
  const onListing = alex.getByLabel("Public remarks");
  await write(onListing, `${await onListing.inputValue()} A young couple will love this street.`);
  await expect(reminders).toContainText("\u201cyoung couple\u201d may suggest a preference for who should live in the home.");
  // Left without saving: the listing is as it was.
  remarks = await draft();

  // ---- When the provider fails, the built-in rules answer, and the writer is told nothing ----
  expect(await write(remarks, "No kids. A new roof. provider outage")).toEqual({ reader: "rules" });
  await expect(reminders).toContainText("\u201cNo kids\u201d may tell families with children they are not welcome.");
  // An answer that points at words that are not there is no answer.
  expect(await write(remarks, "Adults only. A new roof. provider misquotes")).toEqual({ reader: "rules" });
  await expect(reminders).toContainText("\u201cAdults only\u201d may tell families with children they are not welcome.");
  await expect(reminders).not.toContainText("words that are not there");

  // ---- At the month's limit the built-in rules answer, and staff are shown that it happened ----
  expect(await write(remarks, "No kids. A young couple will love this street.")).toEqual({ reader: "rules" });
  await expect(reminders).toContainText("\u201cNo kids\u201d");
  await expect(reminders).not.toContainText("young couple");

  // ---- Remarks already there when the page opens are read by the built-in rules, and sent nowhere until they change ----
  await expect(alex.getByText("All changes saved")).toBeVisible();
  await alex.reload();
  const open = alex.getByRole("button", { name: "Open all sections" });
  if (await open.count()) await open.click();
  await expect(alex.getByLabel("Public remarks")).toHaveValue("No kids. A young couple will love this street.");
  await expect(reminders).toContainText("\u201cNo kids\u201d");
  // Long enough for a reading to have been asked for, had one been: the count below shows none was.
  await alex.waitForTimeout(2500);

  await morgan.reload();
  await expect(morgan.getByTestId("fair-housing-ai-limit")).toContainText("This month\u2019s limit has been reached.");
  await expect(morgan.getByTestId("fair-housing-ai-usage")).toContainText("5 of 5 checks used");
  await expect(morgan.getByTestId("fair-housing-ai-usage")).toContainText("the provider did not answer 2 of them");
  await expect(morgan.getByTestId("fair-housing-ai-usage")).toContainText("1 more were answered by the built-in rules after the limit was reached");

  // ---- Back to the built-in rules: no AI service is mentioned, and nothing is asked ----
  await morgan.getByRole("radio", { name: /by the built-in rules/ }).check();
  await morgan.getByLabel("Reason for the change").fill(`Back to the rules ${run}`);
  await morgan.getByRole("button", { name: "Save" }).click();
  await expect(morgan.getByTestId("fair-housing-rule-version")).toHaveText("3");
  remarks = await draft();
  await expect(notice).toHaveCount(0);
  await remarks.fill("Adults only building.");
  await expect(reminders).toContainText("\u201cAdults only\u201d may tell families with children they are not welcome.");
});
