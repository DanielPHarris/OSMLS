/*
 * Described listing fields in the browser: what an agent is asked depends on
 * the property type, the answers can be searched, and a field loaded while the
 * application is running is asked, searched and recorded without a restart.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { newListing, publish } from "./entry";
import { closeFilter, openFilter, openSearch, saveSearchAs, setRange, typeInBox } from "./search-page";

const password = process.env.DEMO_PASSWORD!;

async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
}

/** What an operator does, against the database the running server uses. */
function loadField(description: object) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "osmls-fields-e2e-")), "field.json");
  writeFileSync(file, JSON.stringify(description));
  execFileSync("pnpm", ["exec", "tsx", "scripts/load-fields.ts", file], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL }, stdio: "pipe" });
}

const fact = (page: Page, label: string) => page.locator("dt", { hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::dd[1]");

test("an agent answers described fields, members search them, and a new one needs no restart", async ({ page }) => {
  const street = `Described Field Ln ${Date.now()}`;
  await signIn(page, "alex.rivera@osmls.example");
  await page.getByRole("link", { name: "New listing" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New listing" })).toBeVisible();

  // ---- The questions follow the property type ----
  await page.getByLabel("Property type").selectOption("Residential");
  await expect(page.getByLabel("Garage spaces")).toBeVisible();
  await page.getByLabel("Property type").selectOption("Land");
  await expect(page.getByLabel("Garage spaces")).toHaveCount(0);
  await expect(page.getByLabel("Bedrooms")).toHaveCount(0);
  await expect(page.getByLabel("First association fee")).toBeVisible();
  await page.getByLabel("Property type").selectOption("Residential");

  for (const [label, value] of [["List price", "525000"], ["Listing contract date", "2026-01-05"], ["Listing agreement expires", "2999-12-31"], ["Street number", "42"], ["Street name", street], ["City", "Port Alder"], ["State", "WA"], ["ZIP code", "98001"], ["Bedrooms", "3"], ["Bathrooms", "2"]])
    await page.getByLabel(label).fill(value);

  // ---- A wrong answer is marked, next to the question, and nothing typed is lost ----
  await page.getByLabel("Garage spaces").fill("two");
  await page.getByLabel("Garage spaces").blur();
  await expect(page.getByText("Garage spaces must be a number in steps of 0.5.").first()).toBeVisible();
  await expect(page.getByLabel("Street name")).toHaveValue(street);
  await page.getByLabel("Garage spaces").fill("0");
  await publish(page);
  const listingUrl = page.url().split("?")[0];
  // Zero is an answer. A blank is not.
  await expect(fact(page, "Garage spaces")).toHaveText("0");
  await expect(fact(page, "Number of stories")).toHaveText("Not answered");

  // ---- A field described while the server runs ----
  const pool = JSON.parse(readFileSync("fields/private-pool.json", "utf8"));
  loadField(pool);
  await page.goto(`${listingUrl}/edit`);
  const poolQuestion = page.getByRole("group", { name: "Private pool" });
  // Neither yes nor no until it is answered, and an answer can be taken back.
  await expect(poolQuestion.getByRole("button", { pressed: true })).toHaveCount(0);
  await poolQuestion.getByRole("button", { name: "No" }).click();
  await poolQuestion.getByRole("button", { name: "No" }).click();
  await expect(poolQuestion.getByRole("button", { pressed: true })).toHaveCount(0);
  await poolQuestion.getByRole("button", { name: "Yes" }).click();
  await page.getByLabel("Garage spaces").fill("2.5");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toContainText("Changes saved.");
  await expect(fact(page, "Private pool")).toHaveText("Yes");

  // ---- Searching, saving the search, and running it again ----
  await openSearch(page);
  await typeInBox(page, street);
  await (await openFilter(page, "Property type")).getByLabel("Residential", { exact: true }).check();
  await closeFilter(page);
  await setRange(page, "Garage spaces", { least: "2.5" });
  // Loaded while the application was running, and offered like any other.
  await (await openFilter(page, "Private pool")).getByLabel("Yes").check();
  await closeFilter(page);
  await expect(page.getByTestId("result-count")).toHaveText("1 matching listing");
  await saveSearchAs(page, street);
  await expect(page.getByText("Search saved.")).toBeVisible();
  await page.goto("/saved-searches");
  await expect(page.getByText(/garage spaces: 2.5 or more · private pool: yes/)).toBeVisible();

  // Number of stories was never answered, so asking about it leaves the listing out.
  await page.goto(`/search?s=1&address=${encodeURIComponent(street)}&Stories.max=200`);
  await expect(page.getByTestId("result-count")).toHaveText("No listings match");
  await expect(page.getByTestId("blank-answers")).toHaveText("1 more did not answer “Number of stories”");

  // ---- Retired: the saved search still finds what it found, and says so ----
  loadField({ ...pool, retired: true });
  await openSearch(page);
  await page.getByRole("button", { name: "+ More filters" }).click();
  await page.getByLabel("Find a filter").fill("pool");
  await expect(page.getByText("No filter by that name.")).toBeVisible();
  await page.goto(`/search?s=1&address=${encodeURIComponent(street)}&PoolPrivateYN.is=yes`);
  await expect(page.getByTestId("result-count")).toHaveText("1 matching listing");
  await expect(page.getByTestId("retired-fields")).toContainText("Private pool");

  // ---- Bathrooms by type must agree with the total, and dues are compared by the month ----
  await page.goto(`${listingUrl}/edit`);
  await page.getByLabel("Full baths").fill("3");
  await page.getByLabel("First association fee").fill("100");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("The bathrooms listed by type come to 3, which is more than the total of 2.")).toBeVisible();
  await expect(page.getByText("Say how often this fee is paid.")).toBeVisible();
  await page.getByLabel("Full baths").fill("1");
  await page.getByLabel("Half baths").fill("1");
  await page.getByLabel("First fee is paid").selectOption("Monthly");
  await page.getByLabel("Second association fee").fill("300");
  await page.getByLabel("Second fee is paid").selectOption("Quarterly");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toContainText("Changes saved.");
  await expect(fact(page, "Reported dues a month")).toHaveText("$200.00");
  for (const [most, count] of [["199", "No listings match"], ["200", "1 matching listing"]]) {
    await openSearch(page);
    await typeInBox(page, street);
    await setRange(page, "Association dues a month", { most });
    await expect(page.getByTestId("result-count")).toHaveText(count);
  }

  // ---- Changing the type warns first, then removes what no longer applies ----
  await page.goto(`${listingUrl}/edit`);
  await page.getByLabel("Property type").selectOption("Land");
  await expect(page.getByTestId("dropped-answers")).toContainText("Bedrooms, Bathrooms, Garage spaces");
  // Retired, and still said: the answer is about to go.
  await expect(page.getByTestId("dropped-answers")).toContainText("Private pool");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Garage spaces")).toHaveCount(0);
  await expect(fact(page, "Bedrooms")).toHaveCount(0);
  // Land can have an association, so that stays.
  await expect(fact(page, "Reported dues a month")).toHaveText("$200.00");

  // ---- Staff see it all in the history ----
  await page.getByRole("button", { name: "Sign out" }).click();
  await signIn(page, "morgan.ellis@osmls.example");
  await page.goto(listingUrl);
  const rows = page.getByTestId("history-table").locator("tbody tr");
  // Answered, then removed when the home became land, although the field was retired by then.
  await expect(rows.filter({ hasText: "Private pool" })).toHaveText([/Private pool\s*Yes\s*Not answered/, /Private pool\s*Not answered\s*Yes/]);
  await expect(rows.filter({ hasText: "Garage spaces" })).toHaveCount(2);
});

test("a field called something else since a review was opened is shown again under its new name", async ({ page }) => {
  const street = `Renamed Field Ln ${Date.now()}`;
  const covered = { name: "TestCovered", label: "Covered spaces", kind: "boolean", propertyTypes: ["Residential"], searchable: false };
  loadField(covered);
  await signIn(page, "alex.rivera@osmls.example");
  await newListing(page);
  await page.getByLabel("Property type").selectOption("Residential");
  for (const [label, value] of [["List price", "525000"], ["Listing contract date", "2026-01-05"], ["Listing agreement expires", "2999-12-31"], ["Street number", "42"], ["Street name", street], ["City", "Port Alder"], ["State", "WA"], ["ZIP code", "98001"], ["Bedrooms", "3"], ["Bathrooms", "2"]])
    await page.getByLabel(label).fill(value);
  await page.getByRole("group", { name: "Covered spaces" }).getByRole("button", { name: "Yes" }).click();
  await page.getByRole("link", { name: "Review", exact: true }).first().click();
  await expect(page.getByTestId("review-listing")).toContainText("Covered spaces");

  loadField({ ...covered, label: "Carport" });
  await page.getByRole("radio", { name: /^Active/ }).check();
  await page.getByRole("button", { name: "Publish as Active" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not published yet" })).toContainText("These changed after you opened this page: Covered spaces, Carport.");
  await expect(page.getByTestId("review-listing")).toContainText("Carport");
  await expect(page.getByTestId("review-listing")).not.toContainText("Covered spaces");
  await publish(page);
  await expect(fact(page, "Carport")).toHaveText("Yes");
  loadField({ ...covered, label: "Carport", retired: true });
});
