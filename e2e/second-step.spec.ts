/*
 * Two-step sign-in through the screens: a member turns it on, signs in with a code from their
 * authenticator and with a recovery code, and, having lost both, is let back in by MLS staff
 * with a link that works only with their password and only as far as setting a new one up.
 */
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createHmac, randomUUID } from "node:crypto";
import { Client } from "pg";
import { openAdmin } from "./admin-menu";

const run = Date.now();
const EMAIL = `two-step-${run}@osmls.example`;
const NAME = `Two Step${run}`;
const PASSWORD = "a password for two steps";
const mailpit = process.env.MAILPIT_URL ?? "http://localhost:8025";
let db: Client;

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
});
test.afterAll(() => db.end());

/** A six-digit code for a setup key, as an authenticator app works it out. */
function codeFor(key: string, at = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of key.replace(/=+$/, "")) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
const wrongCodeFor = (key: string) => String((Number(codeFor(key)) + 1) % 1_000_000).padStart(6, "0");

async function password(page: Page, email: string, pw: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(pw);
  await page.getByRole("button", { name: "Sign in" }).click();
}
async function signOut(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page).toHaveURL(/\/sign-in/);
}
/** On the set-up page: the member's password, then what is shown once, then a code to prove it. Returns the key and the recovery codes. */
async function setUp(page: Page) {
  const card = page.getByTestId("second-step-set-up");
  await expect(card.locator('input[name="username"]')).toHaveAttribute("autocomplete", "username");
  await card.getByLabel("Your password").fill(PASSWORD);
  await card.getByRole("button", { name: /^Set up/ }).click();
  const key = (await card.getByTestId("second-step-key").innerText()).trim();
  // What an iPhone asks when it scans the code is said here, in its own words.
  await expect(card).toContainText("Choose a password to add this verification code");
  // The code to scan is on the page, as a picture this page carries with it and nothing fetches.
  const qr = card.getByTestId("second-step-qr");
  await expect(qr).toBeVisible();
  expect(await qr.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  await expect.poll(() => qr.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  // Where this browser has the operating system's own reader of such codes, the picture is read with it: a
  // reader that shares nothing with what drew it. It must give the set-up address, with this very key in it.
  const read = await qr.evaluate(async (img: HTMLImageElement) => {
    const Detector = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(i: ImageBitmapSource): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!Detector) return null;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 660;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 660, 660);
      ctx.drawImage(img, 30, 30, 600, 600);
      return (await new Detector({ formats: ["qr_code"] }).detect(canvas))[0]?.rawValue ?? "nothing read";
    } catch {
      return null;
    }
  });
  if (read !== null) {
    expect(read).toMatch(/^otpauth:\/\/totp\//);
    expect(new URL(read).searchParams.get("secret")).toBe(key);
  }
  test.info().annotations.push({ type: "qr", description: read === null ? "no independent reader in this browser" : "read by the browser's own reader" });
  const codes = await card.getByTestId("recovery-codes").getByRole("listitem").allInnerTexts();
  expect(codes).toHaveLength(10);
  // A wrong code leaves what was shown on the page: it cannot be fetched again.
  await card.getByLabel("Code").fill(wrongCodeFor(key));
  await card.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  await expect(card.getByRole("alert")).toContainText("That code is not right.");
  await expect(card.getByTestId("second-step-key")).toHaveText(key);
  await card.getByLabel("Code").fill(codeFor(key));
  await card.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  await expect(page).toHaveURL(/\/account\?changed=second-step$/);
  await expect(page.getByTestId("second-step-done")).toContainText("Two-step sign-in is on.");
  await expect(page.getByTestId("second-step-state")).toHaveText("On");
  return { key, codes };
}

