/*
 * The seller's instructions on who sees a listing, end to end through the
 * running application: the listing agent sets them on the entry form, members
 * are told, and a client link already sent follows each change the next time
 * it is opened, there and back.
 */
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

const password = process.env.DEMO_PASSWORD!;
const run = Date.now();
const ALEX = "alex.rivera@osmls.example";
const STREET = `Seller Choice Ln ${run}`;
const CITY = `Displayville${run}`;

let db: Client;
let listingKey: string;

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  const { rows: [alex] } = await db.query(`select "MemberKey", "OfficeKey" from "Member" where "MemberEmail" = $1`, [ALEX]);
  const { rows } = await db.query(
    `insert into "Property" ("StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ListingContractDate",
       "StreetNumber", "StreetName", "City", "StateOrProvince", "PostalCode", "UnparsedAddress", "BedroomsTotal", "BathroomsTotalInteger",
       "ListAgentKey", "ListOfficeKey")
     values ('Active', 'Residential', 455000, 455000, '2026-01-05', '7', $1, $2, 'WA', '96572', $3, 3, 2, $4, $5)
     returning "ListingKey"`,
    [STREET, CITY, `7 ${STREET}, ${CITY}, WA 96572`, alex.MemberKey, alex.OfficeKey],
  );
  listingKey = rows[0].ListingKey;
});
test.afterAll(() => db.end());

async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
}

/** Opens the entry form, lets `change` answer the two questions, and saves. */
async function editDisplay(page: Page, change: (page: Page) => Promise<void>) {
  await page.goto(`/listings/${listingKey}/edit`);
  await change(page);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(new RegExp(`/listings/${listingKey}(\\?|$)`));
}

test("the agent withholds the address, then the listing, and a client link already sent follows each change", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await signIn(page, ALEX);

  // As entered, the listing is seen by everyone, and the form says so without being asked.
  await page.goto(`/listings/${listingKey}/edit`);
  await expect(page.getByLabel("Seen by")).toHaveValue("Everyone");
  await expect(page.getByRole("group", { name: "Show the address publicly" }).getByRole("button", { name: "Yes" })).toHaveAttribute("aria-pressed", "true");

  // A link made while it is public.
  await page.goto(`/listings/${listingKey}`);
  await expect(page.getByTestId("seller-display")).toHaveCount(0);
  await page.getByTestId("shares").getByRole("button", { name: "Make link" }).click();
  const link = await page.getByTestId("share-link").inputValue();
  expect(link).toMatch(/\/share\/[A-Za-z0-9_-]{43}$/);
  const visitor = await browser.newContext();
  const client = await visitor.newPage();
  await client.goto(link);
  await expect(client.getByText(STREET)).toBeVisible();

  // ---- The address is withheld ----
  await editDisplay(page, (p) => p.getByRole("group", { name: "Show the address publicly" }).getByRole("button", { name: "No" }).click());
  await expect(page.getByTestId("seller-display")).toContainText("withheld the address from public display");
  // The member still sees it.
  await expect(page.getByRole("heading", { level: 1 })).toContainText(STREET);
  await client.reload();
  await expect(client.getByText(`Address withheld, ${CITY}, WA 96572`)).toBeVisible();
  expect(await client.content()).not.toContain(STREET);

  // ---- The whole listing is kept from the public ----
  await editDisplay(page, (p) => p.getByLabel("Seen by").selectOption("Members only").then(() => {}));
  await expect(page.getByTestId("seller-display")).toContainText("kept this listing from public display");
  await expect(page.getByTestId("shares")).toContainText("The seller has kept this listing from public display, so it cannot be shared with a client.");
  await expect(page.getByTestId("shares").getByRole("button", { name: "Make link" })).toHaveCount(0);
  await client.reload();
  expect(await client.content()).not.toContain(STREET);
  expect(await client.content()).not.toContain(CITY);
  // No client copy either, and it says why.
  await page.goto(`/reports/listing/${listingKey}?copy=client`);
  await expect(page.getByTestId("report-refused")).toContainText("The seller has kept this listing from public display, so it cannot be shared with a client.");

  // ---- And back: the seller relents on both ----
  await editDisplay(page, async (p) => {
    await p.getByLabel("Seen by").selectOption("Everyone");
    await p.getByRole("group", { name: "Show the address publicly" }).getByRole("button", { name: "Yes" }).click();
  });
  await expect(page.getByTestId("seller-display")).toHaveCount(0);
  await client.reload();
  await expect(client.getByText(STREET)).toBeVisible();
  await visitor.close();

  // Each change is on record.
  const { rows } = await db.query(
    `select "FieldName", "PreviousValue", "NewValue" from "HistoryTransactional" where "ResourceRecordKey" = $1 and "FieldName" in ('OsmlsSeenBy', 'InternetAddressDisplayYN') order by "OsmlsSequence"`,
    [listingKey],
  );
  expect(rows.map((r) => `${r.FieldName}: ${r.PreviousValue} to ${r.NewValue}`)).toEqual([
    "InternetAddressDisplayYN: Yes to No",
    "OsmlsSeenBy: Everyone to Members only",
    "OsmlsSeenBy: Members only to Everyone",
    "InternetAddressDisplayYN: No to Yes",
  ]);
});
