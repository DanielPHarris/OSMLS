/*
 * Private drafts in the browser: saved as they are typed, never said to be saved
 * when they are not, safe open in two places, and seen by no one else.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { Client } from "pg";

const password = process.env.DEMO_PASSWORD!;
const run = Date.now();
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
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
}
async function start(page: Page) {
  await page.goto("/drafts");
  await page.getByRole("main").getByRole("link", { name: "New listing" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New listing" })).toBeVisible();
}
const keyOf = (page: Page) => /\/drafts\/([0-9a-f-]{36})/.exec(page.url())![1];
const status = (page: Page) => page.getByTestId("save-status");
const saved = (page: Page) => expect(status(page)).toHaveText("All changes saved");
const stored = async (key: string) => (await db.query(`select "Answers" from "OsmlsListingDraft" where "DraftKey" = $1`, [key])).rows[0]?.Answers;
const left = (page: Page) => page.getByTestId("left-to-finish");
/** Another device: the same agent, signed in separately. */
async function elsewhere(browser: Browser, page: Page) {
  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  await other.goto(`/drafts/${keyOf(page)}`);
  return other;
}

test("a draft begins with one fact, is saved as it is typed, and is there to come back to", async ({ page }) => {
  const street = `Begun Rd ${run}`;
  await signIn(page);
  await start(page);
  // Opening it stores nothing.
  expect(await stored(keyOf(page))).toBeUndefined();
  await expect(page.getByLabel("Property type")).toHaveValue("");
  await expect(page.getByLabel("Listing contract date")).toHaveValue("");
  await page.getByLabel("Street name").fill(street);
  await saved(page);
  expect(await stored(keyOf(page))).toEqual({ StreetName: street });
  // Typed and taken back before it was sent: there is nothing to save, and it does not go on saying it is saving.
  await page.getByLabel("Street name").press("End");
  await page.getByLabel("Street name").press("x");
  await page.getByLabel("Street name").press("Backspace");
  await saved(page);

  // Wrong is kept, and said. Nothing else is filled in.
  await page.getByLabel("List price").fill("6l5,000");
  await page.getByLabel("ZIP code").fill("89");
  await page.getByLabel("City").fill("Port Alder");
  await saved(page);
  await expect(page.getByText("List price must be a number.").first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("List price")).toHaveValue("6l5,000");

  await page.getByRole("link", { name: "Leave and finish later" }).click();
  const row = page.getByTestId("drafts").getByRole("listitem").filter({ hasText: street });
  await expect(row).toContainText("Price needs fixing");
  await expect(row).toContainText("things left to finish");
  await row.getByRole("link", { name: /Continue/ }).click();

  // The questions follow the property type, and what is left can be gone to.
  await expect(page.getByLabel("Bedrooms")).toHaveCount(0);
  await page.getByLabel("Property type").selectOption("Residential");
  await expect(left(page).getByRole("button", { name: "Bedrooms" })).toBeVisible();
  await page.getByRole("button", { name: "Close all sections" }).click();
  await expect(page.getByLabel("ZIP code")).toBeHidden();
  await left(page).getByRole("button", { name: "ZIP code" }).click();
  await expect(page.getByLabel("ZIP code")).toBeFocused();
  for (const [label, value] of [["ZIP code", "98001"], ["State", "wa"], ["Street number", "7"]]) await page.getByLabel(label).fill(value);
  await page.getByRole("button", { name: "Open all sections" }).click();
  for (const [label, value] of [["List price", "615000"], ["Listing contract date", "2026-01-05"], ["Listing agreement expires", "2999-12-31"], ["Bedrooms", "3"], ["Bathrooms", "2"]]) await page.getByLabel(label).fill(value);
  await expect(left(page)).toHaveText("Everything needed is here.");

  // Land is not asked for bedrooms. The answers wait in case it was a slip.
  await page.getByLabel("Property type").selectOption("Land");
  await expect(page.getByTestId("set-aside")).toContainText("Bedrooms, Bathrooms");
  await page.getByLabel("Property type").selectOption("Residential");
  await expect(page.getByLabel("Bedrooms")).toHaveValue("3");
  await saved(page);

  // Deleting asks first.
  await page.goto("/drafts");
  page.once("dialog", (d) => d.dismiss());
  await row.getByRole("button", { name: /Delete/ }).click();
  await expect(row).toHaveCount(1);
  page.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: /Delete/ }).click();
  await expect(row).toHaveCount(0);
});

