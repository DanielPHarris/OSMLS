/*
 * Face or fingerprint sign-in through the screens, with the browser's own stand-in for a device
 * that has a fingerprint reader: a member ticks the box as they sign in, and from then on signs in
 * with nothing typed; setting it up never stands in the way of a sign-in; the page asks a device
 * for nothing by itself; and staff can take it away.
 */
import { expect, test, type BrowserContext, type CDPSession, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createHmac, randomUUID } from "node:crypto";
import { Client } from "pg";
import { openAdmin } from "./admin-menu";

const run = Date.now();
const PASSWORD = "a password beside a passkey";
let db: Client;
let serial = 0;

test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
});
test.afterAll(() => db.end());

/** A six-digit code for a setup key, as an authenticator app works it out. */
function codeFor(key: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of key.replace(/=+$/, "")) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function password(page: Page, email: string, pw: string, tick = false) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(pw);
  if (tick) await page.getByTestId("faster-box").getByRole("checkbox").check();
  await page.getByRole("button", { name: "Sign in" }).click();
}
async function signOut(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page).toHaveURL(/\/sign-in/);
}
/** MLS staff add a member, who is then given a password. Returns their address and the staff page, on the member's own page. */
async function addMember(staffPage: Page) {
  const n = ++serial;
  const email = `passkey-${run}-${n}@osmls.example`;
  await password(staffPage, "morgan.ellis@osmls.example", process.env.DEMO_PASSWORD!);
  await expect(staffPage).toHaveURL(/\/search/);
  await openAdmin(staffPage, "Members");
  const add = staffPage.getByTestId("add-member");
  await add.getByLabel("First name").fill("Pass");
  await add.getByLabel("Last name").fill(`Key${run}${n}`);
  await add.getByLabel("Email").fill(email);
  await add.getByLabel("Member ID").fill(`PK${run}${n}`);
  await add.getByLabel("Office (agents and brokerage staff)").selectOption({ label: "Harborview Realty (Demo)" });
  await add.getByRole("button", { name: "Add member" }).click();
  await expect(add.getByRole("status")).toHaveText(`Pass Key${run}${n} was added.`);
  const { rows } = await db.query(`select id from "user" where email = $1`, [email]);
  await db.query(`delete from account where "userId" = $1`, [rows[0].id]);
  await db.query(`insert into account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") values ($1, $2, 'credential', $2, $3, now(), now())`, [randomUUID(), rows[0].id, await hashPassword(PASSWORD)]);
  return { email, userId: rows[0].id as string, name: `Pass Key${run}${n}` };
}
/** A browser on a device with a fingerprint reader. `answers` false: one that never answers. Counts what the page asks of it. */
async function device(context: BrowserContext, answers = true): Promise<{ page: Page; cdp: CDPSession; id: string }> {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const w = window as unknown as { asked: number };
    w.asked = 0;
    for (const what of ["get", "create"] as const) {
      const real = navigator.credentials[what].bind(navigator.credentials) as (o?: unknown) => Promise<unknown>;
      (navigator.credentials as unknown as Record<string, unknown>)[what] = (o?: unknown) => ((w.asked += 1), real(o));
    }
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: answers },
  });
  return { page, cdp, id: authenticatorId };
}
const saved = async (d: { cdp: CDPSession; id: string }) => (await d.cdp.send("WebAuthn.getCredentials", { authenticatorId: d.id })).credentials.length;
/** Which of the box's two wordings is to be seen. */
async function says(page: Page, which: "next time" | "set up") {
  const box = page.getByTestId("faster-box");
  await expect(box.locator(".faster-first")).toBeVisible({ visible: which === "next time" });
  await expect(box.locator(".faster-set")).toBeVisible({ visible: which === "set up" });
  await expect(box.locator(which === "next time" ? ".faster-first" : ".faster-set")).toHaveText(which === "next time" ? "Use my face or fingerprint to sign in next time" : "Use my face or fingerprint to sign in");
}
const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: number }).asked);

