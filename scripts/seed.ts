import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { loadEnvFile } from "node:process";
import { getDb, migrateDatabase } from "../src/server/db/client";
import { seedDemo } from "../src/server/db/seed";

try {
  loadEnvFile(".env");
} catch {}

if (process.env.NODE_ENV === "production") {
  console.error("Demonstration data is never seeded in production.");
  process.exit(1);
}

const db = getDb();
migrateDatabase(db);
const out = process.env.SEED_CREDENTIALS_PATH ?? "./.secrets/demo-credentials.json";
const credentials = seedDemo(db);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(credentials, null, 2), { mode: 0o600 });
console.log(`Demonstration data seeded. Credentials written to ${out}`);
