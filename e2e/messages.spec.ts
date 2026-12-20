/*
 * What the screens say once something is done or refused: a refused form keeps
 * what was typed, and what happened is still said when the row it happened to
 * has gone.
 */
import { expect, test, type Page } from "@playwright/test";

const run = Date.now();
async function signIn(page: Page, who: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(`${who}@osmls.example`);
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
}

test("a refused form keeps everything typed, and marks what to put right", async ({ page }) => {
  await signIn(page, "morgan.ellis");
  await page.goto("/admin/offices");
  const add = page.getByTestId("add-office");
  const taken = await page.getByTestId("offices").getByRole("row").nth(1).getByRole("cell").nth(1).innerText();
  const main = await add.getByLabel("Branch of").locator("option").nth(1).getAttribute("value");
  await add.getByLabel("Office name").fill(`Kept ${run}`);
  await add.getByLabel("Office ID").fill(taken);
  await add.getByLabel("City (optional)").fill("Port Alder");
  await add.getByLabel("Branch of").selectOption(main!);
  await add.getByRole("button", { name: "Add office" }).click();
  await expect(add.getByRole("alert")).toHaveText("Check what is marked in red.");
  await expect(add.locator("label", { hasText: "Office ID" })).toContainText("Another office already has");
  await expect(add.getByLabel("Office name")).toHaveValue(`Kept ${run}`);
  await expect(add.getByLabel("City (optional)")).toHaveValue("Port Alder");
  await expect(add.getByLabel("Branch of")).toHaveValue(main!);
  // Only what was wrong is typed again.
  await add.getByLabel("Office ID").fill(`KEPT${run}`);
  await add.getByRole("button", { name: "Add office" }).click();
  await expect(add.getByRole("status")).toHaveText(`Kept ${run} was added.`);
  await expect(add.getByRole("alert")).toHaveCount(0);
});

test("what happened to something is said after its row has gone, and a choice saved stays chosen", async ({ page }) => {
  await signIn(page, "sam.whitfield");
  await page.goto("/search?minPrice=100001");
  await page.getByRole("button", { name: "Save search" }).first().click();
  const save = page.getByTestId("save-search");
  await save.getByLabel("Name this search").fill(`Goes ${run}`);
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await expect(save.getByRole("status")).toHaveText("Search saved.");

  await page.goto("/saved-searches");
  const row = page.getByTestId("saved-searches").getByRole("listitem").filter({ hasText: `Goes ${run}` });
  await row.getByLabel(`Email alerts for Goes ${run}`, { exact: true }).selectOption("weekly");
  await row.getByRole("button", { name: /Save email alerts/ }).click();
  await expect(row.getByRole("status")).toContainText("Email alerts saved.");
  await expect(row.getByLabel(`Email alerts for Goes ${run}`, { exact: true })).toHaveValue("weekly");
  await row.getByRole("button", { name: `Delete Goes ${run}` }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Saved search deleted." })).toBeInViewport();
});

test("nothing can be changed while it is being saved, so what is shown as saved is what was saved", async ({ page }) => {
  await signIn(page, "sam.whitfield");
  await page.goto("/search?minPrice=100002");
  await page.getByRole("button", { name: "Save search" }).first().click();
  const save = page.getByTestId("save-search");
  await save.getByLabel("Name this search").fill(`Slow ${run}`);
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await expect(save.getByRole("status")).toHaveText("Search saved.");
  await page.goto("/saved-searches");
  const row = page.getByTestId("saved-searches").getByRole("listitem").filter({ hasText: `Slow ${run}` });
  const often = row.getByLabel(`Email alerts for Slow ${run}`, { exact: true });
  const button = row.getByRole("button", { name: /Save email alerts/, includeHidden: true });

  // The answer is held back until the agent has tried to change their mind.
  let answer!: () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/saved-searches", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await often.selectOption("weekly");
  const place = (await often.boundingBox())!;
  await button.click();
  await expect(row.locator("form[inert]")).toHaveCount(1);
  // As a person would, by mouse and by keyboard: neither reaches it.
  await page.mouse.click(place.x + 10, place.y + 10);
  await often.focus();
  await page.keyboard.press("d");
  await expect(often).toHaveValue("weekly");
  answer();

  await expect(row.getByRole("status")).toContainText("Email alerts saved.");
  await expect(row.locator("form[inert]")).toHaveCount(0);
  await expect(often).toHaveValue("weekly");
  // Whoever uses the keyboard is where they were, and can change it again.
  await expect(button).toBeFocused();
  await often.focus();
  await page.keyboard.press("d");
  await expect(often).toHaveValue("daily");
  await page.reload();
  await expect(often).toHaveValue("weekly");
});

test("what was wrong with a field stops being said once the field is changed", async ({ page }) => {
  await signIn(page, "morgan.ellis");
  await page.goto("/admin/offices");
  const add = page.getByTestId("add-office");
  const taken = await page.getByTestId("offices").getByRole("row").nth(1).getByRole("cell").nth(1).innerText();
  await add.getByLabel("Office name").fill(`Corrected ${run}`);
  await add.getByLabel("Office ID").fill(taken);
  await add.getByRole("button", { name: "Add office" }).click();
  const said = add.locator("label", { hasText: "Office ID" });
  await expect(said).toContainText("Another office already has");
  // Another field changed: the message stays, since this field is as wrong as it was.
  await add.getByLabel("Office name").fill(`Corrected again ${run}`);
  await expect(said).toContainText("Another office already has");
  await expect(add.getByRole("alert")).toHaveText("Check what is marked in red.");
  // The field itself changed: it is no longer known to be wrong, so nothing says that it is.
  await add.getByLabel("Office ID").fill(`${taken}-other`);
  await expect(said).not.toContainText("Another office already has");
  await expect(add.getByRole("alert")).toHaveCount(0);
  // Sent again still wrong, it is said again.
  await add.getByLabel("Office ID").fill(taken);
  await add.getByRole("button", { name: "Add office" }).click();
  await expect(said).toContainText("Another office already has");
});
