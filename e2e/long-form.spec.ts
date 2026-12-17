/*
 * The entry form of an MLS with far more fields than OSMLS starts with: it opens
 * folded, any question can be found, and the MLS's own sections are there.
 * Every form asks what is described here, so this runs alone and takes it away.
 */
import { expect, test } from "@playwright/test";
import { Client } from "pg";

const SECTIONS = ["Water and irrigation", "Kitchen", "Views", "Barns and fencing"];
let db: Client;
const clear = () => db.query(`delete from "OsmlsFieldDefinition" where "FieldName" like 'LongForm%'`);
test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  await clear();
  await db.query(
    `insert into "OsmlsFieldDefinition" ("FieldName", "DisplayName", "Kind", "PropertyTypes", "Section")
     select 'LongForm' || i, case when i = 77 then 'Artesian well' else 'Question ' || i end, 'boolean', '{Residential}', ($1::text[])[1 + i % 4] from generate_series(1, 140) i`,
    [SECTIONS],
  );
});
test.afterAll(async () => {
  await clear();
  await db.end();
});

test("a form of over 170 questions is short to look at, and any question is a few letters away", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("alex.rivera@osmls.example");
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
  await page.goto("/drafts");
  await page.getByRole("main").getByRole("link", { name: "New listing" }).click();
  await page.getByLabel("Property type").selectOption("Residential");
  await expect(page.getByTestId("save-status")).toHaveText("All changes saved");
  await page.reload();

  // Only the sections with something needed are open, and photos.
  const section = (name: string) => page.locator(`details[data-section="${name}"]`);
  for (const name of SECTIONS) await expect(section(name)).not.toHaveAttribute("open");
  for (const name of ["Address and location", "Property", "Photos"]) await expect(section(name)).toHaveAttribute("open", "");
  await expect(section("Water and irrigation")).toContainText("0 of 35 answered");

  await page.getByLabel("Find a question").fill("art we");
  await expect(page.getByTestId("found-questions")).toHaveText(/Artesian well/);
  await page.getByTestId("found-questions").getByRole("button").click();
  const well = page.getByRole("group", { name: "Artesian well" });
  await expect(well).toBeFocused();
  await well.getByRole("button", { name: "Yes" }).click();
  await expect(page.getByTestId("save-status")).toHaveText("All changes saved");
  await page.reload();
  await page.getByRole("button", { name: "Open all sections" }).click();
  await expect(well.getByRole("button", { name: "Yes" })).toHaveAttribute("aria-pressed", "true");
  await page.goto("/drafts");
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("drafts").getByRole("button", { name: /Delete/ }).first().click();
});
