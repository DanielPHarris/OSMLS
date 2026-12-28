import type { Page } from "@playwright/test";

const PAGES = { Members: "/admin/members", Offices: "/admin/offices", Flags: "/admin/flags", Imports: "/admin/imports", "Data access": "/admin/data-access", "Sign-in security": "/admin/sign-in", "Listing expiry": "/admin/expiration", "Status changes": "/admin/status-changes", Assistants: "/admin/assistants", "Who sees a listing": "/admin/listing-visibility", "Fair housing": "/admin/fair-housing", Settings: "/admin/settings", Operations: "/admin/operations" } as const;

/** Goes to an administration page as staff do, through the menu. */
export async function openAdmin(page: Page, name: keyof typeof PAGES) {
  await page.getByRole("button", { name: "Administration" }).click();
  await page.locator("#admin-menu").getByRole("link", { name }).click();
}

/** The link to an administration page, whether or not the menu is open: for someone who may not go there it is not on the page at all. */
export const adminLink = (page: Page, name: keyof typeof PAGES) => page.locator(`header a[href="${PAGES[name]}"]`);
