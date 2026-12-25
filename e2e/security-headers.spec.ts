/*
 * What every answer from the site carries to tell a browser how to treat it, and the
 * stricter rules on the pages whose address or contents are themselves a secret.
 */
import { expect, test } from "@playwright/test";

const everywhere = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), payment=(), usb=()",
};

test("every page and file is sent with the browser's instructions", async ({ request }) => {
  for (const address of ["/sign-in", "/forgot-password", "/search", "/api/health/live", "/no-such-page"]) {
    const headers = (await request.get(address, { maxRedirects: 0 })).headers();
    for (const [name, value] of Object.entries(everywhere)) expect([address, name, headers[name]]).toEqual([address, name, value]);
    expect([address, headers["referrer-policy"]]).toEqual([address, "strict-origin-when-cross-origin"]);
  }
  // The test site is plain HTTP, and says nothing about keeping to HTTPS: that is for an installation whose address is HTTPS.
  expect((await request.get("/sign-in")).headers()["strict-transport-security"]).toBeUndefined();
});

test("a page whose address or contents are a secret is never stored, indexed or passed on", async ({ request }) => {
  for (const address of [`/set-password/${"x".repeat(43)}`, `/second-step/set-up/${"x".repeat(43)}`, "/account/second-step"]) {
    const headers = (await request.get(address, { maxRedirects: 0 })).headers();
    expect([address, headers["cache-control"], headers["referrer-policy"], headers["x-robots-tag"]]).toEqual([address, "no-store", "no-referrer", "noindex, nofollow"]);
    // And the instructions sent everywhere are still there.
    expect([address, headers["x-frame-options"], headers["x-content-type-options"]]).toEqual([address, "DENY", "nosniff"]);
  }
});

test("another site cannot put a page of this one in a frame", async ({ page }) => {
  await page.setContent(`<iframe id="inner" src="${new URL("/sign-in", test.info().project.use.baseURL!).toString()}" width="600" height="400"></iframe>`);
  const frame = page.frameLocator("#inner");
  await page.waitForTimeout(1500);
  await expect(frame.getByRole("heading", { name: "Sign in" })).toHaveCount(0);
});
