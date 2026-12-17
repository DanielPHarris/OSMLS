/*
 * A listing's photos on the edit page: several added at once, each kept or
 * refused by itself, put in order, and the order kept or given up knowingly.
 */
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { readFileSync } from "node:fs";

const password = process.env.DEMO_PASSWORD!;
const run = Date.now();
const image = (n: number) => readFileSync(`scripts/las-vegas-demo/photos/DEMO-LV-0002/${["1-exterior", "2-great-room", "3-pool-court"][n]}.jpg`);
const jpeg = (name: string, n: number) => ({ name, mimeType: "image/jpeg", buffer: image(n) });
let db: Client;
let key: string;

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
});
test.afterAll(() => db.end());
test.beforeEach(async () => {
  const { rows } = await db.query(
    `insert into "Property" ("StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ListingContractDate", "StreetNumber", "StreetName", "City",
       "StateOrProvince", "PostalCode", "UnparsedAddress", "BedroomsTotal", "BathroomsTotalInteger", "ListAgentKey", "ListOfficeKey")
     select 'Active', 'Residential', 400000, 400000, '2026-01-05', '1', $1::text, 'Photoville', 'WA', '96562', '1 ' || $1 || ', Photoville, WA 96562', 3, 2, m."MemberKey", m."OfficeKey"
     from "Member" m where m."MemberMlsId" = 'AG1001' returning "ListingKey"`,
    [`Gallery Way ${run}`],
  );
  key = rows[0].ListingKey;
});

async function openPhotos(page: Page) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("alex.rivera@osmls.example");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
  await page.goto(`/listings/${key}/edit`);
}
const photos = (page: Page) => page.getByRole("img", { name: /^Photo \d+$/ });
const shown = (page: Page) => photos(page).evaluateAll((all) => all.map((i) => i.getAttribute("src")!.split("/").pop()!));
const stored = async () => (await db.query(`select "MediaKey" from "Media" where "ResourceRecordKey" = $1 order by "Order"`, [key])).rows.map((r) => r.MediaKey);

