import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

if (existsSync(".env")) process.loadEnvFile(".env");
if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set. Copy it from .env.example into .env.");

// A dedicated port, so the test never attaches to some other app on 3000.
const port = process.env.E2E_PORT ?? "3210";
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  // Longer than the default five seconds, so a slow machine does not fail a
  // test whose page was only late. An assertion still passes the moment it holds.
  expect: { timeout: 15_000 },
  use: { baseURL, trace: "retain-on-failure" },
  // The permissions test changes the market-time settings that the figures in
  // every other test depend on, and the compliance test changes one of those
  // figures, so each runs alone, after the rest have finished.
  projects: [
    { name: "main", testIgnore: /(listing-fields|permissions|passkey-rule|compliance|long-form|fair-housing-ai|operations|full-export)\.spec\.ts/ },
    // Describing or renaming a field changes every form, and every review of a draft that is open.
    { name: "fields", testMatch: /listing-fields\.spec\.ts/, dependencies: ["main"] },
    { name: "settings", testMatch: /permissions\.spec\.ts/, dependencies: ["fields"] },
    // The passkey-rule test makes the MLS ask a second step of everyone, which would send every other test's
    // members to set one up, so it runs by itself, and puts the rule back.
    { name: "sign-in rule", testMatch: /passkey-rule\.spec\.ts/, dependencies: ["settings"] },
    { name: "compliance", testMatch: /compliance\.spec\.ts/, dependencies: ["sign-in rule"] },
    // The long-form test describes over a hundred fields, which every form then asks, and takes them away again.
    { name: "long form", testMatch: /long-form\.spec\.ts/, dependencies: ["compliance"] },
    // The AI-reading test counts the month's checks against a small limit, which any other test writing
    // remarks at the same moment would use up, so it runs by itself, and puts the setting back.
    { name: "ai reading", testMatch: /fair-housing-ai\.spec\.ts/, dependencies: ["long form"] },
    // The operations test runs the whole scheduled command, which would send the
    // alerts other tests are in the middle of setting up, so it runs last.
    { name: "operations", testMatch: /operations\.spec\.ts/, dependencies: ["ai reading"] },
    // The full export is tried on everything the other tests have left behind, so it runs after all of them.
    { name: "full export", testMatch: /full-export\.spec\.ts/, dependencies: ["operations"] },
  ],
  webServer: {
    // The production build, not the development server: the development server
    // closes a connection after five idle seconds and cannot be told otherwise,
    // and a request that reuses a connection at that moment is reset or left
    // unanswered. That is the likely cause of these tests failing at random,
    // here and on GitHub: against this server the failures stopped.
    command: `pnpm build && pnpm start --port ${port} --keepAliveTimeout 70000`,
    url: `${baseURL}/sign-in`,
    // The test always starts its own server on the test database and a separate
    // photo folder, so it cannot write to development or demo data.
    env: {
      BETTER_AUTH_URL: baseURL,
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      MEDIA_DIR: "./data/test-media",
      OSMLS_DEMONSTRATION: "yes",
      // Where the tests that place a pin expect the map to open.
      MAP_DEFAULT_VIEW: "47.31,-122.26,10",
      // A blank local map style, so the tests do not depend on an outside map service.
      MAP_STYLE_URL: `${baseURL}/blank-map-style.json`,
      // The stand-in AI provider, which calls nobody. Nothing uses it until a test chooses AI reading.
      AI_PROVIDER: "stand-in",
    },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
