/** The World Editor in the production build. Needs the map files; runs after the map spec. */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { devices, expect, test, type Page } from "@playwright/test";
import type { DemoCredentials } from "../../src/server/db/seed";

const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));
const BOARD = { origin: "http://127.0.0.1:3100" };
const SHOTS = "test-results/editor";

test.skip(!existsSync("data/geo/manifest.json"), "Map files are not built.");

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Username").fill(demo().eb[0]!.username);
  await page.getByLabel("Password").fill(demo().eb[0]!.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/chamber$/);
}
const ready = (page: Page) => expect(page.locator(".world")).toHaveAttribute("data-status", "ready", { timeout: 30_000 });
const settle = (page: Page) => page.waitForTimeout(2000);
/** Two knocks, far enough apart not to count as a double click. */
async function gavel(page: Page, label: string) {
  await page.getByRole("button", { name: label }).click();
  await page.waitForTimeout(450);
  await page.getByRole("button", { name: `Press again to ${label.toLowerCase()}` }).click();
}
const object = (page: Page) => page.getByRole("region", { name: "Object" });
const add = (page: Page, tool: string) => page.getByLabel("Add to the draft").selectOption({ label: tool });
const positions = async (page: Page, text: string) => {
  const box = page.getByLabel(/^Positions/);
  await box.fill(text);
  await box.blur();
};
const publicRule = (page: Page) => page.getByRole("button", { name: "Add a rule" }).click();
const save = async (page: Page) => {
  await page.getByRole("button", { name: "Save to draft" }).click();
  await expect(object(page)).toHaveCount(0);
};

