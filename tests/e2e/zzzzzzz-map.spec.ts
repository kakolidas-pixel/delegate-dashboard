/** The maps in the production build. Needs the files from npm run geo:fetch and geo:build; runs after the crisis spec. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { devices, expect, test, type Page } from "@playwright/test";
import type { DemoCredentials } from "../../src/server/db/seed";

const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));
const BOARD = { origin: "http://127.0.0.1:3100" };
const SHOTS = "test-results/map";

test.skip(!existsSync("data/geo/manifest.json"), "Map files are not built.");

/** Fails the test on a page error, a blocked resource or a request to anywhere else. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("request", (r) => !/^(http:\/\/127\.0\.0\.1:31\d\d|ws:\/\/127\.0\.0\.1|blob:|data:)/.test(r.url()) && problems.push(`external: ${r.url()}`));
  return problems;
}
const ready = (page: Page) => expect(page.locator(".world")).toHaveAttribute("data-status", "ready", { timeout: 30_000 });
/** Gives tiles and labels time to be drawn before a picture is taken. */
const settle = (page: Page) => page.waitForTimeout(2500);

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Username").fill(demo().eb[0]!.username);
  await page.getByLabel("Password").fill(demo().eb[0]!.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/chamber$/);
}

test("the Board's map draws from local files, searches, inspects and remembers", async ({ page }) => {
  mkdirSync(SHOTS, { recursive: true });
  const problems = watch(page);
  await signIn(page);
  const started = Date.now();
  await page.goto("/crisis/world");
  await ready(page);
  console.log(`map ready in ${Date.now() - started} ms`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/board-political.png` });

  const search = page.getByLabel("Find a place");
  await search.fill("Geneva");
  await page.getByRole("button", { name: /^Geneva/ }).first().click();
  await expect(page.getByRole("complementary", { name: "Inspection" })).toContainText("46.");
  await settle(page);
  await page.locator(".world-stage").screenshot({ path: `${SHOTS}/board-search.png` });
  await page.getByRole("button", { name: "Close" }).click();

  // A click on the map itself names what is there.
  const canvas = page.locator(".world-canvas canvas");
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole("complementary", { name: "Inspection" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();

  for (const theme of ["administrative", "terrain", "maritime", "situation"]) {
    await page.getByLabel("Appearance").selectOption(theme);
    await settle(page);
    await page.locator(".world-stage").screenshot({ path: `${SHOTS}/board-${theme}.png` });
  }
  await page.getByLabel("Appearance").selectOption("terrain");
  await page.getByText("Layers and view").click();
  await page.getByLabel("Globe").check();
  await page.getByLabel("Names", { exact: true }).uncheck();
  await page.getByText("Layers and view").click();
  await page.getByRole("button", { name: "World view" }).click();
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/board-globe.png` });

  await page.reload();
  await ready(page);
  await expect(page.getByLabel("Appearance")).toHaveValue("terrain");
  await page.getByText("Layers and view").click();
  await expect(page.getByLabel("Globe")).toBeChecked();
  await expect(page.getByLabel("Names", { exact: true })).not.toBeChecked();
  expect(problems).toEqual([]);
});

test("areas, lines, stacked pins and partial disclosures are drawn", async ({ page }) => {
  execFileSync("npx", ["tsx", "tests/fixtures/map-shapes.ts"], { env: { ...process.env, DATABASE_PATH: "./test-results/e2e-data/secretariat.db" } });
  const problems = watch(page);
  await signIn(page);
  await page.goto("/crisis/world");
  await ready(page);
  await page.getByRole("button", { name: "Show scenario" }).click();
  await settle(page);
  await page.locator(".world-stage").screenshot({ path: `${SHOTS}/shapes.png` });
  await page.getByLabel("Find a place").fill("Test Point");
  await page.getByRole("button", { name: /^Test Point/ }).click();
  await settle(page);
  const box = (await page.locator(".world-canvas canvas").boundingBox())!;
  await page.getByRole("button", { name: "Close" }).click();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole("complementary", { name: "Inspection" })).toContainText("Also here");
  expect(problems).toEqual([]);
});

test("a delegate on a phone gets the released world only", async ({ page, browser }) => {
  await signIn(page);
  const view = async () => (await (await page.request.get("/api/eb/crisis")).json()).instance as { id: number; revision: number };
  const c = await view();
  const opened = await page.request.post("/api/eb/crisis", { headers: BOARD, data: { type: "channel.open", instanceId: c.id, expectedRevision: c.revision, channel: "delegate_access" } });
  expect(opened.ok()).toBe(true);
  const roster = (await (await page.request.get("/api/eb/state")).json()).delegations as { id: number }[];
  const codes = await (await page.request.post("/api/eb/portal", { headers: BOARD, data: { type: "issue", delegationId: roster[3]!.id } })).json();

  const context = await browser.newContext({ ...devices["Pixel 7"], baseURL: "http://127.0.0.1:3101" });
  const phone = await context.newPage();
  const problems = watch(phone);
  await phone.goto("/delegate");
  await phone.getByLabel("Access code").fill(codes.issued[0].accessCode);
  await phone.getByRole("button", { name: "Sign in" }).click();
  await phone.getByRole("link", { name: /National War Cabinet/ }).click();
  await phone.getByRole("button", { name: /^Map/ }).click();
  await ready(phone);
  await settle(phone);
  await phone.screenshot({ path: `${SHOTS}/phone.png`, fullPage: true });
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await phone.getByRole("button", { name: "Show scenario" }).click();
  await settle(phone);
  await phone.locator(".world").screenshot({ path: `${SHOTS}/phone-scenario.png` });
  // The unreleased report and another delegation's records are not in anything the phone holds.
  expect(await (await phone.request.get("/api/delegate/crisis")).text()).not.toContain("Synthetic");
  expect((await phone.request.get("/api/eb/crisis/world")).status()).toBe(404);
  expect(problems).toEqual([]);
  await context.close();
});

test("the Situation Room shows the public map", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const problems = watch(page);
  await signIn(page);
  await page.goto("/display/situation");
  await expect(page.locator(".sr-map[data-status=ready]")).toBeVisible();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/projector.png` });
  await expect(page.getByText("Synthetic briefing")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("without map files, or without WebGL, everything is still listed", async ({ page }) => {
  await signIn(page);
  await page.route("**/geo/manifest.json", (route) => route.fulfill({ status: 404, body: "Not found" }));
  await page.goto("/crisis/world");
  await expect(page.getByText("The map files are not installed")).toBeVisible();
  await expect(page.getByRole("region", { name: "Objects" }).getByText("Test bulletin")).toBeVisible();
  await page.unroute("**/geo/manifest.json");

  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind.startsWith("webgl") ? null : (original as (...a: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof original;
  });
  await page.reload();
  await expect(page.getByText("cannot draw the map")).toBeVisible();
  await expect(page.getByRole("region", { name: "Objects" }).getByText("Test bulletin")).toBeVisible();
});

test("a failing tile file leaves the page working", async ({ page }) => {
  await signIn(page);
  await page.route("**/geo/terrain.*", (route) => route.abort());
  await page.goto("/crisis/world");
  await ready(page);
  await page.getByLabel("Appearance").selectOption("terrain");
  await expect(page.getByText("Part of the map could not be loaded")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel("Find a place")).toBeEnabled();
});
