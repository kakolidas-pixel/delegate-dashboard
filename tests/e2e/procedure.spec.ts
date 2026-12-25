/** The committee run through the real interface, with both Board members signed in. Runs after foundation.spec.ts. */
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { DemoCredentials } from "../../src/server/db/seed";

const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));

async function member(browser: Browser, index: 0 | 1) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const { username, password } = demo().eb[index]!;
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Connected to the server")).toBeVisible();
  return page;
}

const floorClock = (page: Page) => page.getByRole("region", { name: "The floor" }).locator(".speaker [role=timer]");
const entry = (page: Page, status: string) => page.locator(`[data-testid=queue-entry][data-status=${status}]`);

test("two Board members take a sitting from opening to adjournment", async ({ browser }) => {
  test.setTimeout(90_000);
  const chair = await member(browser, 0);
  const vice = await member(browser, 1);
  const errors: string[] = [];
  for (const page of [chair, vice]) page.on("pageerror", (e) => errors.push(e.message));

  const workspace = chair.getByRole("main");
  await workspace.getByRole("button", { name: "Open the committee" }).click();
  await workspace.getByRole("button", { name: "Take the roll call" }).click();

  // Roll call from the keyboard: each mark moves to the next pending delegation.
  const current = chair.getByTestId("rollcall-current");
  await expect(current).toContainText("Aldmere: Pending");
  await chair.keyboard.press("p");
  await expect(current).toContainText("Arvenia: Pending");
  await chair.keyboard.press("a");
  await expect(current).toContainText("Basmora: Pending");
  await chair.keyboard.press("v");
  await expect(current).toContainText("Belcarra: Pending");
  for (let i = 0; i < 39; i++) await chair.keyboard.press("p");
  await expect(chair.getByTestId("quorum").first()).toContainText("41 of 42 voting delegations present, 22 needed. 1 present and voting. 0 pending.");
  await expect(vice.getByTestId("quorum").first()).toContainText("41 of 42");

  await workspace.getByRole("button", { name: "Move to opening speeches" }).click();
  await expect(entry(chair, "queued")).toHaveCount(41);
  await expect(entry(vice, "queued").first()).toHaveAttribute("data-delegation", "ALD");

  // A late arrival joins the end of the list on both screens.
  await chair.getByRole("tab", { name: "Delegations" }).click();
  await chair.getByRole("button", { name: /^Arvenia, Absent/ }).click();
  await chair.getByRole("group", { name: "Attendance of Arvenia" }).getByRole("button", { name: "Present", exact: true }).click();
  await expect(entry(vice, "queued").last()).toHaveAttribute("data-delegation", "ARV");

  await chair.getByRole("tab", { name: "Floor" }).click();

  // Both press "next speaker" on the same screen state: one recognition, not two.
  await chair.getByRole("heading", { level: 1 }).click();
  await vice.getByRole("heading", { level: 1 }).click();
  await Promise.all([chair.keyboard.press("n"), vice.keyboard.press("n")]);
  for (const page of [chair, vice]) await expect(entry(page, "current")).toHaveCount(1);
  await expect(entry(chair, "queued")).toHaveCount(41);

  await chair.keyboard.press("Space");
  await expect(floorClock(vice)).not.toHaveText("1:30");
  await chair.keyboard.press("Space");
  await expect(chair.getByText("Opening speech · paused")).toBeVisible();
  const held = await floorClock(chair).innerText();
  await chair.reload();
  await expect(floorClock(chair)).toHaveText(held);

  await chair.keyboard.press("Space");
  await expect(vice.getByText("Opening speech · running")).toBeVisible();
  await chair.reload();
  await expect(chair.getByText("Opening speech · running")).toBeVisible();
  const before = await floorClock(chair).innerText();
  await expect(floorClock(chair)).not.toHaveText(before);

  // Typing must not drive the clock.
  await chair.getByRole("tab", { name: /^Motions/ }).click();
  await vice.getByRole("tab", { name: /^Motions/ }).click();
  await chair.getByLabel("Topic or wording").fill("");
  await chair.getByLabel("Topic or wording").pressSequentially("new exit");
  await expect(chair.getByText("Opening speech · running")).toBeHidden();
  await expect(entry(chair, "current")).toHaveCount(1);
  await chair.getByRole("tab", { name: "Floor" }).click();
  await expect(chair.getByText("Opening speech · running")).toBeVisible();

  // Reset takes two deliberate presses; R only arms it.
  await chair.getByRole("heading", { level: 1 }).click();
  await chair.keyboard.press("r");
  await expect(chair.getByRole("button", { name: "Press again to reset" })).toBeFocused();
  await expect(chair.getByText("Opening speech · running")).toBeVisible();
  await chair.keyboard.press("Escape");
  await chair.getByRole("heading", { level: 1 }).click();
  await chair.keyboard.press("x");
  await expect(chair.getByText("Opening speech · ended")).toBeVisible();

  // A motion, voted and carried, interrupts the speeches; closing it returns to them.
  await chair.getByRole("tab", { name: /^Motions/ }).click();
  await chair.getByLabel("Proposed by").selectOption({ label: "Basmora" });
  await chair.getByLabel("Topic or wording").fill("Orbital debris");
  await chair.getByRole("button", { name: "Entertain motion" }).click();
  await vice.getByRole("button", { name: "Open the vote" }).click();
  await chair.getByLabel("For", { exact: true }).fill("30");
  await chair.getByLabel("Against", { exact: true }).fill("4");
  await chair.getByRole("button", { name: "Record the result" }).click();
  await expect(vice.getByTestId("motion")).toHaveAttribute("data-status", "passed");
  for (const page of [chair, vice]) await page.getByRole("tab", { name: "Floor" }).click();
  await expect(vice.getByRole("heading", { name: "Consultation speakers" })).toBeVisible();
  await chair.screenshot({ path: "test-results/screens/chamber-consultation-1440x900.png", fullPage: true });
  await chair.getByRole("button", { name: "Close the consultation" }).click();
  await expect(vice.getByRole("heading", { name: "Opening speeches" })).toBeVisible();

  // The command line recognises by name.
  await chair.getByRole("heading", { level: 1 }).click();
  await chair.keyboard.press("Control+k");
  await chair.getByRole("combobox", { name: "Command" }).fill("recognizes cast");
  await chair.keyboard.press("Enter");
  await expect(chair.getByRole("region", { name: "The floor" }).getByRole("img", { name: /Castellan Isles, has the floor/ })).toBeVisible();
  await chair.screenshot({ path: "test-results/screens/chamber-speech-1440x900.png" });

  // Adjourning from the command line hands over to the two-press control.
  await chair.keyboard.press("Control+k");
  await chair.getByRole("combobox", { name: "Command" }).fill("adjourns");
  await chair.keyboard.press("Enter");
  const gavel = chair.getByRole("dialog").getByRole("button", { name: "Adjourn the session" });
  await gavel.click();
  await chair.waitForTimeout(500);
  await chair.getByRole("button", { name: "Press again to adjourn the session" }).click();
  await expect(vice.getByText("No session is sitting.")).toBeVisible();

  expect(errors).toEqual([]);
});

