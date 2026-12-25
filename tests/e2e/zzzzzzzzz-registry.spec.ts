/** The National Registry in the production build. */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { DemoCredentials } from "../../src/server/db/seed";

const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));
const BOARD = { origin: "http://127.0.0.1:3100" };
const SHOTS = "test-results/registry";

async function gavel(page: Page, label: string) {
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.waitForTimeout(450);
  await page.getByRole("button", { name: `Press again to ${label.toLowerCase()}` }).click();
}

test("the Board builds a national record and only its delegation reads it", async ({ page, browser }) => {
  mkdirSync(SHOTS, { recursive: true });
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.getByLabel("Username").fill(demo().eb[0]!.username);
  await page.getByLabel("Password").fill(demo().eb[0]!.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/chamber$/);

  // Stands on its own, or after the crisis specs have left one running.
  const crisis = async () => (await page.request.get("/api/eb/crisis")).json();
  const send = (data: object) => page.request.post("/api/eb/crisis", { headers: BOARD, data });
  if ((await crisis()).instance?.status !== "active") {
    if (!(await crisis()).scenarios.length) execFileSync("npx", ["tsx", "scripts/seed-crisis.ts"], { env: { ...process.env, DATABASE_PATH: "./test-results/e2e-data/secretariat.db", NODE_ENV: "development" } });
    expect((await send({ type: "activate", scenarioId: (await crisis()).scenarios[0].id, mode: "live", simulationStart: 0 })).ok()).toBe(true);
  }
  const { instance } = await crisis();
  if (!instance.channels.find((c: { channel: string }) => c.channel === "delegate_access").open)
    expect((await send({ type: "channel.open", instanceId: instance.id, expectedRevision: instance.revision, channel: "delegate_access" })).ok()).toBe(true);

  const roster = (await (await page.request.get("/api/eb/state")).json()).delegations as { id: number }[];
  const country = roster[6]!.id;

  await page.goto("/crisis/nations");
  await page.getByLabel("Country", { exact: true }).selectOption(String(country));
  await page.getByLabel("New draft title").fill("Registry test");
  await page.getByRole("button", { name: "Start draft" }).click();

  await page.getByLabel("National package file (JSON)").setInputFiles("docs/examples/synthetic-continental.json");
  await expect(page.getByLabel("Package", { exact: true })).not.toHaveValue("");
  await page.getByRole("button", { name: "Import into draft" }).click();
  const formations = page.getByRole("region", { name: "Formations" });
  await expect(formations.getByText("1st Test", { exact: true })).toBeVisible();

  // A brigade beneath a battalion is refused and nothing is kept.
  const record = page.getByRole("form", { name: "Record" });
  await formations.getByRole("button", { name: "Edit 1st Test" }).click();
  await record.getByLabel("Sits under").selectOption({ label: "– – – 1st" });
  await record.getByRole("button", { name: "Save to draft" }).click();
  await expect(page.getByText(/cannot sit beneath itself/)).toBeVisible();
  await record.getByRole("button", { name: "Cancel" }).click();

  // Manual balancing: an added asset, assigned in part.
  await page.getByRole("button", { name: "Add equipment" }).click();
  await record.getByLabel("Name", { exact: true }).fill("Added test radar");
  await record.getByLabel("Category").fill("Sensor");
  await record.getByLabel("Quantity held").fill("3");
  await record.getByRole("button", { name: "Assign to a formation" }).click();
  await record.getByLabel("Formation", { exact: true }).selectOption({ label: "Northern" });
  await record.getByLabel("Number").fill("5");
  await record.getByRole("button", { name: "Save to draft" }).click();
  await expect(page.getByText(/More is allocated than is held/)).toBeVisible();
  await record.getByLabel("Number").fill("2");
  await record.getByRole("button", { name: "Save to draft" }).click();
  await expect(record).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Equipment" }).getByText("Added test radar", { exact: true })).toBeVisible();
  await formations.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/board-forces.png` });
  await formations.getByRole("button", { name: "Edit 1st Test" }).click();
  await record.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/board-form.png` });
  await record.getByRole("button", { name: "Cancel" }).click();

  await gavel(page, "Publish draft");
  await expect(page.getByLabel("New draft title")).toBeVisible();
  await expect(formations.getByText("1st Test", { exact: true })).toBeVisible();
  const map = page.getByRole("region", { name: "Central map" });
  await expect(map.locator(".world")).toHaveAttribute("data-status", "ready", { timeout: 30_000 });
  await map.getByRole("button", { name: "Show scenario" }).click();
  await page.waitForTimeout(2000);
  await map.locator(".world-stage").screenshot({ path: `${SHOTS}/board-map.png` });

  const codes = await (await page.request.post("/api/eb/portal", { headers: BOARD, data: { type: "issue", delegationId: country } })).json();
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3101", viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  phone.on("pageerror", (e) => problems.push(e.message));
  await phone.goto("/delegate");
  await phone.getByLabel("Access code").fill(codes.issued[0].accessCode);
  await phone.getByRole("button", { name: "Sign in" }).click();
  await phone.getByRole("link", { name: /National War Cabinet/ }).click();
  await phone.getByRole("button", { name: /^Nation/ }).click();
  const register = phone.getByRole("region", { name: "National Register" });
  await expect(register.getByText("Synthetic Continental Republic")).toBeVisible();
  await expect(register.getByText("Added test radar", { exact: true })).toBeVisible();
  await expect(register.getByText(/FMN-[0-9A-F]{8}/).first()).toBeVisible();
  await expect(register.getByRole("button")).toHaveCount(0);
  expect((await phone.request.post("/api/eb/crisis/registry", { data: {} })).status()).toBe(404);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await phone.screenshot({ path: `${SHOTS}/delegate-register.png`, fullPage: true });
  await context.close();
  expect(problems).toEqual([]);
});
