import { loadEnvFile } from "node:process";
import { getDb, migrateDatabase } from "../src/server/db/client";

try {
  loadEnvFile(".env");
} catch {}

migrateDatabase(getDb());
console.log("Migrations applied.");
