import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { DemoCredentials } from "../../src/server/db/seed";

const PUBLIC = "http://127.0.0.1:3101";
const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));
const BOARD = ["/chamber", "/register", "/documents", "/amendments", "/correspondence", "/records", "/production", "/settings"];

async function signIn(page: Page) {
  const { username, password } = demo().eb[0]!;
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/chamber$/);
}

test("private pages require a Board session", async ({ page }) => {
  for (const path of ["/", ...BOARD]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login$/);
  }
});

test("a wrong password is refused", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill("chair.demo");
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("were not accepted")).toBeVisible();
});

test("the Board shell renders every section, connects and signs out", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await signIn(page);
  await expect(page.getByText("Connected to the server")).toBeVisible();
  await expect(page.getByText("Demonstration data", { exact: true })).toBeVisible();
  for (const path of BOARD) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }), path).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Sections" })).toBeVisible();
  }
  expect(errors).toEqual([]);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/chamber");
  await expect(page).toHaveURL(/\/login$/);
});

test("the command line works from the keyboard", async ({ page }) => {
  await signIn(page);
  await expect(page.getByText("Connected to the server")).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Command" }).fill("record");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/records$/);
});

test("fonts are served locally and nothing leaves the host", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (r) => !r.url().startsWith("http://127.0.0.1:3100") && outside.push(r.url()));
  await signIn(page);
  await page.evaluate(() => document.fonts.ready);
  for (const family of ["Anybody", "Atkinson Hyperlegible Next"]) {
    expect(await page.evaluate((f) => [...document.fonts].some((x) => x.family.includes(f) && x.status === "loaded"), family), family).toBe(true);
  }
  expect(outside).toEqual([]);
});

test("a delegate signs in on the public listener and reaches nothing else", async ({ page }) => {
  const { accessCode } = demo().delegations[0]!;
  const failed: string[] = [];
  page.on("response", (r) => r.status() >= 400 && failed.push(r.url()));
  await page.goto(`${PUBLIC}/delegate`);
  await page.getByLabel("Access code").fill(accessCode.toLowerCase());
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("img", { name: /Aldmere, signed in/ })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Sections" })).toHaveCount(0);
  expect(failed).toEqual([]);

  for (const path of ["/", "/login", "/display", ...BOARD]) {
    expect((await page.request.get(PUBLIC + path)).status(), path).toBe(404);
  }
  // The delegate cookie buys nothing on the private listener.
  await page.goto("http://127.0.0.1:3100/chamber");
  await expect(page).toHaveURL(/\/login$/);
});

test("forged headers and cross-origin writes are refused", async ({ request }) => {
  const forged = await request.get(`${PUBLIC}/settings`, { headers: { "x-secretariat-ingress": "private" } });
  expect(forged.status()).toBe(404);
  const action = await request.post(`${PUBLIC}/delegate`, { headers: { "next-action": "abc" } });
  expect(action.status()).toBe(404);
  const crossOrigin = await request.post("/api/eb/sign-in", {
    headers: { origin: "http://elsewhere.example" },
    form: { username: "a", password: "b" },
  });
  expect(crossOrigin.status()).toBe(403);
});

test("the display needs pairing and shows only public information", async ({ page }) => {
  await page.goto("/display");
  await page.getByLabel("Display key").fill(demo().display.key);
  await page.getByRole("button", { name: "Pair display" }).click();
  await expect(page.getByRole("heading", { name: "Disarmament and International Security Committee" })).toBeVisible();
  const html = await page.content();
  for (const secret of ["Aldmere", "Demo Chair", "chair.demo"]) expect(html).not.toContain(secret);
  await page.goto("/chamber");
  await expect(page).toHaveURL(/\/login$/);
});

for (const [width, height] of [[1920, 1080], [1280, 720], [1024, 768], [768, 1024], [1180, 820]] as const) {
  test(`holding scene fits ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page);
    await page.goto("/display");
    await page.evaluate(() => document.fonts.ready);
    const fit = await page.evaluate(() => {
      const frame = document.querySelector(".display-frame")!.getBoundingClientRect();
      const scene = document.querySelector(".holding")!;
      const cards = document.querySelector(".holding-cards")!.getBoundingClientRect();
      return {
        width: frame.width,
        height: frame.height,
        clipped: scene.scrollHeight > scene.clientHeight + 1 || cards.bottom > frame.bottom + 1,
        scroll: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
      };
    });
    expect(fit.width / fit.height).toBeCloseTo(16 / 9, 2);
    expect(fit.width).toBeCloseTo(Math.min(width, (height * 16) / 9), 0);
    expect(fit.clipped).toBe(false);
    expect(fit.scroll).toBe(false);
    await expect(page.getByRole("button", { name: "Full screen" })).toBeAttached();
    await page.screenshot({ path: `test-results/screens/display-${width}x${height}.png` });
  });
}

for (const [width, height] of [[1440, 900], [1024, 768], [820, 1180]] as const) {
  test(`Board shell has no sideways overflow at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page);
    await expect(page.getByText("Connected to the server")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/screens/board-${width}x${height}.png` });
  });
}

test("a long delegation name is fitted to its placard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${PUBLIC}/delegate`);
  await page.getByLabel("Access code").fill(demo().delegations[12]!.accessCode);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("img", { name: /Falmouth Reach/ })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => {
      const label = document.querySelector<HTMLElement>(".placard .face > b")!;
      return label.offsetWidth <= label.parentElement!.clientWidth;
    }))
    .toBe(true);
  await page.screenshot({ path: "test-results/screens/delegate-390x844.png" });
});
