/* Using the search page, the way a member does. Shared by the tests that pass through it. */
import { expect, type Page } from "@playwright/test";

/** Nothing typed is waiting to be sent and no answer is on its way. */
export const settled = (page: Page) => expect(page.locator('[data-testid="search"][data-ready]')).toBeVisible();

export async function openSearch(page: Page, address = "/search") {
  await page.goto(address);
  await settled(page);
}

export async function typeInBox(page: Page, text: string) {
  await settled(page);
  await page.getByLabel("Address, city, ZIP or listing number").fill(text);
  await settled(page);
}

const startsWith = (label: string) => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
const panel = (page: Page) => page.locator("[data-filter-panel]");

/** Opens a filter: one of the common ones by its button, any other by finding it in the list. */
export async function openFilter(page: Page, label: string) {
  await settled(page);
  const button = page.getByTestId("filters").getByRole("button", { name: startsWith(label) }).first();
  if (await button.isVisible()) await button.click();
  else {
    await page.getByRole("button", { name: "+ More filters" }).click();
    await page.getByLabel("Find a filter").fill(label);
    await panel(page).getByRole("button", { name: startsWith(label) }).click();
  }
  await expect(panel(page)).toHaveAttribute("aria-label", label);
  return panel(page);
}

export async function closeFilter(page: Page) {
  await settled(page);
  await panel(page).getByRole("button", { name: /^Show [\d,]+ listings?$/ }).click();
  await expect(panel(page)).toHaveCount(0);
}

export async function setRange(page: Page, label: string, ends: { least?: string; most?: string }) {
  const p = await openFilter(page, label);
  if (ends.least !== undefined) await p.getByLabel(`${label}, at least`).fill(ends.least);
  if (ends.most !== undefined) await p.getByLabel(`${label}, at most`).fill(ends.most);
  await closeFilter(page);
}

/** Exactly these statuses. The button says which are asked for, so it is found by where it stands. */
export async function setStatuses(page: Page, statuses: string[]) {
  await settled(page);
  await page.locator('[data-filter="status"]').click();
  for (const box of await panel(page).getByRole("checkbox").all()) {
    const label = (await box.locator("..").innerText()).trim();
    await box.setChecked(statuses.includes(label));
  }
  await closeFilter(page);
}

/** Every status: nothing ticked. */
export const anyStatus = (page: Page) => setStatuses(page, []);

export async function saveSearchAs(page: Page, name: string) {
  await settled(page);
  const save = page.getByTestId("save-search");
  if (!(await save.getByRole("textbox").isVisible())) await page.getByRole("button", { name: "Save search" }).last().click();
  await save.getByRole("textbox").fill(name);
  await save.getByRole("button", { name: "Save", exact: true }).click();
  return save;
}

export const results = (page: Page) => page.getByTestId("results").getByRole("listitem");
