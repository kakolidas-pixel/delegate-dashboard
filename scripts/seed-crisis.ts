import { loadEnvFile } from "node:process";
import { createDevScenario } from "../src/server/crisis/dev-scenario";
import { getDb, migrateDatabase } from "../src/server/db/client";

try {
  loadEnvFile(".env");
} catch {}

if (process.env.NODE_ENV === "production") {
  console.error("Development scenarios are never added in production.");
  process.exit(1);
}

const db = getDb();
migrateDatabase(db);
createDevScenario(db);
console.log("Synthetic development scenario added. Activate it from /crisis/administration.");
