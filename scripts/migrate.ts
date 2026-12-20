import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "../src/db";
import { installEventLog } from "../src/lib/entity-events";

await migrate(db, { migrationsFolder: "./drizzle" });
// The triggers that write the feed's log of changes are made from the feeds as this version of the code defines them.
await installEventLog();
console.log("Migrations applied.");
await pool.end();
