/*
 * Reviewing a draft and publishing it, in the browser: what is looked over is
 * what is published, once, and on purpose.
 */
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { newListing, publish } from "./entry";

const run = Date.now();
let serial = 0;
const jpeg = (name: string, n: number) => ({ name, mimeType: "image/jpeg", buffer: readFileSync(`scripts/las-vegas-demo/photos/DEMO-LV-0002/${["1-exterior", "2-great-room", "3-pool-court"][n]}.jpg`) });
let db: Client;
test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
});
test.afterAll(() => db.end());

async function signIn(page: Page, who = "alex.rivera") {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(`${who}@osmls.example`);
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
}
const saved = (page: Page) => expect(page.getByTestId("save-status")).toHaveText("All changes saved");
/** A finished draft, open in the editor. */
async function finished(page: Page) {
  const street = `Reviewed Rd ${run}-${++serial}`;
  const key = await newListing(page);
  await page.getByLabel("Property type").selectOption("Residential");
  for (const [label, value] of [["List price", "525000"], ["Listing contract date", "2026-01-05"], ["Listing agreement expires", "2999-12-31"], ["Street number", "42"], ["Street name", street], ["City", "Port Alder"], ["State", "wa"], ["ZIP code", "98001"], ["Bedrooms", "3"], ["Bathrooms", "2"]])
    await page.getByLabel(label).fill(value);
  await saved(page);
  return { key, street };
}
const review = (page: Page) => page.getByRole("link", { name: "Review", exact: true }).first().click();
const listingsOn = async (street: string) => (await db.query(`select "ListingKey", "ListPrice"::int as price, "StandardStatus" as status from "Property" where "StreetName" = $1`, [street])).rows;