test("what was typed the moment before leaving is saved, by a link, the Back button, or closing the page", async ({ page }) => {
  await signIn(page);
  await start(page);
  const key = keyOf(page);
  // At once, before the usual moment has passed.
  await page.getByLabel("City").fill("By a link");
  await page.getByRole("link", { name: "My drafts" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "My drafts" })).toBeVisible();
  expect((await stored(key)).City).toBe("By a link");

  // Back to a page first drawn when the draft was empty: it shows what is in it now.
  await page.goBack();
  await expect(page.getByLabel("City")).toHaveValue("By a link");
  await page.getByLabel("City").fill("By the Back button");
  await page.goBack();
  await expect.poll(async () => (await stored(key)).City).toBe("By the Back button");

  await page.goto(`/drafts/${key}`);
  await page.getByLabel("City").fill("By closing");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.close({ runBeforeUnload: false });
  await expect.poll(async () => (await stored(key)).City).toBe("By closing");
});

test("with no connection it says so, warns before leaving, and saves when the connection is back", async ({ page }) => {
  await signIn(page);
  await start(page);
  const key = keyOf(page);
  await page.getByLabel("City").fill("First");
  await saved(page);
  await page.route("**/save", (route) => route.abort());
  await page.getByLabel("City").fill("Second");
  await expect(status(page)).toContainText("Not saved. No connection.");
  await expect(page.getByText("You can leave at any time")).toHaveCount(0);
  expect((await stored(key)).City).toBe("First");

  const asked: string[] = [];
  page.once("dialog", (d) => (asked.push(d.message()), d.dismiss()));
  await page.getByRole("link", { name: "My drafts" }).click();
  await expect.poll(() => asked).toEqual(["Your latest changes are not saved. Leave this page and lose them?"]);
  await expect(page.getByLabel("City")).toHaveValue("Second");

  await page.unroute("**/save");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await saved(page);
  expect((await stored(key)).City).toBe("Second");
});

test("a save whose reply was lost is not taken for someone else's change", async ({ page }) => {
  await signIn(page);
  await start(page);
  const key = keyOf(page);
  let lose = true;
  await page.route("**/save", async (route) => {
    if (!lose) return route.continue();
    await route.fetch(); // It is saved, and the page never hears.
    await route.abort();
  });
  await page.getByLabel("City").fill("Port");
  await expect(status(page)).toContainText("Not saved");
  expect((await stored(key)).City).toBe("Port");
  await page.getByLabel("City").fill("Port Alder");
  lose = false;
  await saved(page);
  await expect(page.getByRole("alert").filter({ hasText: "another page" })).toHaveCount(0);
  expect(await stored(key)).toEqual({ City: "Port Alder" });
});