test("the Board draws, previews, undoes and publishes; others receive only what was released", async ({ page, browser }) => {
  mkdirSync(SHOTS, { recursive: true });
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);

  // A projector watching throughout, with everything its socket is told.
  const projector = await page.context().newPage();
  const frames: string[] = [];
  projector.on("websocket", (ws) => ws.on("framereceived", (f) => frames.push(String(f.payload))));
  projector.on("pageerror", (e) => problems.push(e.message));
  await projector.setViewportSize({ width: 1920, height: 1080 });
  await projector.goto("/display/situation");
  await expect(projector.locator(".sr-map[data-status=ready]")).toBeVisible();

  await page.goto("/crisis/world");
  await ready(page);
  await page.getByLabel("Draft title").fill("Editor test");
  await page.getByRole("button", { name: "Start draft" }).click();

  // Drawn by clicking the map, with no rule: the Board only.
  await add(page, "Fictional installation");
  await object(page).getByLabel("Name", { exact: true }).fill("HiddenDepot");
  const canvas = (await page.locator(".world-canvas canvas.maplibregl-canvas").boundingBox())!;
  await page.mouse.click(canvas.x + canvas.width * 0.6, canvas.y + canvas.height * 0.5);
  await expect(page.locator(".world-vertex")).toHaveCount(1);
  await save(page);

  await add(page, "Custom region");
  await object(page).getByLabel("Name", { exact: true }).fill("CrossedRegion");
  await positions(page, "0, -40\n8, -32\n0, -32\n8, -40");
  await page.getByRole("button", { name: "Save to draft" }).click();
  await expect(page.getByText(/crosses or touches itself/)).toBeVisible();
  await positions(page, "0, -40\n0, -32\n8, -32\n8, -40");
  await object(page).getByLabel("Name", { exact: true }).fill("Editor Region");
  await publicRule(page);
  await save(page);

  await add(page, "Strike");
  await object(page).getByLabel("Name", { exact: true }).fill("Editor strike");
  await positions(page, "4, -36");
  await publicRule(page);
  await save(page);

  await add(page, "Smoke");
  await object(page).getByLabel("Name", { exact: true }).fill("Editor smoke");
  await positions(page, "-6, -24");
  await publicRule(page);
  await save(page);

  await add(page, "Article or release");
  await object(page).getByLabel("Title").fill("Editor bulletin");
  await object(page).getByLabel("Text").fill("Invented words about the region.");
  await object(page).getByText(/^Linked places/).click();
  await object(page).getByLabel("Editor Region").check();
  await publicRule(page);
  await save(page);

  // Undo takes back the last edit only.
  const draft = page.getByRole("region", { name: "Draft" });
  await expect(draft.getByRole("listitem")).toHaveCount(5);
  await draft.getByRole("button", { name: "Undo" }).click();
  await expect(draft.getByRole("listitem")).toHaveCount(4);
  await add(page, "Article or release");
  await object(page).getByLabel("Title").fill("Editor bulletin");
  await object(page).getByLabel("Text").fill("Invented words about the region.");
  await object(page).getByText(/^Linked places/).click();
  await object(page).getByLabel("Editor Region").check();
  await publicRule(page);
  await save(page);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/draft.png` });

  // Preview as the public: the draft's released matter, never the Board's own.
  await page.getByLabel("Show the world as").selectOption("public");
  const listed = page.getByRole("region", { name: "Objects" });
  await expect(listed.getByText("Editor strike")).toBeVisible();
  await expect(listed.getByText("HiddenDepot")).toHaveCount(0);
  expect(await (await projector.request.get("/api/display/crisis")).text()).not.toContain("Editor");
  await page.getByLabel("Show the world as").selectOption("");

  await gavel(page, "Publish draft");
  await expect(listed.getByText("Editor strike")).toBeVisible();
  await expect.poll(async () => (await projector.request.get("/api/display/crisis")).text()).toContain("Editor strike");
  expect(await (await projector.request.get("/api/display/crisis")).text()).not.toContain("HiddenDepot");
  await page.request.post("/api/eb/crisis/broadcast", { headers: { origin: "http://127.0.0.1:3100" }, data: { type: "replay", pinId: null } });
  await projector.waitForTimeout(2500);
  await projector.screenshot({ path: `${SHOTS}/projector-effects.png` });
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.every((f) => /^\{"type":"(ready|changed|beat)"\}$/.test(f))).toBe(true);

  // Documents on the map: open, expand, close, and the camera stays put.
  const scale = () => page.locator(".maplibregl-ctrl-scale").textContent();
  await page.getByRole("button", { name: "Show scenario" }).click();
  await settle(page);
  const zoomed = await scale();
  await page.getByRole("button", { name: /^Documents \(/ }).click();
  const viewer = page.getByRole("complementary", { name: "Documents" });
  await viewer.getByRole("button", { name: "Editor bulletin" }).click();
  await expect(viewer).toContainText("Invented words about the region.");
  await viewer.getByRole("button", { name: "Full screen" }).click();
  await page.screenshot({ path: `${SHOTS}/document-full.png` });
  await page.keyboard.press("Escape");
  await viewer.getByRole("button", { name: "Close" }).click();
  await expect(viewer).toHaveCount(0);
  expect(await scale()).toBe(zoomed);

  // Reduced motion and the low profile both leave still pictures.
  await page.getByText("Layers and view").click();
  await page.getByLabel("Reduce motion").check();
  await expect(page.locator(".world-stage")).toHaveAttribute("data-animating", "false");
  await page.getByLabel("Reduce motion").uncheck();
  await page.getByLabel("Drawing quality").selectOption("low");
  await expect(page.locator(".world-stage")).toHaveAttribute("data-animating", "false");
  await page.getByText("Layers and view").click();
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/low-still.png` });

  // History is kept and can be reopened.
  await listed.getByRole("listitem").filter({ hasText: "Editor strike" }).getByRole("button", { name: "History" }).click();
  await expect(page.getByRole("region", { name: "Revision history" })).toContainText("Revision 1");

  // A delegate: no editor, no history, no Board matter.
  const roster = (await (await page.request.get("/api/eb/state")).json()).delegations as { id: number }[];
  const codes = await (await page.request.post("/api/eb/portal", { headers: BOARD, data: { type: "issue", delegationId: roster[4]!.id } })).json();
  const context = await browser.newContext({ ...devices["Pixel 7"], baseURL: "http://127.0.0.1:3101", reducedMotion: "reduce" });
  const phone = await context.newPage();
  phone.on("pageerror", (e) => problems.push(e.message));
  await phone.goto("/delegate");
  await phone.getByLabel("Access code").fill(codes.issued[0].accessCode);
  await phone.getByRole("button", { name: "Sign in" }).click();
  await phone.getByRole("link", { name: /National War Cabinet/ }).click();
  await phone.getByRole("button", { name: /^Map/ }).click();
  await ready(phone);
  await expect(phone.locator(".world-stage")).toHaveAttribute("data-animating", "false");
  const theirs = await (await phone.request.get("/api/delegate/crisis")).text();
  expect(theirs).toContain("Editor bulletin");
  expect(theirs).not.toContain("HiddenDepot");
  expect((await phone.request.get("/api/eb/crisis/world")).status()).toBe(404);
  expect((await phone.request.get("/api/eb/crisis/world?history=x")).status()).toBe(404);
  await phone.getByRole("button", { name: /^Documents \(/ }).click();
  await settle(phone);
  await phone.screenshot({ path: `${SHOTS}/phone-document.png` });
  await context.close();

  expect(problems).toEqual([]);
});
