import { expect, type Page } from "@playwright/test";

/** From the menu or an address, an empty new listing. Returns the draft's key. */
export async function newListing(page: Page): Promise<string> {
  await page.goto("/drafts/new");
  await expect(page.getByRole("heading", { level: 1, name: "New listing" })).toBeVisible();
  return /\/drafts\/([0-9a-f-]{36})/.exec(page.url())![1];
}

/** Publishes the draft on the page, from its editor or its review. */
export async function publish(page: Page, status: "Active" | "Coming Soon" = "Active") {
  if (!new URL(page.url()).pathname.endsWith("/review")) await page.getByRole("link", { name: "Review", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Review before publishing" })).toBeVisible();
  await page.getByRole("radio", { name: new RegExp(`^${status}`) }).check();
  await page.getByRole("button", { name: `Publish as ${status}` }).click();
  await expect(page.getByRole("status")).toContainText("Published.");
}
