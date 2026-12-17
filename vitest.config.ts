import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The same "@/" the application uses, so a test can load a server action.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    // Most of these wait on a database, and on its disk, which other work can hold up for seconds.
    // Nothing here measures speed, so the limit is there to catch what never finishes.
    testTimeout: 20_000,
    // Integration tests share one database.
    fileParallelism: false,
  },
});