test("the register imports, edits and fits a tablet", async ({ browser }) => {
  const page = await member(browser, 0);
  await page.goto("/register");
  await page.getByText("Import the roster from CSV").click();
  await page.getByLabel("Or paste the rows").fill("code,name,voting\nOBS,Observer Mission,no");
  await expect(page.getByText("Delegations ready to import: 1.")).toBeVisible();
  await page.getByRole("button", { name: "Import the roster" }).click();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Press again to import" }).click();
  await expect(page.getByRole("cell", { name: "Observer Mission", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit Observer Mission" }).click();
  await page.getByLabel("Full official name").fill("Permanent Observer Mission");
  await page.getByRole("button", { name: "Save the changes" }).click();
  await expect(page.getByRole("cell", { name: "Permanent Observer Mission" })).toBeVisible();
  await page.screenshot({ path: "test-results/screens/register-1440x900.png" });

  for (const path of ["/register", "/chamber", "/settings"]) {
    for (const [width, height] of [[1024, 768], [820, 1180]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.querySelector("#workspace")!.scrollWidth <= document.querySelector("#workspace")!.clientWidth + 1), `${path} at ${width}`).toBe(true);
    }
  }
});

test("the public listener cannot reach committee state", async ({ request }) => {
  for (const path of ["/api/eb/state", "/api/eb/command"]) {
    expect((await request.get(`http://127.0.0.1:3101${path}`)).status(), path).toBe(404);
  }
  expect((await request.get("/api/eb/state")).status()).toBe(401);
});
