/*
 * The header: on one line however much a member may administer and however long
 * their name, with administration behind one button.
 */
import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, who: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(`${who}@osmls.example`);
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
}
/** Whether everything in the header sits on one line, and nothing runs off the side. */
const oneLine = (page: Page) =>
  page.evaluate(() => {
    const shown = [...document.querySelectorAll("header nav > a, header nav > div > button, header form button, header a")].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
    const middles = shown.map((b) => b.top + b.height / 2);
    return Math.max(...middles) - Math.min(...middles) < 8 && document.documentElement.scrollWidth <= innerWidth && document.querySelector("header")!.getBoundingClientRect().height < 70;
  });

test("staff holding every permission have one line, at any width, with letters as wide as they come", async ({ page }) => {
  await signIn(page, "morgan.ellis");
  for (const width of [1440, 1100, 900, 780]) {
    await page.setViewportSize({ width, height: 800 });
    expect([width, await oneLine(page)]).toEqual([width, true]);
  }
  // A name longer than there is room for is cut short. It pushes nothing out of place.
  await page.evaluate(() => {
    const who = [...document.querySelectorAll("header a")].find((s) => s.textContent!.includes("MLS staff"))!;
    who.textContent = "Wilhelmina Montgomery-Featherstonehaugh of the Western Division · MLS staff".repeat(2);
  });
  for (const width of [1440, 800]) {
    await page.setViewportSize({ width, height: 800 });
    expect([width, await oneLine(page)]).toEqual([width, true]);
  }
});

test("the administration menu opens, goes where it says, and closes", async ({ page }) => {
  await signIn(page, "morgan.ellis");
  const button = page.getByRole("button", { name: "Administration" });
  const menu = page.locator("#admin-menu");
  await expect(menu).toBeHidden();
  await button.press("Enter");
  await expect(menu.getByRole("link")).toHaveText(["Members", "Offices", "Flags", "Imports", "Data access", "Sign-in security", "Listing expiry", "Status changes", "Assistants", "Who sees a listing", "Fair housing", "Settings", "Operations"]);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
  await button.click();
  await page.getByRole("main").click({ position: { x: 5, y: 5 } });
  await expect(menu).toBeHidden();
  await button.click();
  await menu.getByRole("link", { name: "Offices" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Offices" })).toBeVisible();
  await expect(menu).toBeHidden();
});

test("an agent has no such menu, and has one line too", async ({ page }) => {
  await signIn(page, "sam.whitfield");
  await expect(page.getByRole("button", { name: "Administration" })).toHaveCount(0);
  await expect(page.locator('a[href^="/admin"]')).toHaveCount(0);
  for (const width of [1100, 900, 780]) {
    await page.setViewportSize({ width, height: 800 });
    expect([width, await oneLine(page)]).toEqual([width, true]);
  }
});

test("on a phone, administration is a part of the one menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "morgan.ellis");
  await page.getByRole("button", { name: "Menu" }).click();
  const menu = page.locator("#phone-menu");
  await expect(menu).toContainText("Administration");
  await menu.getByRole("link", { name: "Members" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
});