test("an answer put back to what it was, after a save whose reply was lost, is put back on the server too", async ({ page }) => {
  await signIn(page);
  await start(page);
  const key = keyOf(page);
  await page.getByLabel("List price").fill("500000");
  await saved(page);
  let lose = true;
  await page.route("**/save", async (route) => {
    if (!lose) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await page.getByLabel("List price").fill("525000");
  await expect(status(page)).toContainText("Not saved");
  expect((await stored(key)).ListPrice).toBe("525000");
  // The page last heard 500000, and is asked for 500000. The server has something else.
  await page.getByLabel("List price").fill("500000");
  await page.waitForTimeout(1500);
  await expect(status(page)).toContainText("Not saved");
  lose = false;
  await saved(page);
  expect((await stored(key)).ListPrice).toBe("500000");
});

test("going to another app while a save is on its way, then typing on, is not taken for someone else's change", async ({ page }) => {
  await signIn(page);
  await start(page);
  const key = keyOf(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let sent = 0;
  await page.route("**/save", async (route) => {
    const first = ++sent === 1;
    const response = await route.fetch();
    if (first) await held;
    await route.fulfill({ response });
  });
  await page.getByLabel("City").fill("Port");
  await expect.poll(async () => (await stored(key))?.City).toBe("Port");
  await page.getByLabel("City").fill("Port Al");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await stored(key)).City).toBe("Port Al");
  await page.getByLabel("City").fill("Port Alder");
  release();
  await saved(page);
  expect(await stored(key)).toEqual({ City: "Port Alder" });
});

test("open on two devices, changes to different answers both stay, and to the same one the agent chooses", async ({ page, browser }) => {
  await signIn(page);
  await start(page);
  await page.getByLabel("City").fill("Port Alder");
  await saved(page);
  const other = await elsewhere(browser, page);
  await other.getByLabel("Year built").fill("1999");
  await other.getByLabel("List price").fill("500000");
  await saved(other);

  // The first device is told of neither until it saves, and then has both.
  await page.locator('[name="CountyOrParish"]').fill("King");
  await saved(page);
  await expect(page.getByLabel("Year built")).toHaveValue("1999");

  await other.getByLabel("List price").fill("510000");
  await saved(other);
  await page.getByLabel("List price").fill("490000");
  const conflict = page.getByTestId("conflict-ListPrice");
  await expect(conflict).toContainText("List price was also changed on another page or device. Here: “490000”. There: “510000”.");
  await expect(status(page)).toHaveText("Saved, except for what is below.");
  expect((await stored(keyOf(page))).ListPrice).toBe("510000");
  await conflict.getByRole("button", { name: "Keep what is here" }).click();
  await saved(page);
  expect((await stored(keyOf(page))).ListPrice).toBe("490000");

  await other.getByLabel("List price").fill("520000");
  await other.getByTestId("conflict-ListPrice").getByRole("button", { name: "Use the other one" }).click();
  await expect(other.getByLabel("List price")).toHaveValue("490000");
  await saved(other);

  // Deleted on one while open on the other: said, and not brought back unasked.
  const key = keyOf(page);
  await other.goto("/drafts");
  other.once("dialog", (d) => d.accept());
  await other.locator("li", { has: other.locator(`a[href="/drafts/${key}"]`) }).getByRole("button", { name: /Delete/ }).click();
  await expect.poll(() => stored(key)).toBeUndefined();
  await page.getByLabel("City").fill("Port Alder Heights");
  await expect(status(page)).toContainText("This draft was deleted on another page or device.");
  expect(await stored(key)).toBeUndefined();
  await page.getByRole("button", { name: "Start it again with what is on this page" }).click();
  await saved(page);
  expect(await stored(key)).toMatchObject({ City: "Port Alder Heights", ListPrice: "490000", YearBuilt: "1999" });
  await other.context().close();
});

test("signed out elsewhere, it says it is not saving, and saves after signing in again", async ({ page }) => {
  await signIn(page);
  await start(page);
  const key = keyOf(page);
  await page.getByLabel("City").fill("First");
  await saved(page);
  const tab = await page.context().newPage();
  await tab.goto("/drafts");
  await tab.getByRole("button", { name: "Sign out" }).click();
  await expect(tab).toHaveURL(/sign-in/);
  await page.getByLabel("City").fill("Second");
  await expect(status(page)).toContainText("You are signed out.");
  await signIn(tab);
  await saved(page);
  expect((await stored(key)).City).toBe("Second");
});

test("photos can begin a draft, keep their order, and are no one else's to see", async ({ page, browser }) => {
  await signIn(page);
  await start(page);
  const key = keyOf(page);
  const town = `Secretville ${run}`;
  await page.getByLabel("Add photos").setInputFiles([jpeg("a.jpg", 0), jpeg("b.jpg", 1)]);
  const photos = page.getByRole("img", { name: /^Photo \d+$/ });
  await expect(photos).toHaveCount(2);
  await expect(page.getByText(/Adding photo/)).toHaveCount(0);
  await saved(page);
  // Waited for: the photos are on the page before the browser has finished loading them.
  await expect.poll(() => photos.evaluateAll((all) => all.every((i) => (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
  const [first, second] = await photos.evaluateAll((all) => all.map((i) => i.getAttribute("src")!));

  // Seen by no one else, so the order needs no button.
  await page.getByRole("button", { name: "Make photo 2 the main photo" }).click();
  const order = async () => (await db.query(`select "PhotoKey" k from "OsmlsDraftPhoto" where "DraftKey" = $1 order by "Order"`, [key])).rows.map((r) => `/drafts/photo/${r.k}`);
  await expect.poll(order).toEqual([second, first]);
  await expect(page.getByRole("button", { name: "Save photo order" })).toHaveCount(0);
  // Typing goes on being saved beside it.
  await page.getByLabel("City").fill(town);
  await saved(page);
  await page.reload();
  await expect(photos.first()).toHaveAttribute("src", second);
  await page.getByRole("button", { name: "Remove photo 1" }).click();
  await expect(photos).toHaveCount(1);

  for (const who of ["sam.whitfield", "morgan.ellis"]) {
    const context = await browser.newContext();
    const other = await context.newPage();
    await signIn(other, who);
    for (const url of [first, second]) {
      expect((await other.request.get(url)).status()).toBe(404);
      expect((await other.request.get(url.replace("/drafts/photo/", "/media/"))).status()).toBe(404);
    }
    const response = await other.goto(`/drafts/${key}`);
    await expect(other.locator("body")).not.toContainText(town);
    if (who === "sam.whitfield") {
      expect(response!.status()).toBe(404);
      // Nor can it be written to, by asking directly.
      const write = (origin: string) => other.request.post(`/drafts/${key}/save`, { headers: { origin }, data: { started: true, changes: { City: { was: [town], now: "Taken" } } } });
      expect((await write(new URL(other.url()).origin)).status()).toBe(404);
    }
    await context.close();
  }
  expect((await page.request.post(`/drafts/${key}/save`, { headers: { origin: "https://elsewhere.example" }, data: { started: true, changes: { City: { was: [town], now: "Taken" } } } })).status()).toBe(403);
  expect((await (await browser.newContext()).request.get(first)).status()).toBe(401);
  expect(await stored(key)).toEqual({ City: town });
});

test("photos put in order on one device are not put in another order by the other unseen", async ({ page, browser }) => {
  await signIn(page);
  await start(page);
  const key = keyOf(page);
  await page.getByLabel("Add photos").setInputFiles([jpeg("a.jpg", 0), jpeg("b.jpg", 1), jpeg("c.jpg", 2)]);
  const photos = (p: Page) => p.getByRole("img", { name: /^Photo \d+$/ });
  const shown = (p: Page) => photos(p).evaluateAll((all) => all.map((i) => i.getAttribute("src")!.split("/").pop()!));
  const order = async () => (await db.query(`select "PhotoKey" k from "OsmlsDraftPhoto" where "DraftKey" = $1 order by "Order"`, [key])).rows.map((r) => r.k);
  await expect(photos(page)).toHaveCount(3);
  await expect(page.getByText(/Adding photo/)).toHaveCount(0);
  const [a, b, c] = await order();
  const other = await elsewhere(browser, page);

  await page.getByRole("button", { name: "Make photo 3 the main photo" }).click();
  await expect.poll(order).toEqual([c, a, b]);
  // The other still shows the first order.
  await other.getByRole("button", { name: "Make photo 2 the main photo" }).click();
  await expect(other.getByText(/put in another order on another page or device/)).toBeVisible();
  expect(await order()).toEqual([c, a, b]);
  await other.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => shown(other)).toEqual([c, a, b]);
  // Having seen it, it can be changed.
  await other.getByRole("button", { name: "Make photo 3 the main photo" }).click();
  await expect.poll(order).toEqual([b, c, a]);

  // Or the order here is kept on purpose.
  await page.getByRole("button", { name: "Move photo 1 later" }).click();
  await expect(page.getByText(/put in another order on another page or device/)).toBeVisible();
  const mine = await shown(page);
  expect(await order()).toEqual([b, c, a]);
  await page.getByRole("button", { name: "Save photo order" }).click();
  await expect.poll(order).toEqual(mine);
  await other.context().close();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("a draft can be begun, and what is left is one tap away", async ({ page }) => {
    await signIn(page);
    await start(page);
    await page.getByLabel("City").fill("Port Alder");
    await saved(page);
    await page.getByRole("button", { name: /things left to finish/ }).tap();
    await page.getByRole("button", { name: "List price" }).tap();
    await expect(page.getByLabel("List price")).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.goto("/drafts");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
