/** Submit, verify, present and export a draft in the production build. Runs last: it takes its own roll call. */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { DemoCredentials } from "../../src/server/db/seed";
import { DRAFT, textPdf } from "../fixtures/pdf";

const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));
const ORIGIN = "http://127.0.0.1:3100";
// A step that cannot happen should say which, not run out the whole test.
test.use({ actionTimeout: 15_000 });

async function command(page: Page, value: object) {
  const state = await (await page.request.get("/api/eb/state")).json();
  const response = await page.request.post("/api/eb/command", { headers: { origin: ORIGIN }, data: { expectedRevision: state.revision, command: value } });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).snapshot;
}

async function presentEveryone(page: Page) {
  let state = await (await page.request.get("/api/eb/state")).json();
  if (state.session?.status === "suspended") state = await command(page, { type: "session.resume" });
  if (state.session?.status !== "open") {
    if (state.session?.status !== "scheduled") {
      state = await command(page, { type: "session.create", agendaId: state.agendas[0].id });
      await command(page, { type: "session.select", sessionId: state.sessions.at(-1).id });
    }
    state = await command(page, { type: "session.open" });
    state = await command(page, { type: "stage.move", to: "roll_call" });
  }
  // An earlier spec renames a delegation the fixture draft names.
  const first = state.delegations.find((x: { code: string }) => x.code === "ALD");
  if (first.name !== "Aldmere")
    state = await command(page, { type: "roster.update", delegationId: first.id, code: "ALD", name: "Aldmere", fullName: "Aldmere", voting: true, position: first.position });
  // Delegations added by earlier specs are marked absent, leaving the 42 of the seed present.
  for (const d of state.delegations.filter((x: { removed: boolean }) => !x.removed)) {
    const status = /^X\d/.test(d.code) ? "absent" : "present";
    if (d.attendance !== status) await command(page, { type: "attendance.mark", delegationId: d.id, status });
  }
}

/** After the last character: the End key stops at the end of a wrapped line. */
async function caretAtEnd(page: Page) {
  await page.evaluate(() => {
    const text = [...document.querySelectorAll(".clause-editor [data-clause] > p")].at(-1)!.firstChild as Text;
    window.getSelection()!.collapse(text, text.length);
  });
  await page.waitForTimeout(100);
}

async function knockTwice(page: Page, name: RegExp) {
  await page.getByRole("button", { name }).click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: /Press again/ }).click();
}

test("a draft goes from PDF to verified text, onto the wall and out again", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.getByLabel("Username").fill(demo().eb[0]!.username);
  await page.getByLabel("Password").fill(demo().eb[0]!.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/chamber$/);
  await presentEveryone(page);

  const pdf = textPdf(DRAFT);
  await page.goto("/documents");
  await expect(page.getByText("Connected to the server")).toBeVisible();
  await page.locator("#pdf").setInputFiles({ name: "draft.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.getByRole("button", { name: "Register the draft" }).click();
  await expect(page.getByText("Awaiting verification")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: /Transparency of dual-use satellites/ }).click();

  await expect(page.getByTestId("page-count")).toHaveText("Page 1 of 2");
  await expect(page.locator(".viewer canvas[data-page='1']")).toBeVisible();
  await expect(page.locator(".clause-editor [data-clause]")).toHaveCount(10);

  // The original is downloadable, byte for byte.
  const original = await page.request.get("/api/documents/1/file?download=1");
  expect((await original.body()).equals(pdf)).toBe(true);

  // Choosing a clause marks it on the original, and the clause that runs over is on page 2 as well.
  await page.getByRole("navigation", { name: "Document outline" }).getByRole("button", { name: /Requests the Secretary-General/ }).click();
  await expect(page.getByRole("region", { name: "Clause inspector" })).toContainText("page 1 and 2");
  await expect(page.locator(".viewer-sheet > i").first()).toBeVisible();

  // A correction in the editor: Enter makes nothing, typing changes wording only.
  const last = page.locator(".clause-editor [data-clause] > p").last();
  await last.click();
  await caretAtEnd(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type(" Checked.");
  await expect(page.locator(".clause-editor [data-clause]")).toHaveCount(10);
  await page.getByRole("button", { name: "Save corrections" }).click();
  await expect(page.getByRole("button", { name: "Save corrections" })).toBeDisabled();
  await expect(last).toHaveText("Decides to remain seized of the matter. Checked.");

  // Structure: split, then merge back.
  await last.click();
  await caretAtEnd(page);
  for (let i = 0; i < " Checked.".length; i++) await page.keyboard.press("ArrowLeft");
  await page.getByRole("button", { name: "Split at cursor" }).click();
  await expect(page.locator(".clause-editor [data-clause]")).toHaveCount(11);
  await page.getByRole("button", { name: "Discard unsaved" }).click();
  await expect(page.locator(".clause-editor [data-clause]")).toHaveCount(10);
  await page.evaluate(() => document.querySelector(".workspace")!.scrollTo(0, 0));
  await page.screenshot({ path: "test-results/screens/documents-verify-1440x900.png" });

  await page.getByLabel("I have checked this text against the original PDF").check();
  await knockTwice(page, /Approve as verified/);
  await expect(page.getByTestId("verification-status")).toContainText("Verified. Version 1.");
  await expect(page.locator(".clause-editor")).toHaveAttribute("contenteditable", "false");

  // A display follows the Board.
  const screen = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  screen.on("pageerror", (e) => errors.push(e.message));
  await screen.goto(`${ORIGIN}/display`);
  await screen.getByLabel("Display key").fill(demo().display.key);
  await screen.getByRole("button", { name: "Pair display" }).click();
  expect((await screen.request.get(`${ORIGIN}/api/documents/1/file`)).status()).toBe(404);

  // The wall opens where the Board is reading: the last clause selected was on page 2.
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(page.getByTestId("page-count")).toHaveText("Page 1 of 2");
  await page.getByRole("button", { name: "Show the original on the wall" }).click();
  await expect(page.getByTestId("on-wall")).toBeVisible();
  await expect(screen.locator("[data-scene='original_pdf'] canvas[data-page='1']")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(screen.locator("[data-scene='original_pdf'] canvas[data-page='2']")).toBeVisible();
  await page.getByRole("button", { name: "Previous page" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("navigation", { name: "Document outline" }).getByRole("button", { name: /Encourages operators/ }).click();
  await page.getByRole("button", { name: "Highlight the selected clause" }).click();
  await expect(screen.locator(".wl-pdf-sheet > i")).toHaveCount(1);
  await screen.screenshot({ path: "test-results/screens/documents-wall-highlight.png" });
  await page.getByRole("button", { name: "Take it down" }).click();
  await expect(screen.locator("[data-scene='original_pdf']")).toHaveCount(0);

  await page.getByRole("tab", { name: "Versions" }).click();
  await expect(page.getByTestId("signatory-record")).toContainText("14 counted, 14 needed, 42 present");
  const text = await (await page.request.get("/api/eb/documents/1/export?format=txt")).text();
  expect(text).toContain("Transparency of dual-use satellites");
  const json = await (await page.request.get("/api/eb/documents/1/export")).json();
  expect(json.resolution.operative).toHaveLength(4);
  expect(errors.filter((e) => !e.includes("404"))).toEqual([]);

  // Nothing of it is reachable from the public listener.
  for (const path of ["/documents", "/api/documents/1/file", "/api/eb/documents", "/api/eb/documents/1", "/api/eb/documents/1/export"])
    expect((await page.request.get(`http://127.0.0.1:3101${path}`)).status(), path).toBe(404);
});
