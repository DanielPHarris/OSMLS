/*
 * The search page: everything found is counted, reached and on the map; blank
 * answers are apart; and it can be used on a phone.
 */
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { closeFilter, openFilter, openSearch, results, setRange, settled, typeInBox } from "./search-page";

const password = process.env.DEMO_PASSWORD!;
const run = Date.now();
const STREET = `Searchable Way ${run}`;
const TOTAL = 130;
let db: Client;

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  // Every tenth has no place on the map, thirty are on one spot, and one in three says how big it is.
  await db.query(
    `insert into "Property" ("StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ListingContractDate", "StreetNumber", "StreetName", "City",
       "StateOrProvince", "PostalCode", "UnparsedAddress", "BedroomsTotal", "BathroomsTotalInteger", "LivingArea", "Latitude", "Longitude", "ListAgentKey", "ListOfficeKey")
     select 'Active', 'Residential', 400000 + i, 400000 + i, '2026-01-05', i::text, $1::text, 'Findham', 'WA', '96561', i || ' ' || $1 || ', Findham, WA 96561', 3, 2,
       case when i % 3 = 0 then 1000 + i end,
       case when i % 10 > 0 then case when i <= 33 then 47.5 else 47.4 + i / 1000.0 end end,
       case when i % 10 > 0 then case when i <= 33 then -122.5 else -122.4 + i / 1000.0 end end,
       m."MemberKey", m."OfficeKey"
     from generate_series(1, ${TOTAL}) i, "Member" m where m."MemberMlsId" = 'AG1001'`,
    [STREET],
  );
});
test.afterAll(async () => {
  await db.query(`delete from "Property" where "StreetName" = $1`, [STREET]);
  await db.end();
});

async function signIn(page: Page) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("sam.whitfield@osmls.example");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
}
const count = (page: Page) => page.getByTestId("result-count");

