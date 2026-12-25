/** The Chamber Display and the production desk, through the real interface. Runs after procedure.spec.ts. */
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { SCENE_IDS } from "../../src/lib/display/scenes";
import type { DemoCredentials } from "../../src/server/db/seed";

const ORIGIN = "http://127.0.0.1:3100";
const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));

async function board(browser: Browser) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const { username, password } = demo().eb[0]!;
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Connected to the server")).toBeVisible();
  return page;
}

async function screen(browser: Browser, options: { width?: number; height?: number; clockSkewMs?: number; before?: (page: Page) => Promise<void> } = {}) {
  const context = await browser.newContext({ viewport: { width: options.width ?? 1280, height: options.height ?? 720 } });
  const page = await context.newPage();
  // A tablet whose own clock is wrong.
  if (options.clockSkewMs) await page.addInitScript((skew) => { const real = Date.now.bind(Date); Date.now = () => real() + skew; }, options.clockSkewMs);
  await options.before?.(page);
  await page.goto("/display");
  await page.getByLabel("Display key").fill(demo().display.key);
  await page.getByRole("button", { name: "Pair display" }).click();
  await expect(page.locator(".wl")).toBeVisible();
  return page;
}

const scene = (page: Page) => page.locator(".wl").first();

async function command(page: Page, body: object) {
  const { revision } = await (await page.request.get("/api/eb/state")).json();
  const response = await page.request.post("/api/eb/command", { headers: { origin: ORIGIN }, data: { expectedRevision: revision, command: body } });
  expect(response.ok(), JSON.stringify(body) + (await response.text()).slice(0, 200)).toBe(true);
}

async function production(page: Page, body: object) {
  const { state } = await (await page.request.get("/api/eb/display")).json();
  const response = await page.request.post("/api/eb/display", { headers: { origin: ORIGIN }, data: { expectedRevision: state.revision, ...body } });
  expect(response.ok(), JSON.stringify(body)).toBe(true);
}

/** A new sitting with everyone present, ready for opening speeches. */
async function sitting(page: Page) {
  const state = async () => (await page.request.get("/api/eb/state")).json();
  const { agendas } = await state();
  await command(page, { type: "session.create", agendaId: agendas[1].id });
  await command(page, { type: "session.open" });
  await command(page, { type: "stage.move", to: "roll_call" });
  for (const d of (await state()).delegations.filter((x: { removed: boolean }) => !x.removed))
    await command(page, { type: "attendance.mark", delegationId: d.id, status: "present" });
}