test("an agent looks a listing over as others will see it, and publishes it with its photos", async ({ page, browser }) => {
  await signIn(page);
  const { street } = await finished(page);
  await page.getByLabel("Add photos").setInputFiles([jpeg("a.jpg", 0), jpeg("b.jpg", 1)]);
  await expect(page.getByRole("img", { name: /^Photo \d+$/ })).toHaveCount(2);
  await page.getByRole("button", { name: "Make photo 2 the main photo" }).click();
  await review(page);
  const shown = page.getByTestId("review-listing");
  // When the agreement ends is said first, apart from what other members will see.
  await expect(page.getByTestId("review-expiration")).toContainText("Listing agreement expires");
  await expect(page.getByTestId("review-listing")).not.toContainText("agreement expires");
  // And which brokerage will hold it, by name, with the office it is serviced from.
  await expect(page.getByTestId("review-brokerage")).toContainText(/This listing will be held by .+, and serviced from .+\./);
  await expect(shown).toContainText(`42 ${street}, Port Alder, WA 98001`);
  await expect(shown).toContainText("$525,000");
  await expect(shown.getByRole("img")).toHaveCount(2);
  await expect(page.getByTestId("review-notes")).toContainText("no map location");
  const details = (p: Page) => p.locator("section", { has: p.getByRole("heading", { name: "Details" }) }).last().locator("dt, dd").allInnerTexts();
  const reviewed = await details(page);
  // No status is chosen for the agent.
  await expect(page.getByRole("button", { name: "Choose Coming Soon or Active" })).toBeDisabled();
  expect(await listingsOn(street)).toEqual([]);
  await publish(page, "Coming Soon");
  await expect(page.getByTestId("listing-id")).toHaveText(/^OS\d+$/);

  const other = await (await browser.newContext()).newPage();
  await signIn(other, "sam.whitfield");
  await other.goto(new URL(page.url()).pathname);
  await expect(other.getByRole("heading", { level: 1 })).toHaveText(`42 ${street}, Port Alder, WA 98001`);
  await expect(other.getByRole("img", { name: /^Photo \d of/ })).toHaveCount(2);
  expect(await other.getByRole("img", { name: /^Photo 1 of/ }).evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  // Every fact reviewed is there, word for word, followed by the ones only a listing has.
  expect((await details(other)).slice(0, reviewed.length)).toEqual(reviewed);
  await other.context().close();

  // Back does not offer it again, and the draft is gone.
  await page.goBack();
  await expect(page.getByRole("button", { name: /Publish/ })).toHaveCount(0);
  await page.goto("/drafts");
  await expect(page.getByText(street)).toHaveCount(0);
});

test("changed on another device while it is being looked over, it is shown again and not published", async ({ page, browser }) => {
  await signIn(page);
  const { key, street } = await finished(page);
  await review(page);
  await expect(page.getByTestId("review-listing")).toContainText("$525,000");

  const phone = await (await browser.newContext()).newPage();
  await signIn(phone);
  await phone.goto(`/drafts/${key}`);
  await phone.getByLabel("List price").fill("499000");
  await saved(phone);

  await page.getByRole("radio", { name: /^Active/ }).check();
  await page.getByRole("button", { name: "Publish as Active" }).click();
  const said = page.getByRole("alert").filter({ hasText: "Not published yet" });
  await expect(said).toContainText("List price changed after you opened this page. The latest version is shown above. Check it, then publish again.");
  await expect(page.getByTestId("review-listing")).toContainText("$499,000");
  expect(await listingsOn(street)).toEqual([]);
  // The status is to be chosen again, having looked again.
  await expect(page.getByRole("button", { name: "Choose Coming Soon or Active" })).toBeDisabled();
  await page.getByRole("radio", { name: /^Active/ }).check();
  await page.getByRole("button", { name: "Publish as Active" }).click();
  await expect(page.getByRole("status")).toContainText("Published.");
  expect(await listingsOn(street)).toMatchObject([{ price: 499000, status: "Active" }]);

  // Still open on the other device, where it is said, with a way to the listing.
  await phone.getByLabel("List price").fill("1");
  await expect(phone.getByTestId("save-status")).toContainText("This draft was published on another page or device.");
  expect(await listingsOn(street)).toMatchObject([{ price: 499000 }]);
  phone.once("dialog", (d) => d.accept());
  await phone.getByRole("link", { name: "Open the listing" }).click();
  await expect(phone.getByTestId("list-price")).toHaveText("$499,000");
  await phone.context().close();
});

test("with the reply lost, publishing again finds the listing already made", async ({ page }) => {
  await signIn(page);
  const { street } = await finished(page);
  await review(page);
  await page.getByRole("radio", { name: /^Active/ }).check();
  let lose = true;
  await page.route("**/review", async (route) => {
    if (!lose || route.request().method() !== "POST") return route.continue();
    await route.fetch();
    await route.abort();
  });
  await page.getByRole("button", { name: "Publish as Active" }).click();
  await expect(page.getByText("may or may not be published")).toBeVisible();
  expect(await listingsOn(street)).toHaveLength(1);
  lose = false;
  await page.getByRole("button", { name: "Publish as Active" }).click();
  await expect(page.getByRole("status")).toContainText("Published.");
  expect(await listingsOn(street)).toHaveLength(1);
});

test("a double click publishes once, and a new listing afterwards is a new one", async ({ page }) => {
  await signIn(page);
  const { key, street } = await finished(page);
  await review(page);
  await page.getByRole("radio", { name: /^Active/ }).check();
  await page.getByRole("button", { name: "Publish as Active" }).dblclick();
  await expect(page.getByRole("status")).toContainText("Published.");
  expect(await listingsOn(street)).toHaveLength(1);

  const keys = [key];
  for (let i = 0; i < 2; i++) {
    await page.getByRole("navigation").getByRole("link", { name: "New listing" }).click();
    await expect.poll(() => /\/drafts\/([0-9a-f-]{36})/.exec(page.url())?.[1]).not.toBe(keys.at(-1));
    await expect(page.getByLabel("Street name")).toHaveValue("");
    keys.push(/\/drafts\/([0-9a-f-]{36})/.exec(page.url())![1]);
    await page.getByLabel("City").fill(`Another ${i}`);
    await saved(page);
  }
  expect(new Set(keys).size).toBe(3);
});

test("photos still being added or refused unseen hold the review back", async ({ page }) => {
  await signIn(page);
  const { key } = await finished(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/drafts/${key}*`, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await page.getByLabel("Add photos").setInputFiles([jpeg("a.jpg", 0), { name: "notes.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") }]);
  await expect(page.getByText("Finish with the photos before reviewing.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Review", exact: true })).toHaveCount(0);
  release();
  await expect(page.getByText("1 photo was not added:")).toBeVisible();
  await expect(page.getByRole("link", { name: "Review", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue without it" }).click();
  await review(page);
  await expect(page.getByTestId("review-listing").getByRole("img")).toHaveCount(1);
});

test("a draft is no one else's to review", async ({ page, browser }) => {
  await signIn(page);
  const { key } = await finished(page);
  const other = await (await browser.newContext()).newPage();
  await signIn(other, "jordan.okafor");
  expect((await other.goto(`/drafts/${key}/review`))!.status()).toBe(404);
  await other.context().close();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("a listing is reviewed and published", async ({ page }) => {
    await signIn(page);
    const { street } = await finished(page);
    await page.locator("a:visible", { hasText: /^Review$/ }).last().tap();
    await expect(page.getByTestId("review-listing")).toContainText(street);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByRole("radio", { name: /^Active/ }).check();
    await page.getByRole("button", { name: "Publish as Active" }).tap();
    await expect(page.getByRole("status")).toContainText("Published.");
  });
});
