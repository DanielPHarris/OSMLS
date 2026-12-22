/*
 * A listing filed for its brokerage alone, end to end through the running
 * application: MLS staff turn the setting on, the listing agent files a listing
 * so on the entry form, a colleague of the same brokerage sees it, and an agent
 * of another brokerage cannot find it, open it, or fetch its photo, by any
 * address they might have kept. Then the listing is opened up, and they can.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { Client } from "pg";
import { adminLink, openAdmin } from "./admin-menu";

const password = process.env.DEMO_PASSWORD!;
const run = Date.now();
const STREET = `Quiet Sale Ct ${run}`;
const CITY = `Exclusiveville${run}`;
const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

let db: Client;
let listingKey: string;
let listingId: string;

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  const { rows: [alex] } = await db.query(`select m."MemberKey", m."OfficeKey", o."OsmlsBrokerageKey" from "Member" m join "Office" o on o."OfficeKey" = m."OfficeKey" where m."MemberEmail" = 'alex.rivera@osmls.example'`);
  const { rows } = await db.query(
    `insert into "Property" ("StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ListingContractDate",
       "StreetNumber", "StreetName", "City", "StateOrProvince", "PostalCode", "UnparsedAddress", "BedroomsTotal", "BathroomsTotalInteger",
       "ListAgentKey", "ListOfficeKey", "OsmlsBrokerageKey")
     values ('Active', 'Residential', 468000, 468000, '2026-01-05', '9', $1, $2, 'WA', '96574', $3, 3, 2, $4, $5, $6)
     returning "ListingKey", "ListingId"`,
    [STREET, CITY, `9 ${STREET}, ${CITY}, WA 96574`, alex.MemberKey, alex.OfficeKey, alex.OsmlsBrokerageKey],
  );
  [listingKey, listingId] = [rows[0].ListingKey, rows[0].ListingId];
});
test.afterAll(async () => {
  // As installed, for whatever runs next.
  await db.query(`delete from "OsmlsVisibilitySettings" where "Version" > 1`);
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
const search = async (page: Page) => {
  await page.goto(`/search?city=${encodeURIComponent(CITY)}`);
  return page.getByText(STREET);
};

test("a listing filed for its brokerage only is there for its brokerage and for no other member", async ({ browser }) => {
  test.setTimeout(180_000);
  const alex = await signedIn(browser, "alex.rivera@osmls.example");
  const jordan = await signedIn(browser, "jordan.okafor@osmls.example");
  const sam = await signedIn(browser, "sam.whitfield@osmls.example");
  const morgan = await signedIn(browser, "morgan.ellis@osmls.example");

  // A photo, and where the other brokerage's agent can reach everything while it is an ordinary listing.
  await alex.goto(`/listings/${listingKey}/edit`);
  await alex.getByLabel("Add photos").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: photo });
  await expect(alex.getByRole("img", { name: "Photo 1", exact: true })).toBeVisible();
  const { rows: [media] } = await db.query(`select "MediaKey" from "Media" where "ResourceRecordKey" = $1`, [listingKey]);
  await expect(await search(sam)).toBeVisible();
  expect((await sam.request.get(`/media/${media.MediaKey}`)).status()).toBe(200);
  expect((await sam.goto(`/listings/${listingKey}`))!.status()).toBe(200);

  // ---- As installed, the form does not offer it ----
  await expect(alex.getByLabel("Seen by").locator("option")).toHaveText(["Everyone", "Members only"]);
  await expect(alex.getByRole("group", { name: "The seller has signed that instruction" })).toHaveCount(0);
  await expect(adminLink(alex, "Who sees a listing")).toHaveCount(0);

  // ---- MLS staff turn the setting on, with a reason ----
  await openAdmin(morgan, "Who sees a listing");
  await expect(morgan.getByTestId("visibility-rule-version")).toHaveText("1");
  await morgan.getByRole("radio", { name: /^Yes\./ }).check();
  await morgan.getByLabel("Reason for the change").fill(`Board decision ${run}`);
  await morgan.getByRole("button", { name: "Save" }).click();
  await expect(morgan.getByTestId("visibility-rule-version")).toHaveText("2");
  await expect(morgan.getByTestId("visibility-rule-history")).toContainText(`Board decision ${run}`);

  // ---- The agent files it so: the confirmation is asked for, and said where it is missing ----
  await alex.reload();
  await alex.getByLabel("Seen by").selectOption("Listing brokerage only");
  await alex.getByRole("button", { name: "Save changes" }).click();
  await expect(alex.getByText("Confirm that the seller has signed the instruction")).toBeVisible();
  await alex.getByLabel("Seen by").selectOption("Listing brokerage only");
  await alex.getByRole("group", { name: "The seller has signed that instruction" }).getByRole("button", { name: "Yes" }).click();
  await alex.getByRole("button", { name: "Save changes" }).click();
  await expect(alex).toHaveURL(new RegExp(`/listings/${listingKey}(\\?|$)`));
  await expect(alex.getByTestId("seller-display")).toContainText("Filed for the listing brokerage only");
  await expect(alex.getByTestId("shares")).toContainText("cannot be shared with a client");

  // ---- A colleague of the same brokerage, and MLS staff, have it ----
  await expect(await search(jordan)).toBeVisible();
  await jordan.goto(`/listings/${listingKey}`);
  await expect(jordan.getByRole("heading", { level: 1 })).toContainText(STREET);
  await expect(jordan.getByTestId("seller-display")).toContainText("Filed for the listing brokerage only");
  expect((await morgan.goto(`/listings/${listingKey}`))!.status()).toBe(200);

  // ---- An agent of another brokerage: not in a search, not at its address, not its photo, not its copies ----
  await expect(await search(sam)).toHaveCount(0);
  await sam.goto(`/search?listingId=${listingId}`);
  await expect(sam.getByText(STREET)).toHaveCount(0);
  for (const path of [`/listings/${listingKey}`, `/listings/${listingKey}/comparables`, `/reports/listing/${listingKey}?copy=agent`, `/search/pins/${listingKey}`]) {
    expect((await sam.request.get(path)).status(), path).toBe(404);
  }
  expect((await sam.request.get(`/media/${media.MediaKey}`)).status()).toBe(404);
  const pins = await (await sam.request.get(`/search/pins?city=${encodeURIComponent(CITY)}`)).text();
  expect(pins).not.toContain(listingKey);
  // Nothing on the page they are given says a listing is there.
  await sam.goto(`/listings/${listingKey}`);
  expect(await sam.content()).not.toContain(STREET);

  // ---- Opened to members, it is theirs to find again ----
  await alex.goto(`/listings/${listingKey}/edit`);
  await alex.getByLabel("Seen by").selectOption("Members only");
  await alex.getByRole("button", { name: "Save changes" }).click();
  await expect(alex.getByTestId("seller-display")).toContainText("kept this listing from public display");
  await expect(await search(sam)).toBeVisible();
  expect((await sam.request.get(`/media/${media.MediaKey}`)).status()).toBe(200);
});
