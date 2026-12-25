/*
 * "Forgot password?" through the screens: the same answer for anyone, a link by
 * email for a member, and the new password lets them in.
 */
import { expect, test, type Page } from "@playwright/test";
import { openAdmin } from "./admin-menu";

const run = Date.now();
const EMAIL = `forgetful-${run}@osmls.example`;
const mailpit = process.env.MAILPIT_URL ?? "http://localhost:8025";
const messagesTo = async (address: string) => (await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`)).json()).messages as { ID: string; Subject: string }[];

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
async function forgot(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading")).toHaveText("Forgot your password?");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send me a link" }).click();
  const panel = page.getByTestId("forgot-password");
  await expect(panel.getByRole("heading")).toHaveText("Check your email");
  await expect(panel.getByRole("heading")).toBeFocused();
  // The boxes are gone, so it cannot look as if it were still to be done.
  await expect(panel.getByRole("textbox")).toHaveCount(0);
  return (await panel.innerText()).replaceAll(email, "THEM");
}

test("a member who forgot their password gets back in, and nobody learns who has an account", async ({ page, browser }) => {
  await signIn(page, "morgan.ellis@osmls.example", process.env.DEMO_PASSWORD!);
  await expect(page).toHaveURL(/\/search/);
  await openAdmin(page, "Members");
  const add = page.getByTestId("add-member");
  await add.getByLabel("First name").fill("For");
  await add.getByLabel("Last name").fill(`Getful${run}`);
  await add.getByLabel("Email").fill(EMAIL);
  await add.getByLabel("Member ID").fill(`FG${run}`);
  await add.getByLabel("Office (agents and brokerage staff)").selectOption({ label: "Harborview Realty (Demo)" });
  await add.getByRole("button", { name: "Add member" }).click();
  await expect(add.getByRole("status")).toHaveText(`For Getful${run} was added.`);
  await expect(add.getByRole("textbox")).toHaveCount(0);
  // The form comes back empty when it is asked for.
  await add.getByRole("button", { name: "Add another member" }).click();
  await expect(add.getByLabel("First name")).toHaveValue("");

  const theirs = await (await browser.newContext()).newPage();
  const nobody = `nobody-${run}@osmls.example`;
  expect(await forgot(theirs, EMAIL)).toBe(await forgot(theirs, nobody));
  await expect(async () => expect((await messagesTo(EMAIL)).map((m) => m.Subject).sort()).toEqual(["Reset your OSMLS password", "Set your OSMLS password"])).toPass({ timeout: 10_000 });
  expect(await messagesTo(nobody)).toEqual([]);

  const { ID } = (await messagesTo(EMAIL)).find((m) => m.Subject.startsWith("Reset"))!;
  const { Text } = await (await fetch(`${mailpit}/api/v1/message/${ID}`)).json();
  await theirs.goto(/\/set-password\/[\w-]{43}/.exec(Text)![0]);
  await theirs.getByLabel("New password", { exact: true }).fill("remembered-this-time-too");
  await theirs.getByLabel("New password again").fill("remembered-this-time-too");
  await theirs.getByRole("button", { name: "Set password" }).click();
  await expect(theirs.getByRole("heading")).toHaveText("Your password is set");
  await signIn(theirs, EMAIL, "remembered-this-time-too");
  await expect(theirs).toHaveURL(/\/search/);
});