test("a member ticks the box as they sign in, and from then on signs in with nothing typed", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const member = await addMember(page);
  const theirs = await device(await browser.newContext());
  const p = theirs.page;

  // The first visit: one box, under the one button, not ticked, and nothing has been asked of the device.
  await p.goto("/sign-in");
  const box = p.getByTestId("faster-box");
  await expect(box).toBeVisible();
  await says(p, "next time");
  await expect(box.getByRole("checkbox")).not.toBeChecked();
  await p.waitForTimeout(1500);
  expect(await asked(p)).toBe(0);

  // Ticked: the device is asked from that press, and they arrive. Nothing in between.
  await password(p, member.email, PASSWORD, true);
  await expect(p).toHaveURL(/\/search/);
  expect(await saved(theirs)).toBe(1);

  // Afterwards the box is ticked and says so from the first moment, and the page still asks nothing by itself.
  await signOut(p);
  await expect(box.getByRole("checkbox")).toBeChecked();
  await says(p, "set up");
  await p.reload();
  await expect(box.getByRole("checkbox")).toBeChecked();
  await says(p, "set up");
  await p.waitForTimeout(1500);
  expect(await asked(p)).toBe(0);
  // Nothing typed, on a page just loaded: the boxes do not insist on being filled in.
  await p.getByRole("button", { name: "Sign in" }).click();
  await expect(p).toHaveURL(/\/search/);

  // Their account page says so, and their record says how they came in.
  await p.goto("/account");
  await expect(p.getByTestId("passkey-state")).toHaveText("On");
  await expect(p.getByTestId("passkey-list").getByRole("listitem")).toHaveCount(1);
  await expect(p.getByTestId("own-sign-ins")).toContainText("Signed in with face or fingerprint");
  // The face or fingerprint card comes first, and the authenticator is among the other ways.
  await expect(p.locator("section").first()).toHaveAttribute("data-testid", "own-passkeys");
  await expect(p.getByTestId("own-second-step")).toContainText("Other ways to protect your account");

  // The password still works on this device, with the box left as it is.
  await signOut(p);
  await p.getByLabel("Email").fill(member.email);
  await p.getByLabel("Password").fill(PASSWORD);
  await p.getByRole("button", { name: "Sign in" }).click();
  await expect(p).toHaveURL(/\/search/);
  expect(await saved(theirs)).toBe(1);

  // Removing it, once the moment after signing in has passed, asks for their password.
  await db.query(`update session set "createdAt" = now() - interval '10 minutes' where "userId" = $1`, [member.userId]);
  await p.goto("/account");
  await p.getByTestId("passkey-list").getByRole("button", { name: "Remove" }).click();
  const proof = p.getByTestId("passkey-proof");
  await expect(proof).toContainText("To remove it, confirm it is you.");
  await proof.getByLabel("Your password").fill("not my password at all");
  await proof.getByRole("button", { name: "Remove" }).click();
  await expect(p.getByTestId("passkey-problem")).toContainText("That is not your password.");
  await expect(p.getByTestId("passkey-state")).toHaveText("On");
  await proof.getByLabel("Your password").fill(PASSWORD);
  await proof.getByRole("button", { name: "Remove" }).click();
  await expect(p.getByTestId("passkey-state")).toHaveText("Off");

  // And the sign-in page is back to offering it.
  await signOut(p);
  await expect(box.getByRole("checkbox")).not.toBeChecked();
  await says(p, "next time");
});

test("a device that never answers does not stand in the way of signing in", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const member = await addMember(page);
  const context = await browser.newContext();
  const silent = await device(context, false);
  const p = silent.page;
  // The limit is 30 seconds; three here.
  await p.addInitScript(() => void ((window as unknown as { osmlsDeviceLimit: number }).osmlsDeviceLimit = 3000));
  await password(p, member.email, PASSWORD, true);
  // Signed in at once, though the page waits for the device before moving on.
  await expect.poll(async () => (await db.query(`select count(*)::int as n from session where "userId" = $1`, [member.userId])).rows[0].n).toBe(1);
  await expect(p).toHaveURL(/\/search/, { timeout: 20_000 });
  expect(await saved(silent)).toBe(0);
  // Nothing was set up, so nothing says it was.
  await signOut(p);
  await expect(p.getByTestId("faster-box").getByRole("checkbox")).not.toBeChecked();
  await p.goto("/sign-in");
  await p.getByLabel("Email").fill(member.email);
  await p.getByLabel("Password").fill(PASSWORD);
  await p.getByRole("button", { name: "Sign in" }).click();
  await expect(p).toHaveURL(/\/search/);
  await p.goto("/account");
  await expect(p.getByTestId("passkey-state")).toHaveText("Off");
});

