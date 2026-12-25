import { defineConfig, devices } from "@playwright/test";

const env = {
  DATABASE_PATH: "./test-results/e2e-data/secretariat.db",
  DOCUMENTS_PATH: "./test-results/e2e-data/documents",
  SEED_CREDENTIALS_PATH: "./test-results/e2e-data/credentials.json",
  PRIVATE_PORT: "3100",
  PUBLIC_PORT: "3101",
  PUBLIC_COOKIE_SECURE: "false",
  DELEGATE_PORTAL_URL: "http://127.0.0.1:3101/delegate",
};

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results/artifacts",
  workers: 1,
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:3100" },
  webServer: {
    // A fresh database each run, seeded before the server starts, against the production build.
    command: "rm -rf test-results/e2e-data && npx tsx scripts/seed.ts && npm run build && npm run start",
    url: "http://127.0.0.1:3100/login",
    env,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
