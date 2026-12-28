/*
 * Fair-housing reminders, end to end through the running application: the
 * listing agent writes remarks and is shown a reminder that quotes their own
 * words; changing the wording takes it away; leaving it saves as usual. Another
 * member reports the listing as a fair-housing concern and staff find the
 * report. Then staff turn the reminders off, and the form says nothing.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { Client } from "pg";
import { openAdmin } from "./admin-menu";

const password = process.env.DEMO_PASSWORD!;
const run = Date.now();
const STREET = `Reminder Rd ${run}`;
const CITY = `Fairville${run}`;
const REPORT = `The remarks limit who may live here ${run}`;

let db: Client;
let listingKey: string;

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  const { rows: [alex] } = await db.query(`select m."MemberKey", m."OfficeKey", o."OsmlsBrokerageKey" from "Member" m join "Office" o on o."OfficeKey" = m."OfficeKey" where m."MemberEmail" = 'alex.rivera@osmls.example'`);
  const { rows } = await db.query(
    `insert into "Property" ("StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ListingContractDate",
       "StreetNumber", "StreetName", "City", "StateOrProvince", "PostalCode", "UnparsedAddress", "BedroomsTotal", "BathroomsTotalInteger",
       "ListAgentKey", "ListOfficeKey", "OsmlsBrokerageKey")
     values ('Active', 'Residential', 352000, 352000, '2026-01-05', '21', $1, $2, 'WA', '96576', $3, 3, 2, $4, $5, $6)
     returning "ListingKey"`,
    [STREET, CITY, `21 ${STREET}, ${CITY}, WA 96576`, alex.MemberKey, alex.OfficeKey, alex.OsmlsBrokerageKey],
  );
  listingKey = rows[0].ListingKey;
});
test.afterAll(async () => {
  // As installed, for whatever runs next.
  await db.query(`delete from "OsmlsFairHousingSettings" where "Version" > 1`);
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
const openRemarks = async (page: Page) => {
  await page.goto(`/listings/${listingKey}/edit`);
  await page.getByRole("button", { name: "Open all sections" }).click();
  return page.getByLabel("Public remarks");
};

test("remarks about who should live in a home bring a reminder, and nothing is stopped", async ({ browser }) => {
  test.setTimeout(180_000);
  const alex = await signedIn(browser, "alex.rivera@osmls.example");
  const jordan = await signedIn(browser, "jordan.okafor@osmls.example");
  const morgan = await signedIn(browser, "morgan.ellis@osmls.example");
  const reminders = alex.getByTestId("fair-housing-reminders");

  // ---- Where remarks are written, what to write is said, and nothing more until there is something to say ----
  let remarks = await openRemarks(alex);
  await expect(alex.getByText("Describe the property, not the people who might live there.")).toBeVisible();
  await remarks.fill("Great yard and a new roof. Walking distance to St. Mary's Church. Children's playroom upstairs.");
  await expect(reminders).toHaveCount(0);

  // ---- The writer's own words, quoted, with why and what to write instead ----
  await remarks.fill("Great yard and a new roof. Perfect for Empty Nesters!");
  await expect(reminders).toContainText("Fair housing reminder");
  await expect(reminders).toContainText("\u201cPerfect for Empty Nesters\u201d may suggest that families with children are less welcome.");
  await expect(reminders).toContainText("single-level living or a low-maintenance yard");
  await expect(reminders).toContainText("You can change the wording, or leave it as written and save.");

  // ---- Changing the wording takes the reminder away ----
  await remarks.fill("Great yard and a new roof. Single-level living with a low-maintenance yard.");
  await expect(reminders).toHaveCount(0);

  // ---- Each wording has its own line, and leaving them saves as it always did ----
  await remarks.fill("No Section 8. Great yard. No kids.");
  await expect(reminders).toContainText("Fair housing reminders");
  await expect(reminders.getByRole("listitem")).toHaveCount(2);
  await expect(reminders).toContainText("\u201cNo Section 8\u201d indicates that housing vouchers are not accepted. Refusing vouchers may be prohibited in your area or under applicable housing program rules. Please review this wording.");
  await expect(reminders).toContainText("\u201cNo kids\u201d may tell families with children they are not welcome.");
  await alex.getByRole("button", { name: "Save changes" }).click();
  await expect(alex).toHaveURL(new RegExp(`/listings/${listingKey}(\\?|$)`));
  await expect(alex.getByRole("main")).toContainText("No Section 8. Great yard. No kids.");

  // ---- Another member reports it as a fair-housing concern, and staff find the report ----
  await jordan.goto(`/listings/${listingKey}`);
  const flags = jordan.getByTestId("flags");
  await flags.getByText("Flag a problem with this listing").click();
  await flags.getByLabel("What is it about?").selectOption("Fair housing");
  await flags.getByLabel("Describe the problem").fill(REPORT);
  await flags.getByRole("button", { name: "Raise flag" }).click();
  await expect(flags.getByRole("status")).toContainText("Flag raised");
  await openAdmin(morgan, "Flags");
  await expect(morgan.getByTestId("flag-queue").locator("tbody tr", { hasText: REPORT })).toContainText("Fair housing");

  // ---- Whether reminders are shown is the MLS's setting ----
  await openAdmin(morgan, "Fair housing");
  await expect(morgan.getByTestId("fair-housing-rule-version")).toHaveText("1");
  await morgan.getByRole("radio", { name: /^No\./ }).check();
  await morgan.getByLabel("Reason for the change").fill(`Another tool is used ${run}`);
  await morgan.getByRole("button", { name: "Save" }).click();
  await expect(morgan.getByTestId("fair-housing-rule-version")).toHaveText("2");
  await expect(morgan.getByTestId("fair-housing-rule-history")).toContainText(`Another tool is used ${run}`);

  remarks = await openRemarks(alex);
  await expect(remarks).toHaveValue("No Section 8. Great yard. No kids.");
  await expect(alex.getByText("Describe the property, not the people who might live there.")).toHaveCount(0);
  await expect(reminders).toHaveCount(0);
});

test("a draft's remarks bring the same reminder", async ({ browser }) => {
  const alex = await signedIn(browser, "alex.rivera@osmls.example");
  // Whatever the test above left: reminders as installed.
  await db.query(`delete from "OsmlsFairHousingSettings" where "Version" > 1`);
  await alex.goto("/drafts");
  await alex.getByRole("main").getByRole("link", { name: "New listing" }).click();
  await expect(alex.getByRole("heading", { level: 1, name: "New listing" })).toBeVisible();
  await alex.getByRole("button", { name: "Open all sections" }).click();
  await alex.getByLabel("Public remarks").fill("Adults only building.");
  await expect(alex.getByTestId("fair-housing-reminders")).toContainText("\u201cAdults only\u201d may tell families with children they are not welcome.");
});
