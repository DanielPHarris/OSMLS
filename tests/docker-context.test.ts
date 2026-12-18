/*
 * An image is built from this folder, and whoever has the image can read it. So
 * whatever Git is told to leave out, Docker is told to leave out as well.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lines = (file: string) =>
  readFileSync(file, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

/** A pattern as a test of a path from the top of the repository, for the few forms these files use. */
const matcher = (pattern: string) => {
  const anywhere = pattern.startsWith("**/");
  const body = pattern.replace(/^\*\*\//, "").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
  return new RegExp(`^${anywhere ? "(.*/)?" : ""}${body}(/.*)?$`);
};
const leftOut = lines(".dockerignore").map(matcher);
const isLeftOut = (path: string) => leftOut.some((m) => m.test(path));

describe("what goes into an image", () => {
  it("is never private notes, settings or data, wherever they are kept", () => {
    for (const path of ["OWNER.local.md", "docs/anything.local.md", ".env", ".env.production", "installation/.env", "data/backups/x/database.dump", "data/media/a.jpg", "certs/key.pem", ".git/config"]) expect([path, isLeftOut(path)]).toEqual([path, true]);
  });
  it("is never what Git is told to ignore", () => {
    for (const pattern of lines(".gitignore").filter((l) => !l.startsWith("!"))) {
      const example = pattern.replace(/^\//, "").replace(/\/$/, "").replace(/\*/g, "x");
      expect([pattern, isLeftOut(example)]).toEqual([pattern, true]);
    }
  });
  it("is everything the application is built and run from", () => {
    for (const path of ["package.json", "pnpm-lock.yaml", "src/app/layout.tsx", "src/lib/installation.ts", "scripts/create-administrator.ts", "scripts/check-start.ts", "drizzle/meta/_journal.json", "public/blank-map-style.json", "fields/private-pool.json", "next.config.ts"]) expect([path, isLeftOut(path)]).toEqual([path, false]);
  });
});

describe("the installation guide", () => {
  it("names the volumes this installation has, since it says which to delete before restoring", () => {
    const compose = readFileSync("docker-compose.yml", "utf8");
    const guide = readFileSync("docs/installation.md", "utf8");
    const name = /^name: (\S+)$/m.exec(compose)![1];
    const volumes = [...compose.slice(compose.lastIndexOf("\nvolumes:")).matchAll(/^ {2}(\w+):$/gm)].map((m) => `${name}_${m[1]}`);
    expect(volumes).toEqual([`${name}_database`, `${name}_files`, `${name}_backups`]);
    // Never the backups.
    expect(/^docker volume rm (.+)$/m.exec(guide)![1].split(" ")).toEqual(volumes.slice(0, 2));
  });
});
