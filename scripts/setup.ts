/** Creates the real committee. Run once, on the server. */
import { createInterface } from "node:readline";
import { loadEnvFile } from "node:process";
import { getDb, migrateDatabase } from "../src/server/db/client";
import { committee } from "../src/server/db/schema";
import { setupCommittee, type Chair } from "../src/server/db/setup";

try {
  loadEnvFile(".env");
} catch {}

const db = getDb();
migrateDatabase(db);
if (db.select().from(committee).get()) {
  console.error("This database already holds a committee. Nothing was changed.");
  process.exit(1);
}

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
async function ask(question: string) {
  process.stdout.write(question);
  return ((await lines.next()).value ?? "").trim();
}

const chairs: Chair[] = [];
console.log("Add the Executive Board. Leave the username empty when done.");
for (;;) {
  const username = await ask("\nUsername (for example chair.one): ");
  if (!username) break;
  chairs.push({ username, displayName: await ask("Name shown on the record: ") });
}

try {
  const made = setupCommittee(db, chairs);
  console.log("\nCommittee created. Write these down now; they are not shown again.\n");
  for (const c of made.chairs) console.log(`  ${c.displayName}   username ${c.username}   password ${c.password}`);
  console.log(`  Display key   ${made.display.key}\n`);
  db.$client.close();
  process.exit(0);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