test("preview is private, take-live and override reach every screen, and blanking empties them", async ({ browser }) => {
  test.setTimeout(120_000);
  const chair = await board(browser);
  const heard: string[] = [];
  const listen = async (page: Page) => {
    page.on("response", async (r) => r.url().includes("/api/") && heard.push(await r.text().catch(() => "")));
    page.on("websocket", (ws) => ws.on("framereceived", (f) => heard.push(String(f.payload))));
  };
  const hall = await screen(browser, { before: listen });
  const tablet = await screen(browser, { width: 1180, height: 820, clockSkewMs: 3_600_000, before: listen });
  const errors: string[] = [];
  for (const page of [chair, hall, tablet]) page.on("pageerror", (e) => errors.push(e.message));

  await sitting(chair);
  for (const page of [hall, tablet]) await expect(scene(page)).toHaveAttribute("data-scene", "roll_call");

  await chair.goto("/production");
  await expect(chair.getByTestId("displays")).toContainText("Demo display");
  await expect(chair.getByTestId("displays").getByRole("listitem")).toHaveCount(2);
  await expect(chair.getByTestId("display-mode")).toContainText("Automatic");

  // Preview: visible to the Board, unknown to the wall.
  await chair.getByRole("button", { name: /^Announcement/ }).click();
  await chair.getByLabel("Announcement", { exact: true }).fill("PRIVATE-DRAFT wording");
  await expect(chair.getByTestId("preview")).toContainText("PRIVATE-DRAFT wording");
  await chair.waitForTimeout(6000);
  await expect(chair.getByTestId("programme")).not.toContainText("PRIVATE-DRAFT");
  for (const page of [hall, tablet]) await expect(scene(page)).toHaveAttribute("data-scene", "roll_call");
  expect(heard.join("")).not.toContain("PRIVATE-DRAFT");

  await chair.getByLabel("Announcement", { exact: true }).fill("Delegates are asked to take their seats.");
  await chair.getByRole("button", { name: "Take live" }).click();
  for (const page of [hall, tablet]) await expect(scene(page)).toContainText("Delegates are asked to take their seats.");
  await expect(chair.getByTestId("display-mode")).toContainText("Manual override");
  await expect(chair.getByTestId("displays")).not.toContainText("Catching up");

  // The committee moves on; the override holds. Returning to automatic catches up.
  await command(chair, { type: "stage.move", to: "opening_speeches" });
  await command(chair, { type: "queue.recognize", queue: "opening" });
  await expect(scene(hall)).toHaveAttribute("data-scene", "announcement");
  await chair.getByRole("button", { name: "Return to automatic" }).click();
  for (const page of [hall, tablet]) await expect(scene(page)).toHaveAttribute("data-scene", "opening_speeches");
  await expect(hall.getByTestId("wall-next")).toHaveCount(5);

  // Timers agree although the tablet's clock is an hour fast.
  await command(chair, { type: "timer.start", target: "floor" });
  await hall.waitForTimeout(2500);
  await command(chair, { type: "timer.pause", target: "floor" });
  await expect(scene(hall)).toContainText("Paused");
  await expect(scene(tablet)).toContainText("Paused");
  const held = await hall.getByRole("timer").innerText();
  expect(held).not.toBe("1:30");
  await expect(tablet.getByRole("timer")).toHaveText(held);
  await command(chair, { type: "timer.start", target: "floor" });
  await hall.waitForTimeout(2000);
  const [a, b] = await Promise.all([hall.getByRole("timer").innerText(), tablet.getByRole("timer").innerText()]);
  const secs = (t: string) => Number(t.split(":")[0]) * 60 + Number(t.split(":")[1]);
  expect(Math.abs(secs(a) - secs(b))).toBeLessThanOrEqual(1);
  expect(secs(a)).toBeGreaterThan(70);

  // Emergency blank from the keyboard: nothing is left in the page, not merely hidden.
  await chair.getByRole("heading", { level: 1 }).click();
  await chair.keyboard.press("b");
  for (const page of [hall, tablet]) {
    await expect(scene(page)).toHaveAttribute("data-scene", "blank");
    await expect(page.locator(".wl")).toHaveText("");
  }
  await expect(chair.getByTestId("display-mode")).toContainText("Blanked");
  await chair.getByRole("button", { name: "Restore the display" }).first().click();
  await expect(scene(hall)).toHaveAttribute("data-scene", "opening_speeches");

  // Sample scenes need two presses and say what they are.
  await chair.getByRole("button", { name: /^Amendment consideration/ }).click();
  await chair.getByRole("button", { name: "Take the sample live" }).click();
  await expect(scene(hall)).toHaveAttribute("data-scene", "opening_speeches");
  await chair.waitForTimeout(500);
  await chair.getByRole("button", { name: "Press again to show sample content" }).click();
  await expect(scene(hall)).toHaveAttribute("data-scene", "amendment");
  await expect(scene(hall)).toContainText("Sample content. Not the committee record.");

  // The actual document is drawn, and pages turn on every screen.
  await chair.getByRole("button", { name: /^Original document/ }).click();
  await chair.getByRole("button", { name: "Take the sample live" }).click();
  await chair.waitForTimeout(500);
  await chair.getByRole("button", { name: "Press again to show sample content" }).click();
  for (const page of [hall, tablet]) await expect(page.locator(".wl canvas")).toHaveAttribute("data-page", "1");
  await chair.getByLabel("Page", { exact: true }).fill("2");
  await chair.getByLabel("View", { exact: true }).selectOption("width");
  await chair.getByRole("button", { name: "Take the sample live" }).click();
  await chair.waitForTimeout(500);
  await chair.getByRole("button", { name: "Press again to show sample content" }).click();
  for (const page of [hall, tablet]) await expect(page.locator(".wl canvas")).toHaveAttribute("data-page", "2");
  await expect(hall.locator(".wl-pdf")).toHaveAttribute("data-fit", "width");
  await expect.poll(() => hall.evaluate(() => document.querySelector(".wl canvas")!.clientWidth >= document.querySelector(".wl-pdf")!.clientWidth - 2)).toBe(true);
  await hall.waitForTimeout(800);
  await hall.screenshot({ path: "test-results/screens/document-full-width.png" });

  // The submission scene carries a code for the configured portal address.
  await chair.getByRole("button", { name: /^Amendment submissions/ }).click();
  await chair.getByRole("button", { name: "Take the sample live" }).click();
  await chair.waitForTimeout(500);
  await chair.getByRole("button", { name: "Press again to show sample content" }).click();
  await expect(hall.getByRole("img", { name: "QR code for http://127.0.0.1:3101/delegate" })).toBeVisible();
  await chair.screenshot({ path: "test-results/screens/production-1440x900.png", fullPage: true });

  expect(heard.join("")).not.toMatch(/Demo Chair|chair\.demo|accessCode/);
  expect(errors).toEqual([]);
});

