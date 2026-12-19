/*
 * Listing expiry, as staff see it: the rules and what a change of them reaches,
 * the listings left for a person, and a listing OSMLS expired by itself, shown
 * as OSMLS's own act with its rule.
 */
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { openAdmin } from "./admin-menu";

const password = process.env.DEMO_PASSWORD!;
const run = Date.now();
let db: Client;
test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
});
test.afterAll(async () => {
  // The rules as an installation begins with them, whatever this changed.
  await db.query(`insert into "OsmlsExpirationSettings" ("Version", "ExpiresAfterDays", "NoticeDays", "Reason")
    select max("Version") + 1, '{"Coming Soon": 0, "Active": 0, "Hold": 0, "Withdrawn": 0}'::jsonb, 7, 'Back to the starting rules after the screen test' from "OsmlsExpirationSettings"`);
  await db.end();
});

async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
}

/** A listing of Alex Rivera's, in the status given, whose agreement ended on the date given, or has no date. */
async function insertListing(number: string, status: string, ended: string | null) {
  const { rows } = await db.query(
    `insert into "Property" ("StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ListingContractDate", "StreetNumber", "StreetName", "City",
       "StateOrProvince", "PostalCode", "UnparsedAddress", "BedroomsTotal", "BathroomsTotalInteger", "ListAgentKey", "ListOfficeKey")
     select $1, 'Residential', 500000, 500000, '2026-01-05', $2, $3, 'Expiryton', 'WA', '96570', $4, 3, 2, m."MemberKey", m."OfficeKey"
     from "Member" m where m."MemberMlsId" = 'AG1001' returning "ListingKey", "ListingId"`,
    [status, number, `Expiry Rd ${run}`, `${number} Expiry Rd ${run}, Expiryton, WA 96570`],
  );
  if (ended) await db.query(`insert into "OsmlsListingAgreement" ("ListingKey", "ExpirationDate") values ($1, $2)`, [rows[0].ListingKey, ended]);
  return rows[0] as { ListingKey: string; ListingId: string };
}

test("staff see the rules, what a change of rule reaches, and the listings left for them; a change is saved with a reason", async ({ page }) => {
  const pending = await insertListing("1", "Pending", "2026-06-30");
  const undated = await insertListing("2", "Active", null);

  await signIn(page, "morgan.ellis@osmls.example");
  await openAdmin(page, "Listing expiry");
  await expect(page.getByRole("heading", { level: 1, name: "Listing expiry" })).toBeVisible();
  const rules = page.getByTestId("expiry-rules");
  const version = Number(await page.getByTestId("expiry-version").textContent());
  // As an installation begins: on the market, held or withdrawn expire; a sale in progress does not.
  await expect(rules.locator('input[name="days.Active"]')).toHaveValue("0");
  await expect(rules.locator('input[name="days.Pending"]')).toHaveValue("");
  await expect(rules.locator('input[name="noticeDays"]')).toHaveValue("7");
  // Said before anything is saved: a change does not reach listings already past their dates, and how many there are.
  await expect(page.getByTestId("expiry-reach")).toContainText("it is never taken off the market by a change of rule");
  await expect(page.getByTestId("expiry-reach")).toContainText(/Open and past their dates now: .*\d+ Pending/);
  await expect(page.getByTestId("past-date")).toContainText(pending.ListingId);
  await expect(page.getByTestId("no-date")).toContainText(undated.ListingId);

  // A rule that is not a number of days is refused at its field, and what was typed is kept.
  await rules.locator('input[name="days.Pending"]').fill("soon");
  await rules.getByLabel("Reason for the change").fill("Pending listings to expire after thirty days");
  await rules.getByRole("button", { name: "Save rules" }).click();
  await expect(rules.getByText("Pending: enter a whole number of days.")).toBeVisible();
  await expect(rules.getByLabel("Reason for the change")).toHaveValue("Pending listings to expire after thirty days");
  await rules.locator('input[name="days.Pending"]').fill("30");
  await rules.locator('input[name="noticeDays"]').fill("14");
  await rules.getByRole("button", { name: "Save rules" }).click();
  await expect(rules.getByRole("status")).toContainText("Rules saved. They apply to agreements that end from now on.");
  await expect(page.getByTestId("expiry-version")).toHaveText(String(version + 1));
  const record = page.getByTestId("expiry-history").getByRole("row").nth(1);
  await expect(record).toContainText("Pending: Never → 30 days after the agreement's last day");
  await expect(record).toContainText("Warning to the listing agent: 7 days before → 14 days before");
  await expect(record).toContainText("Morgan Ellis");
  await expect(record).toContainText("Pending listings to expire after thirty days");
  // The pending listing, long past its date, is still pending and still listed for staff.
  await expect(page.getByTestId("past-date")).toContainText(pending.ListingId);
  expect((await db.query(`select "StandardStatus" from "Property" where "ListingKey" = $1`, [pending.ListingKey])).rows[0].StandardStatus).toBe("Pending");
});

test("the screen is for MLS staff; an agent is told nothing is there", async ({ page }) => {
  await signIn(page, "alex.rivera@osmls.example");
  await expect(page.locator('header a[href="/admin/expiration"]')).toHaveCount(0);
  expect((await page.request.get("/admin/expiration")).status()).toBe(404);
});

test("a listing OSMLS expired by itself shows OSMLS as the author, with the rule it applied", async ({ page }) => {
  const expired = await insertListing("3", "Expired", "2026-11-30");
  await db.query(
    `insert into "HistoryTransactional" ("ResourceRecordKey", "ResourceRecordID", "ClassName", "FieldName", "PreviousValue", "NewValue", "ChangeType", "OsmlsChangedBySystem", "OsmlsRule", "OsmlsRuleVersion")
     values ($1, $2, 'Residential', 'StandardStatus', 'Active', 'Expired', 'Expired', true, 'Listing agreement ended 2026-11-30. A listing that is Active expires at the end of that day.', 1)`,
    [expired.ListingKey, expired.ListingId],
  );
  await signIn(page, "morgan.ellis@osmls.example");
  await page.goto(`/listings/${expired.ListingKey}`);
  const row = page.getByTestId("history-table").getByRole("row").filter({ hasText: "Expired" });
  await expect(row).toContainText("OSMLS");
  await expect(row).toContainText("Automatic, by rule");
  await expect(row).toContainText("Rule: Listing agreement ended 2026-11-30. A listing that is Active expires at the end of that day. (settings version 1)");
  // Staff are shown when the agreement ended; nobody's name is on the change.
  await expect(page.getByText("Listing agreement expires")).toBeVisible();
});