test("a member turns on two-step sign-in, signs in with it, loses it, and is let back in by staff", async ({ page, browser }) => {
  test.setTimeout(120_000);
  // MLS staff add a member, who is then given a password.
  await password(page, "morgan.ellis@osmls.example", process.env.DEMO_PASSWORD!);
  await expect(page).toHaveURL(/\/search/);
  await openAdmin(page, "Members");
  const add = page.getByTestId("add-member");
  await add.getByLabel("First name").fill("Two");
  await add.getByLabel("Last name").fill(`Step${run}`);
  await add.getByLabel("Email").fill(EMAIL);
  await add.getByLabel("Member ID").fill(`TS${run}`);
  await add.getByLabel("Office (agents and brokerage staff)").selectOption({ label: "Harborview Realty (Demo)" });
  await add.getByRole("button", { name: "Add member" }).click();
  await expect(add.getByRole("status")).toHaveText(`${NAME} was added.`);
  const { rows } = await db.query(`select id from "user" where email = $1`, [EMAIL]);
  await db.query(`delete from account where "userId" = $1`, [rows[0].id]);
  await db.query(`insert into account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") values ($1, $2, 'credential', $2, $3, now(), now())`, [randomUUID(), rows[0].id, await hashPassword(PASSWORD)]);

  // The member turns it on from their account page.
  const theirs = await (await browser.newContext()).newPage();
  await password(theirs, EMAIL, PASSWORD);
  await expect(theirs).toHaveURL(/\/search/);
  await theirs.goto("/account");
  await expect(theirs.getByTestId("second-step-state")).toHaveText("Off");
  await theirs.getByRole("link", { name: "Set up two-step sign-in" }).click();
  await expect(theirs).toHaveURL(/\/account\/second-step$/);
  const first = await setUp(theirs);
  // Still signed in, with everything open.
  await theirs.goto("/search");
  await expect(theirs).toHaveURL(/\/search/);

  // To replace a working authenticator they are asked for a current code besides their password.
  await theirs.goto("/account");
  await theirs.getByRole("link", { name: /Set up a new authenticator/ }).click();
  const replace = theirs.getByTestId("second-step-set-up");
  await replace.getByLabel("Your password").fill(PASSWORD);
  await replace.getByLabel("A current code from your authenticator, or one of your recovery codes").fill(wrongCodeFor(first.key));
  await replace.getByRole("button", { name: "Set up a new authenticator" }).click();
  await expect(replace.getByRole("alert")).toContainText("That code is not right.");
  await expect(replace.getByTestId("second-step-key")).toHaveCount(0);

  // Signing in now takes the password and then a code. After the password alone, nobody is signed in.
  await signOut(theirs);
  await password(theirs, EMAIL, PASSWORD);
  const second = theirs.getByTestId("second-step");
  await expect(second).toContainText("Your password is right. Now enter the six-digit code");
  const elsewhere = await theirs.context().newPage();
  await elsewhere.goto("/search");
  await expect(elsewhere).toHaveURL(/\/sign-in/);
  await elsewhere.close();
  await second.getByLabel("Code", { exact: true }).fill(wrongCodeFor(first.key));
  await second.getByRole("button", { name: "Finish signing in" }).click();
  await expect(second.getByRole("alert")).toContainText("That code is not right.");
  // This is their own computer: they tick "Trust this device".
  await second.getByLabel("Code", { exact: true }).fill(codeFor(first.key));
  await second.getByRole("checkbox", { name: /Trust this device for 30 days/ }).check();
  await second.getByRole("button", { name: "Finish signing in" }).click();
  await expect(theirs).toHaveURL(/\/search/);
  // So the next sign-in here takes the password alone. A wrong password is still refused.
  await signOut(theirs);
  await password(theirs, EMAIL, "not the password at all");
  await expect(theirs.getByText("That email and password do not match an account.")).toBeVisible();
  await password(theirs, EMAIL, PASSWORD);
  await expect(theirs).toHaveURL(/\/search/);
  // Another browser, which was never trusted, is asked for the code.
  const other = await (await browser.newContext()).newPage();
  await password(other, EMAIL, PASSWORD);
  await expect(other.getByTestId("second-step")).toBeVisible();
  await other.context().close();
  // They have every trusted device forgotten, and this one is asked for a code again.
  await theirs.goto("/account");
  const forgetting = theirs.getByTestId("forget-devices");
  await forgetting.getByRole("button", { name: "Forget every trusted device" }).click();
  await expect(forgetting.getByRole("status")).toContainText("Forgotten.");

  // With the phone lost, the password and a recovery code sign in. Each code works once.
  await signOut(theirs);
  await password(theirs, EMAIL, PASSWORD);
  await second.getByRole("button", { name: "I have lost my phone: use a recovery code" }).click();
  await second.getByLabel("Recovery code").fill(first.codes[0]!);
  await second.getByRole("button", { name: "Finish signing in" }).click();
  await expect(theirs).toHaveURL(/\/search/);
  await signOut(theirs);
  await password(theirs, EMAIL, PASSWORD);
  // A recovery code typed where the authenticator's code is asked for is still taken for what it is. This one is
  // used up, and the member is left on the recovery screen, told so in words that fit a recovery code.
  await second.getByLabel("Code", { exact: true }).fill(first.codes[0]!);
  await second.getByRole("button", { name: "Finish signing in" }).click();
  await expect(second.getByRole("alert")).toContainText("That recovery code is not right, or has been used already. Enter another one that you have not used.");
  await expect(second.getByRole("alert")).not.toContainText("Wait for the next one");
  await second.getByLabel("Recovery code").fill(first.codes[1]!);
  await second.getByRole("button", { name: "Finish signing in" }).click();
  await expect(theirs).toHaveURL(/\/search/);

  // The phone and the codes are lost. Staff see that the member has it on, and reset it.
  await page.goto(`/admin/members?q=${encodeURIComponent(EMAIL)}`);
  await expect(page.getByRole("row", { name: new RegExp(NAME) })).toContainText("On");
  await page.getByRole("main").getByRole("link", { name: NAME }).click();
  const theirSecondStep = page.getByTestId("member-second-step");
  await expect(theirSecondStep.getByTestId("member-second-step-state")).toHaveText("On");
  const reset = theirSecondStep.getByTestId("reset-second-step");
  await reset.getByLabel("Reason").fill("Lost their phone and their recovery codes");
  await reset.getByRole("checkbox").check();
  await reset.getByRole("button", { name: "Reset their second step" }).click();
  await expect(reset.getByRole("status")).toContainText(`a link to set up a new second step was emailed to ${EMAIL}`);
  await page.reload();
  await expect(theirSecondStep.getByTestId("member-second-step-state")).toHaveText("Reset, waiting to be set up again");
  await expect(page.getByTestId("member-account-events").locator("tbody tr").first()).toContainText("Second step reset by staff");
  await expect(page.getByTestId("member-history")).toContainText("Second Step Reset");

  // The member is signed out. Their password alone gets as far as being asked for a code that nothing can give.
  await theirs.goto("/search");
  await expect(theirs).toHaveURL(/\/sign-in/);
  await password(theirs, EMAIL, PASSWORD);
  await second.getByLabel("Code", { exact: true }).fill(codeFor(first.key));
  await second.getByRole("button", { name: "Finish signing in" }).click();
  await expect(second.getByRole("alert")).toContainText("That code is not right.");
  await theirs.goto("/search");
  await expect(theirs).toHaveURL(/\/sign-in/);

  // The link that was emailed, with the wrong password and then the right one.
  let text = "";
  await expect(async () => {
    const found = (await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${EMAIL}`)}`)).json()).messages as { ID: string; Subject: string }[];
    const message = found.find((m) => m.Subject === "Set up two-step sign-in for OSMLS again");
    expect(message).toBeTruthy();
    text = (await (await fetch(`${mailpit}/api/v1/message/${message!.ID}`)).json()).Text;
  }).toPass({ timeout: 10_000 });
  const link = /\/second-step\/set-up\/[\w-]{43}/.exec(text)![0];
  await theirs.goto(link);
  const opened = theirs.getByTestId("set-up-link");
  await opened.getByLabel("Your password").fill("a guess at the password");
  await opened.getByRole("button", { name: "Carry on" }).click();
  await expect(opened.getByRole("alert")).toContainText("This link and password do not open the account.");
  await opened.getByLabel("Your password").fill(PASSWORD);
  await opened.getByRole("button", { name: "Carry on" }).click();
  // In, as far as setting a new one up, and no further.
  await expect(theirs).toHaveURL(/\/account\/second-step$/);
  await expect(theirs.getByTestId("must-set-up-second-step")).toContainText("Set up two-step sign-in to carry on.");
  for (const anywhere of ["/search", "/account", "/saved-searches"]) {
    await theirs.goto(anywhere);
    await expect(theirs).toHaveURL(/\/account\/second-step$/);
  }
  const again = await setUp(theirs);
  expect(again.key).not.toBe(first.key);
  await theirs.goto("/search");
  await expect(theirs).toHaveURL(/\/search/);

  // The link works once. And from now on only the new authenticator signs in.
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(link);
  await stranger.getByTestId("set-up-link").getByLabel("Your password").fill(PASSWORD);
  await stranger.getByTestId("set-up-link").getByRole("button", { name: "Carry on" }).click();
  await expect(stranger.getByTestId("set-up-link").getByRole("alert")).toContainText("This link and password do not open the account.");
  await signOut(theirs);
  await password(theirs, EMAIL, PASSWORD);
  await second.getByRole("button", { name: "I have lost my phone: use a recovery code" }).click();
  await second.getByLabel("Recovery code").fill(first.codes[2]!);
  await second.getByRole("button", { name: "Finish signing in" }).click();
  await expect(second.getByRole("alert")).toContainText("That recovery code is not right, or has been used already.");
  await second.getByRole("button", { name: "Use a code from my authenticator app" }).click();
  await second.getByLabel("Code", { exact: true }).fill(codeFor(again.key));
  await second.getByRole("button", { name: "Finish signing in" }).click();
  await expect(theirs).toHaveURL(/\/search/);
});

test("whoever manages staff finds the MLS's rule about two-step sign-in, as installed", async ({ page }) => {
  await password(page, "morgan.ellis@osmls.example", process.env.DEMO_PASSWORD!);
  await expect(page).toHaveURL(/\/search/);
  await openAdmin(page, "Sign-in security");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign-in security");
  await expect(page.getByRole("radio", { name: /^Nobody/ })).toBeChecked();
  await expect(page.getByTestId("sign-in-rule-history")).toContainText("As installed");
});