test("several photos are added at once, and one that is refused is named without stopping the rest", async ({ page }) => {
  await openPhotos(page);
  await page.getByLabel("Add photos").setInputFiles([
    jpeg("front.jpg", 0),
    { name: "notes.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") },
    { name: "huge.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(8 * 1024 * 1024 + 1) },
    jpeg("room.jpg", 1),
    jpeg("pool.jpg", 2),
  ]);
  await expect(photos(page)).toHaveCount(3);
  const alert = page.getByRole("alert").filter({ hasText: "not added" });
  await expect(alert).toContainText("2 photos were not added");
  await expect(alert).toContainText("notes.jpg: Photos must be JPEG, PNG, or WebP images.");
  await expect(alert).toContainText("huge.jpg: That photo is larger than 8 MB.");
  await expect(alert.getByRole("button", { name: "Try again" })).toHaveCount(0);
  expect(await photos(page).evaluateAll((all) => all.every((i) => (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
});

test("a photo the connection lost can be sent again", async ({ page }) => {
  await openPhotos(page);
  let lose = true;
  await page.route(`**/listings/${key}/edit`, (route) => (lose && route.request().method() === "POST" ? route.abort() : route.continue()));
  await page.getByLabel("Add photos").setInputFiles([jpeg("front.jpg", 0), jpeg("room.jpg", 1)]);
  await expect(page.getByText("2 photos may not have been added")).toBeVisible();
  lose = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(photos(page)).toHaveCount(2);
  await expect(page.getByText("have been added")).toHaveCount(0);
});

test("a photo that was added, though the answer was lost, is not added twice by trying again", async ({ page }) => {
  await openPhotos(page);
  let lose = true;
  await page.route(`**/listings/${key}/edit`, async (route) => {
    if (!lose || route.request().method() !== "POST") return route.continue();
    await route.fetch(); // It reaches the server, which adds the photo.
    await route.abort();
  });
  await page.getByLabel("Add photos").setInputFiles([jpeg("front.jpg", 0), jpeg("room.jpg", 1)]);
  await expect(page.getByText("2 photos may not have been added")).toBeVisible();
  expect(await stored()).toHaveLength(2);
  lose = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("have been added")).toHaveCount(0);
  await expect(page.getByText(/Adding photo/)).toHaveCount(0);
  await expect(photos(page)).toHaveCount(2);
  expect(await stored()).toHaveLength(2);
});

test("a photo whose answer was lost is recognised on trying again, though the listing is now full", async ({ page }) => {
  await db.query(`insert into "Media" ("ResourceRecordKey", "MediaType", "Order", "OsmlsStoragePath") select $1, 'image/jpeg', i, 'none-' || i || '.jpg' from generate_series(1, 28) i`, [key]);
  await openPhotos(page);
  let sent = 0;
  await page.route(`**/listings/${key}/edit`, async (route) => {
    if (route.request().method() !== "POST" || ++sent > 1) return route.continue();
    await route.fetch(); // The first is added, and its answer lost. The second then takes the last place.
    await route.abort();
  });
  await page.getByLabel("Add photos").setInputFiles([jpeg("front.jpg", 0), jpeg("room.jpg", 1)]);
  await expect(page.getByText("1 photo may not have been added")).toBeVisible();
  await expect(photos(page)).toHaveCount(30);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => sent).toBe(3);
  await expect(page.getByText(/Adding photo/)).toHaveCount(0);
  await expect(page.getByText(/been added|not added/)).toHaveCount(0);
  expect(await stored()).toHaveLength(30);
});

test("photos cannot be moved while an order is being saved, so a later arrangement is never thrown away", async ({ page }) => {
  await openPhotos(page);
  await page.getByLabel("Add photos").setInputFiles([jpeg("a.jpg", 0), jpeg("b.jpg", 1), jpeg("c.jpg", 2)]);
  await expect(photos(page)).toHaveCount(3);
  await expect(page.getByText(/Adding photo/)).toHaveCount(0);
  const [a, b, c] = await stored();
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`**/listings/${key}/edit`, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Make photo 3 the main photo" }).click();
  await page.getByRole("button", { name: "Save photo order" }).click();
  await expect(page.getByRole("button", { name: "Saving…" })).toBeVisible();
  for (const name of ["Move photo 1 later", "Move photo 2 earlier", "Make photo 2 the main photo"]) await expect(page.getByRole("button", { name })).toBeDisabled();
  await expect(page.getByRole("listitem").filter({ has: photos(page) }).first()).toHaveAttribute("draggable", "false");
  answer();
  await expect(page.getByText("Photo order saved.")).toBeVisible();
  expect(await shown(page)).toEqual([c, a, b]);
  await expect(page.getByRole("button", { name: "Move photo 1 later" })).toBeEnabled();
});

test("photos are put in order by button and by dragging, and saved once", async ({ page }) => {
  await openPhotos(page);
  await page.getByLabel("Add photos").setInputFiles([jpeg("a.jpg", 0), jpeg("b.jpg", 1), jpeg("c.jpg", 2)]);
  await expect(photos(page)).toHaveCount(3);
  await expect(page.getByText(/Adding photo/)).toHaveCount(0);
  const [a, b, c] = await stored();

  await page.getByRole("button", { name: "Make photo 3 the main photo" }).click();
  expect(await shown(page)).toEqual([c, a, b]);
  await page.getByRole("button", { name: "Move photo 1 later" }).click();
  expect(await shown(page)).toEqual([c, b, a]);
  // Nothing is changed for anyone else until it is saved, and it can be undone.
  expect(await stored()).toEqual([a, b, c]);
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await shown(page)).toEqual([a, b, c]);

  await page.getByRole("listitem").filter({ has: page.getByRole("img", { name: "Photo 3" }) }).dragTo(page.getByRole("listitem").filter({ has: page.getByRole("img", { name: "Photo 1" }) }));
  expect(await shown(page)).toEqual([c, a, b]);

  // Leaving now asks first. Staying keeps the arrangement.
  const asked: string[] = [];
  page.once("dialog", (d) => (asked.push(d.message()), d.dismiss()));
  await page.getByRole("button", { name: "Save changes" }).click();
  expect(asked).toEqual(["The new photo order is not saved yet. Leave this page and lose it?"]);
  page.once("dialog", (d) => (asked.push(d.message()), d.dismiss()));
  await page.getByRole("link", { name: "Back to listing" }).click();
  expect(asked).toHaveLength(2);
  expect(await shown(page)).toEqual([c, a, b]);

  // Every order the page shows from here on is noted: it must not fall back to the old one on the way to saying it is saved.
  await page.evaluate(() => {
    const seen = new Set<string>();
    const note = () => {
      seen.add([...document.querySelectorAll('img[alt^="Photo "]')].map((i) => i.getAttribute("src")!.split("/").pop()).join());
      requestAnimationFrame(note);
    };
    note();
    (window as unknown as { seen: Set<string> }).seen = seen;
  });
  await page.getByRole("button", { name: "Save photo order" }).click();
  await expect(page.getByText("Photo order saved.")).toBeVisible();
  await expect(page.getByText("not saved yet")).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Photo 1", exact: true })).toHaveAttribute("src", `/media/${c}`);
  expect(await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen])).toEqual([[c, a, b].join()]);
  expect(await stored()).toEqual([c, a, b]);
  await page.getByRole("link", { name: "Back to listing" }).click();
  await expect(page.getByRole("img", { name: /^Photo 1 of/ })).toHaveAttribute("src", `/media/${c}`);
});

test("an order whose reply was lost can be undone, and the listing is put back too", async ({ page }) => {
  await openPhotos(page);
  await page.getByLabel("Add photos").setInputFiles([jpeg("a.jpg", 0), jpeg("b.jpg", 1)]);
  await expect(photos(page)).toHaveCount(2);
  await expect(page.getByText(/Adding photo/)).toHaveCount(0);
  const [a, b] = await stored();
  let lose = true;
  await page.route(`**/listings/${key}/edit`, async (route) => {
    if (!lose || route.request().method() !== "POST") return route.continue();
    await route.fetch();
    await route.abort();
  });
  await page.getByRole("button", { name: "Make photo 2 the main photo" }).click();
  await page.getByRole("button", { name: "Save photo order" }).click();
  await expect(page.getByText(/connection was lost/)).toBeVisible();
  expect(await stored()).toEqual([b, a]);
  lose = false;
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await shown(page)).toEqual([a, b]);
  // What is on screen is not what may have been saved, and the page does not pretend otherwise.
  await page.getByRole("button", { name: "Save photo order" }).click();
  await expect(page.getByText("Photo order saved.")).toBeVisible();
  expect(await stored()).toEqual([a, b]);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("photos are ordered by tapping, and nothing runs off the side", async ({ page }) => {
    await openPhotos(page);
    await page.getByLabel("Add photos").setInputFiles([jpeg("a.jpg", 0), jpeg("b.jpg", 1)]);
    await expect(photos(page)).toHaveCount(2);
    await expect(page.getByText(/Adding photo/)).toHaveCount(0);
    const [a, b] = await stored();
    await page.getByRole("button", { name: "Move photo 2 earlier" }).tap();
    await page.getByRole("button", { name: "Save photo order" }).tap();
    await expect(page.getByText("Photo order saved.")).toBeVisible();
    expect(await stored()).toEqual([b, a]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