test("counts everything, reaches it page by page, and puts every match on a map that page scrolling leaves alone", async ({ page }) => {
  await signIn(page);
  await typeInBox(page, `${STREET} findham`);
  await expect(count(page)).toHaveText(`${TOTAL} matching listings`);
  await expect(page.getByTestId("location-note")).toHaveText("117 on the map · 13 without a location");
  await expect(results(page)).toHaveCount(100);

  // The map has them all, though the list has only begun: the groups and pins in view add up.
  const map = page.getByTestId("search-map");
  await expect(map).toHaveAttribute("data-pins", "117");
  const onMap = () =>
    page.evaluate(() => [...document.querySelectorAll(".osmls-group")].reduce((n, g) => n + Number(g.textContent), document.querySelectorAll(".osmls-pin").length));
  await expect.poll(onMap).toBe(117);

  const view = () => page.locator(".osmls-group, .osmls-pin").evaluateAll((all) => all.map((e) => `${e.textContent} ${(e as HTMLElement).style.transform}`).sort());
  const before = await view();
  await map.hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
  expect(await view()).toEqual(before);

  // Listings on one spot can never be parted by zooming, so in the end the group lists them.
  const spot = page.getByRole("button", { name: "30 listings here" });
  const popup = page.locator(".maplibregl-popup");
  await expect(spot).toHaveCount(1);
  await spot.click();
  await expect(popup.getByRole("link")).toHaveCount(25);
  await expect(popup).toContainText("and 5 more in the list");

  // The next page is the rest and only the rest: nothing is sent twice and nothing is missed.
  const numbers = () => results(page).getByRole("link").allInnerTexts();
  const firstPage = await numbers();
  const pages = page.getByTestId("page-of-results");
  await expect(pages).toHaveText(`1 to 100 of ${TOTAL}`);
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await expect(pages).toHaveText(`101 to ${TOTAL} of ${TOTAL}`);
  await expect(results(page)).toHaveCount(30);
  expect(new Set([...firstPage, ...(await numbers())]).size).toBe(TOTAL);
  await expect(page.getByRole("link", { name: "Next", exact: true })).toHaveCount(0);
  // Turning the page is not a new search, so the map keeps everything.
  await expect(map).toHaveAttribute("data-pins", "117");

  // Opening a listing and coming back returns to the same page of the same search.
  await results(page).first().getByRole("link").click();
  await expect(page).toHaveURL(/\/listings\//);
  await page.goBack();
  await expect(pages).toHaveText(`101 to ${TOTAL} of ${TOTAL}`);
  await page.getByRole("link", { name: "Previous" }).click();
  await expect(pages).toHaveText(`1 to 100 of ${TOTAL}`);

  // A page past the end is the last page, and a changed search starts again at the first.
  const address = `/search?s=1&status=Active&q=${encodeURIComponent(STREET)}`;
  for (const asked of ["2", "999"]) {
    await openSearch(page, `${address}&page=${asked}`);
    await expect(pages).toHaveText(`101 to ${TOTAL} of ${TOTAL}`);
  }
  for (const asked of ["0", "-1", "two", "1.5"]) {
    await openSearch(page, `${address}&page=${asked}`);
    await expect(pages).toHaveText(`1 to 100 of ${TOTAL}`);
  }
  await openSearch(page, `${address}&page=2`);
  await setRange(page, "Price", { most: "400110" });
  await expect(pages).toHaveText("1 to 100 of 110");
  await expect(page).not.toHaveURL(/page=/);
});

test("the map never shows an earlier search's pins, while a new search's are on their way or when they fail", async ({ page }) => {
  await signIn(page);
  await typeInBox(page, STREET);
  const map = page.getByTestId("search-map");
  const marks = page.locator(".osmls-pin, .osmls-group");
  await expect(map).toHaveAttribute("data-pins", "117");
  await expect(marks).not.toHaveCount(0);
  // Left open over the map, a listing's details belong to the earlier search too.
  await page.getByRole("button", { name: "30 listings here" }).click();
  const popup = page.locator(".maplibregl-popup");
  await expect(popup).toBeVisible();

  // The next search's pins are held back.
  let answer: (what: "fail" | "send") => void = () => {};
  const held = new Promise<"fail" | "send">((resolve) => (answer = resolve));
  await page.route("**/search/pins?*", async (route) => ((await held) === "fail" ? route.abort() : route.continue()));
  await setRange(page, "Price", { most: "400050" });
  await expect(count(page)).toHaveText("50 matching listings");
  await expect(page.getByText("Placing the listings…")).toBeVisible();
  await expect(marks).toHaveCount(0);
  await expect(popup).toHaveCount(0);

  // And then never come.
  answer("fail");
  await expect(page.getByRole("alert").filter({ hasText: "could not be put on the map" })).toBeVisible();
  await expect(marks).toHaveCount(0);

  // A search that works shows its own, and the message goes.
  await page.unroute("**/search/pins?*");
  await setRange(page, "Price", { most: "400020" });
  await expect(map).toHaveAttribute("data-pins", "18");
  await expect(marks).not.toHaveCount(0);
  await expect(page.getByText("could not be put on the map")).toHaveCount(0);

  // Going back to a search that worked earlier asks again. What it was sent before is not shown in the meantime, nor if asking fails.
  await page.route("**/search/pins?*", (route) => route.abort());
  const alert = page.getByRole("alert").filter({ hasText: "could not be put on the map" });
  for (const [most, matches] of [["400050", 50], ["400020", 20]] as const) {
    await setRange(page, "Price", { most });
    await expect(count(page)).toHaveText(`${matches} matching listings`);
    await expect(alert).toBeVisible();
    await expect(marks).toHaveCount(0);
  }
});

test("asks before ticked listings are lost by turning the page or opening one", async ({ page }) => {
  await signIn(page);
  await typeInBox(page, STREET);
  const asked: string[] = [];
  let answer = false;
  page.on("dialog", (dialog) => {
    asked.push(dialog.message());
    return answer ? dialog.accept() : dialog.dismiss();
  });
  const ticks = page.getByLabel(/^Tick/);
  const next = page.getByRole("link", { name: "Next", exact: true });
  const pages = page.getByTestId("page-of-results");
  await ticks.nth(0).check();
  await ticks.nth(1).check();
  await next.click();
  await results(page).nth(2).getByRole("link").click();
  expect(asked).toEqual(Array(2).fill("You have ticked 2 listings that are not in a collection yet. Leave this page and lose the ticks?"));
  await expect(pages).toHaveText(`1 to 100 of ${TOTAL}`);
  await expect(ticks.nth(0)).toBeChecked();
  await expect(ticks.nth(1)).toBeChecked();

  answer = true;
  await next.click();
  await expect(pages).toHaveText(`101 to ${TOTAL} of ${TOTAL}`);
  expect(asked).toHaveLength(3);
  // With nothing ticked there is nothing to ask.
  await page.getByRole("link", { name: "Previous" }).click();
  await expect(pages).toHaveText(`1 to 100 of ${TOTAL}`);
  expect(asked).toHaveLength(3);
});

test("listings that left a question blank are apart from the matches", async ({ page }) => {
  await signIn(page);
  await typeInBox(page, STREET);
  await setRange(page, "Living area (sq ft)", { least: "1,050" });
  // Of the 43 that answered, 27 are this big. The other 87 did not say.
  await expect(count(page)).toHaveText("27 matching listings");
  const blank = page.getByTestId("blank-answers");
  await expect(blank).toHaveText("87 more did not answer “Living area”");
  await blank.click();
  await expect(count(page)).toHaveText("87 listings that did not answer “Living area”");
  await expect(results(page).filter({ hasText: "Living area: not answered" })).toHaveCount(87);
  await expect(page.getByTestId("search-map")).toHaveAttribute("data-pins", /^(7|8)\d$/);
  // A report or file holds matches, so neither is offered here.
  await expect(page.getByText("Print or export")).toHaveCount(0);
  await blank.click();
  await expect(count(page)).toHaveText("27 matching listings");
});

test("a closing date looks at closed listings, and taking it away puts the statuses back", async ({ page }) => {
  await signIn(page);
  await openSearch(page);
  const status = page.locator('[data-filter="status"]');
  await (await openFilter(page, "Closing date")).getByLabel("Last 12 months").check();
  await closeFilter(page);
  await expect(page).toHaveURL(/closedWithin=12m/);
  await expect(status).toContainText(/^Closed/);
  await expect(results(page).first()).toContainText(/Closed \$/);
  await page.getByRole("button", { name: "Remove Closing date" }).click();
  await expect(status).toContainText("Active, Coming Soon");
  await expect(page).not.toHaveURL(/closedWithin/);

  const dates = await openFilter(page, "Closing date");
  await dates.getByLabel("Choose dates").check();
  await dates.getByLabel("From").fill("2/30/2026");
  await dates.getByLabel("To").focus();
  await dates.getByLabel("To").blur();
  await expect(dates.getByRole("alert")).toContainText("month/day/year");
  await expect(dates.getByRole("button", { name: "Enter a date" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dates).toHaveCount(0);
});

test("keeps the view a member chose, and Start over clears the search", async ({ page }) => {
  await signIn(page);
  await typeInBox(page, STREET);
  await page.getByRole("button", { name: "List", exact: true }).last().click();
  await expect(page.getByTestId("search-map")).toBeHidden();
  await page.reload();
  await settled(page);
  await expect(results(page).first()).toBeVisible();
  await expect(page.getByTestId("search-map")).toHaveCount(0);
  await page.getByRole("button", { name: "Start over" }).click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByLabel("Address, city, ZIP or listing number")).toHaveValue("");
});

test("works on a phone: one view at a time, and every filter in use in sight", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await typeInBox(page, STREET);
  await expect(results(page).first()).toBeVisible();
  // No map is made until it is asked for.
  await expect(page.getByTestId("search-map")).toHaveCount(0);

  const pick = async (label: string) => {
    await settled(page);
    await page.getByRole("button", { name: /^Filters \(/ }).click();
    const panel = page.locator("[data-filter-panel]");
    await panel.getByRole("button", { name: new RegExp(`^${label}`) }).click();
    return panel;
  };
  for (const [label, most] of [["Price", "900000"], ["Bedrooms", "4"], ["Bathrooms", "3"], ["Living area", "2000"]]) {
    const panel = await pick(label);
    await panel.getByLabel(/at most$/).fill(most);
    await closeFilter(page);
  }
  await expect(page.getByRole("button", { name: "Filters (5)" })).toBeVisible();
  const filters = page.getByTestId("filters");
  for (const text of ["Active, Coming Soon", "Price: up to $900,000", "Bedrooms: up to 4", "Bathrooms: up to 3", "Living area (sq ft): up to 2,000"]) {
    const box = (await filters.getByText(text).boundingBox())!;
    expect(box.x >= 0 && box.x + box.width <= 390, text).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.getByRole("button", { name: "Map", exact: true }).first().click();
  await expect(page.getByTestId("search-map")).toHaveAttribute("data-pins", "39");
  await expect(results(page).first()).toBeHidden();
});

test("a phone has the site's menu behind one button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await settled(page);
  const button = page.getByRole("button", { name: "Menu" });
  const menu = page.locator("#phone-menu");
  await expect(page.getByRole("link", { name: "Saved searches" })).toBeHidden();
  await button.click();
  // The pages, then the member's own name, which leads to their account.
  await expect(menu.getByRole("link")).toHaveText(["Search", "Saved searches", "Collections", "My listings", "My drafts", "New listing", "Sam Whitfield · Agent"]);
  await expect(menu.getByRole("link", { name: "Sam Whitfield · Agent" })).toHaveAttribute("href", "/account");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // Choosing a page goes there and puts the menu away.
  await button.click();
  await menu.getByRole("link", { name: "Saved searches" }).click();
  await expect(page).toHaveURL(/\/saved-searches/);
  await expect(menu).toHaveCount(0);
  await button.click();
  await menu.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(button).toHaveCount(0);
});

test("the map's data is for signed-in members only", async ({ page, browser }) => {
  await signIn(page);
  const pins = `/search/pins?s=1&q=${encodeURIComponent(STREET)}`;
  const sent = (await (await page.request.get(pins)).json()) as unknown[][];
  expect(sent).toHaveLength(117);
  const one = await (await page.request.get(`/search/pins/${sent[0][0]}`)).json();
  expect(Object.keys(one).sort()).toEqual(["address", "facts", "id"]);
  expect((await page.request.get("/search/pins/not-a-key")).status()).toBe(404);
  const visitor = await browser.newContext();
  for (const address of [pins, `/search/pins/${sent[0][0]}`]) {
    const refused = await visitor.request.get(address);
    expect(refused.status()).toBe(401);
    expect(await refused.text()).not.toContain("Searchable");
  }
  await visitor.close();
});
