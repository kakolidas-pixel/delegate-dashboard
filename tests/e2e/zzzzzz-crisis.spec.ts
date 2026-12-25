/** The crisis foundation in the production build. Runs after the parliamentary specs. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { DemoCredentials } from "../../src/server/db/seed";

const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));
const PUBLIC = "http://127.0.0.1:3101";

test("the Board activates a crisis and only released matter leaves it", async ({ page, browser }) => {
  execFileSync("npx", ["tsx", "scripts/seed-crisis.ts"], { env: { ...process.env, DATABASE_PATH: "./test-results/e2e-data/secretariat.db", NODE_ENV: "development" } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/crisis/administration");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Username").fill(demo().eb[0]!.username);
  await page.getByLabel("Password").fill(demo().eb[0]!.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/chamber$/);

  // No Situation Room before the switch: the screen goes back to the Chamber Display.
  await page.goto("/display/situation");
  await expect(page).toHaveURL(/\/display$/);

  await page.goto("/crisis/administration");
  await page.getByRole("button", { name: "Activate", exact: true }).click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: /^Press again/ }).click();
  await expect(page.getByRole("heading", { name: /: Active/ })).toBeVisible();
  await page.getByRole("region", { name: "Channels" }).getByRole("listitem").filter({ hasText: "Delegate crisis access" }).getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("region", { name: "Channels" }).getByText("Delegate crisis access: open")).toBeVisible();

  // Deliberately leaves the portal switch as it finds it, closed here: crisis access is separate.
  const BOARD = { origin: "http://127.0.0.1:3100" };
  const { controls } = await (await page.request.get("/api/eb/portal")).json();
  await page.request.post("/api/eb/portal", { headers: BOARD, data: { type: "control", control: "portal", open: false, expectedRevision: controls.revision } });
  const codes = await (await page.request.post("/api/eb/portal", { headers: { origin: "http://127.0.0.1:3100" }, data: { type: "issue", delegationId: (await (await page.request.get("/api/eb/state")).json()).delegations[2].id } })).json();

  const delegate = await browser.newPage({ baseURL: PUBLIC });
  await delegate.goto("/delegate");
  await delegate.getByLabel("Access code").fill(codes.issued[0].accessCode);
  await delegate.getByRole("button", { name: "Sign in" }).click();
  await delegate.getByRole("link", { name: /National War Cabinet/ }).click();
  await expect(delegate.getByRole("heading", { name: "National War Cabinet" })).toBeVisible();
  await delegate.getByRole("button", { name: /^Home/ }).click();
  await expect(delegate.getByRole("region", { name: "Briefing", exact: true }).getByText("Test bulletin")).toBeVisible();
  const payload = await (await delegate.request.get("/api/delegate/crisis")).text();
  expect(payload).not.toContain("Synthetic");
  for (const path of ["/crisis", "/api/eb/crisis", "/api/display/crisis", "/display/situation"]) expect((await delegate.request.get(path)).status(), path).toBe(404);

  await page.goto("/display/situation");
  await expect(page.locator(".sr-stage")).toBeVisible();
  const wall = await (await page.request.get("/api/display/crisis")).text();
  expect(wall).toContain("Test bulletin");
  expect(wall).not.toContain("Synthetic briefing");
  await expect(page.getByText("Synthetic briefing")).toHaveCount(0);
  await page.goto("/crisis/adjudication");
  await expect(page.getByRole("heading", { name: "Collation and Adjudication" })).toBeVisible();
  expect(errors).toEqual([]);
  // Switched off: the open screen leaves, and the address no longer opens it.
  await delegate.goto("/delegate/crisis");
  await page.goto("/crisis/administration");
  await page.getByRole("region", { name: "Channels" }).getByRole("listitem").filter({ hasText: "Delegate crisis access" }).getByRole("button", { name: "Close" }).click();
  await expect(delegate).toHaveURL(/\/delegate$/, { timeout: 15_000 });
  await delegate.goto("/delegate/crisis");
  await expect(delegate).toHaveURL(/\/delegate$/);
  await delegate.close();
});