test("a display that loses the link says so, then restores the current scene", async ({ browser }) => {
  const chair = await board(browser);
  await production(chair, { type: "auto" });
  let cut = false;
  let drop = () => {};
  const hall = await screen(browser, {
    before: async (page) => {
      await page.routeWebSocket(/\/ws\/display$/, (ws) => {
        if (cut) return void ws.close();
        const server = ws.connectToServer();
        drop = () => {
          void server.close();
          void ws.close();
        };
      });
    },
  });
  await expect(scene(hall)).toHaveAttribute("data-scene", "opening_speeches");

  cut = true;
  drop();
  await expect(hall.getByText("This screen may be out of date")).toBeVisible();
  await production(chair, { type: "take", request: { scene: "announcement", params: { text: "Sent while the link was down" } } });
  await expect(scene(hall)).toHaveAttribute("data-scene", "opening_speeches");
  cut = false;
  await expect(scene(hall)).toContainText("Sent while the link was down", { timeout: 15_000 });
  await expect(hall.getByText("This screen may be out of date")).toHaveCount(0);

  // A reload restores the same state from the server.
  await hall.reload();
  await expect(scene(hall)).toContainText("Sent while the link was down");
  await production(chair, { type: "auto" });
});

test("display routes are closed to the public listener and to the unpaired", async ({ request }) => {
  for (const path of ["/display", "/api/display/state", "/api/eb/display", "/fixtures/sample-resolution.pdf"])
    expect((await request.get(`http://127.0.0.1:3101${path}`)).status(), path).toBe(404);
  expect((await request.get("/api/display/state")).status()).toBe(401);
  expect((await request.get("/api/eb/display")).status()).toBe(401);
});

const SIZES = [[1920, 1080], [1280, 720], [1024, 768], [1180, 820]] as const;

test("every scene stays inside its frame at supported sizes, with long content", async ({ browser }) => {
  test.setTimeout(240_000);
  const chair = await board(browser);
  const hall = await screen(browser);
  const long = "Democratic Republic of the Exceptionally Long Official Country Name and Territories";
  const { delegations, agendas } = await (await chair.request.get("/api/eb/state")).json();
  const first = delegations.find((d: { code: string }) => d.code === "ALD");
  await command(chair, { type: "roster.update", delegationId: first.id, code: "ALD", name: long.slice(0, 80), fullName: long, voting: true, position: 0 });
  await command(chair, { type: "agenda.rename", agendaId: agendas[1].id, title: "Regulation of artificial intelligence in modern conflict, including autonomy in weapons systems, human control, accountability and transfer" });
  // A large roster.
  for (let i = 0; i < 40; i++)
    await command(chair, { type: "roster.add", code: `X${i}`, name: `Extra delegation ${i}`, fullName: "", voting: true, position: 100 + i });

  const check = async (label: string) => {
    await hall.evaluate(() => document.fonts.ready);
    await hall.waitForTimeout(900);
    const spilled = await hall.evaluate(() => {
      const frame = document.querySelector(".display-frame")!.getBoundingClientRect();
      return [...document.querySelectorAll(".wl p, .wl .wl-heading, .wl .placard, .wl .digits, .wl canvas, .wl svg, .wl .holding-title, .wl .holding-agendas li")]
        .filter((el) => !el.closest(".wl-fit"))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.left < frame.left - 2 || r.right > frame.right + 2 || r.top < frame.top - 2 || r.bottom > frame.bottom + 2);
        })
        .map((el) => `${el.className}: ${el.textContent?.slice(0, 30)}`);
    });
    expect(spilled, label).toEqual([]);
  };

  for (const [width, height] of SIZES) {
    await hall.setViewportSize({ width, height });
    for (const id of SCENE_IDS) {
      await production(chair, {
        type: "take",
        request: { scene: id, params: { sample: id !== "roll_call", ...(id === "announcement" && { text: "A very long announcement. ".repeat(10).trim() }) } },
      });
      await expect(scene(hall)).toHaveAttribute("data-scene", id);
      await check(`${id} at ${width}x${height}`);
      if (width === 1280) await hall.screenshot({ path: `test-results/screens/scene-${id}.png` });
    }
  }
  await production(chair, { type: "auto" });
});
