/*
 * The instruction to keep to HTTPS is decided when a request is answered, from the address
 * the installation was started with, not the one it was built with.
 */
import { afterEach, describe, expect, it } from "vitest";
import { proxy } from "../src/proxy";

const started = process.env.BETTER_AUTH_URL;
afterEach(() => void (process.env.BETTER_AUTH_URL = started));

describe("keeping to HTTPS", () => {
  it("is asked of browsers where the installation's address is HTTPS, whatever it was when this was loaded", () => {
    process.env.BETTER_AUTH_URL = "http://localhost:3000";
    expect(proxy().headers.get("strict-transport-security")).toBeNull();
    process.env.BETTER_AUTH_URL = "https://mls.example.org";
    expect(proxy().headers.get("strict-transport-security")).toBe("max-age=31536000");
    delete process.env.BETTER_AUTH_URL;
    expect(proxy().headers.get("strict-transport-security")).toBeNull();
  });
});