test("a phone or computer that cannot do it is not offered it, and the card keeps its height", async ({ page }) => {
  await page.goto("/sign-in");
  const box = page.getByTestId("faster-box");
  // In place, and not to be seen or reached.
  await expect(box).toHaveClass(/invisible/);
  await expect(box.getByRole("checkbox", { includeHidden: true })).toBeDisabled();
  expect((await box.boundingBox())!.height).toBeGreaterThan(0);
});

test("staff take a member's face or fingerprint sign-in away, with a reason", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const member = await addMember(page);
  const theirs = await device(await browser.newContext());
  const p = theirs.page;
  await password(p, member.email, PASSWORD, true);
  await expect(p).toHaveURL(/\/search/);
  await signOut(p);

  await page.getByRole("link", { name: member.name }).click();
  const section = page.getByTestId("member-passkeys");
  await expect(page.getByTestId("member-passkey-state")).toHaveText("On, set up once");
  await section.getByLabel("Reason").fill("Their phone was sold.");
  await section.getByRole("button", { name: "Remove their face or fingerprint sign-in" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Removed." })).toBeVisible();
  await expect(page.getByTestId("member-passkey-state")).toHaveText("Off");
  await expect(page.getByTestId("member-account-events")).toContainText("Face or fingerprint sign-in removed by staff");
  await expect(page.getByTestId("member-history")).toContainText("Face Or Fingerprint Sign-In Removed");

  // Their device still holds it, and it now opens nothing: they are told, and the box is back for their password.
  await p.goto("/sign-in");
  await p.getByRole("button", { name: "Sign in" }).click();
  await expect(p.getByTestId("face-problem")).toContainText("That did not sign you in. Sign in with your password.");
  await expect(p.getByTestId("faster-box").getByRole("checkbox")).not.toBeChecked();
  await p.getByLabel("Email").fill(member.email);
  await p.getByLabel("Password").fill(PASSWORD);
  await p.getByRole("button", { name: "Sign in" }).click();
  await expect(p).toHaveURL(/\/search/);
});

test("a member who signs in with a code ticks the box, and it is set up once the code is given", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const member = await addMember(page);
  const theirs = await device(await browser.newContext());
  const p = theirs.page;
  // They turn on an authenticator app first, the long way.
  await password(p, member.email, PASSWORD);
  await expect(p).toHaveURL(/\/search/);
  await p.goto("/account/second-step");
  const card = p.getByTestId("second-step-set-up");
  await card.getByLabel("Your password").fill(PASSWORD);
  await card.getByRole("button", { name: /^Set up/ }).click();
  const key = (await card.getByTestId("second-step-key").innerText()).trim();
  await card.getByLabel("Code").fill(codeFor(key));
  await card.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  await expect(p.getByTestId("second-step-state")).toHaveText("On");
  await signOut(p);

  // Ticked at the password: nothing is asked of the device until the code is right, and then it is, from that press.
  await password(p, member.email, PASSWORD, true);
  const second = p.getByTestId("second-step");
  await expect(second).toBeVisible();
  expect(await saved(theirs)).toBe(0);
  await second.getByLabel("Code", { exact: true }).fill(codeFor(key));
  await second.getByRole("button", { name: "Finish signing in" }).click();
  await expect(p).toHaveURL(/\/search/);
  expect(await saved(theirs)).toBe(1);

  // From then on: nothing typed, and no code asked.
  await signOut(p);
  await says(p, "set up");
  await p.getByRole("button", { name: "Sign in" }).click();
  await expect(p).toHaveURL(/\/search/);
});
