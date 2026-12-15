## Before designing or building something

Read [docs/proposals](docs/proposals/README.md) and the charter's philosophy and roadmap (`CHARTER.md`, sections 2.1 and 10). Ask:

1. Has a better answer to this problem already been worked out?
2. Does anything there depend on this work or overlap with it?
3. Would this have to be torn out to get there later?

If it would, say so and settle it before writing code. Choose the simplest version that leaves the way open. Do not build the future feature early. A few minutes is enough.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
