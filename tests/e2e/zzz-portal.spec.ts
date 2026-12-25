/** A delegation on a phone and a Board on a laptop, against the production build. Runs after the other specs. */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { DemoCredentials } from "../../src/server/db/seed";
import { DRAFT, textPdf } from "../fixtures/pdf";

const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));
const BOARD = "http://127.0.0.1:3100";
const PUBLIC = "http://127.0.0.1:3101";
test.use({ actionTimeout: 15_000 });

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post(path, { headers: { origin: BOARD }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
const state = async (page: Page) => (await page.request.get("/api/eb/state")).json();
const command = async (page: Page, value: object) => (await post(page, "/api/eb/command", { expectedRevision: (await state(page)).revision, command: value })).snapshot;

/** Whatever earlier specs left behind, end up lobbying with the roll taken. */
async function lobby(page: Page) {
  let s = await state(page);
  if (s.session?.status === "suspended") s = await command(page, { type: "session.resume" });
  if (s.session?.status !== "open") {
    if (s.session?.status !== "scheduled") {
      s = await command(page, { type: "session.create", agendaId: s.agendas[0].id });
      await command(page, { type: "session.select", sessionId: s.sessions.at(-1).id });
    }
    s = await command(page, { type: "session.open" });
  }
  for (const target of ["aside", "floor"])
    if (s.proceedings[target] && s.proceedings[target].status !== "ended") s = await command(page, { type: "timer.end", target });
  if (s.proceedings.consultation) s = await command(page, { type: "consultation.close" });
  if (s.proceedings.stage !== "roll_call") s = await command(page, { type: "stage.move", to: "roll_call" });
  // Delegations added by earlier specs are marked absent, leaving the 42 of the seed present.
  for (const d of s.delegations.filter((x: { removed: boolean }) => !x.removed)) {
    const status = /^X\d/.test(d.code) ? "absent" : "present";
    if (d.attendance !== status) s = await command(page, { type: "attendance.mark", delegationId: d.id, status });
  }
  for (const to of ["opening_speeches", "floor", "lobbying"]) {
    if (s.proceedings.stage === "lobbying") break;
    if (s.moves.includes(to)) s = await command(page, { type: "stage.move", to });
  }
  expect(s.proceedings.stage).toBe("lobbying");
}

const noSidewaysScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
/** Every control a thumb must hit is at least 40px tall. */
const smallTargets = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".portal button, .portal a, .portal input:not([type=radio]), .portal textarea, .portal .options label")]
      .filter((el) => el.offsetParent && el.getBoundingClientRect().height < 40)
      .map((el) => `${el.tagName} ${el.textContent}`),
  );

test("codes, submissions, the window and the ledger, on a phone", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.getByLabel("Username").fill(demo().eb[0]!.username);
  await page.getByLabel("Password").fill(demo().eb[0]!.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/chamber$/);
  await lobby(page);

  // The Board regenerates one delegation's code; the old one stops working.
  await page.goto("/register");
  await expect(page.getByRole("img", { name: `QR code for ${PUBLIC}/delegate` })).toBeVisible();
  const regenerate = page.getByRole("button", { name: "Regenerate BEL" });
  await regenerate.click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Press again" }).click();
  const accessCode = (await page.getByTestId("code-BEL").textContent())!;
  await page.getByRole("button", { name: "Revoke BEL" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/screens/register-access-1440x900.png" });

  const phone = await (await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true })).newPage();
  phone.on("pageerror", (e) => errors.push(e.message));
  await phone.goto(`${PUBLIC}/delegate`);
  await phone.getByLabel("Access code").fill(demo().delegations.find((d) => d.code === "BEL")!.accessCode);
  await phone.getByRole("button", { name: "Sign in" }).click();
  await expect(phone.getByText("was not accepted")).toBeVisible();
  await phone.getByLabel("Access code").fill(accessCode);
  await phone.getByRole("button", { name: "Sign in" }).click();
  await expect(phone.getByRole("heading", { name: "The portal is closed" })).toBeVisible();

  // Closed means closed to the endpoints too, not only to the page.
  const refused = await phone.request.post(`${PUBLIC}/api/delegate/submissions`, { headers: { origin: PUBLIC }, multipart: { file: { name: "a.pdf", mimeType: "application/pdf", buffer: textPdf(DRAFT) } } });
  expect(refused.status()).toBe(403);

  await page.getByRole("button", { name: "Open Delegate Portal" }).click();
  await page.getByRole("button", { name: "Open PDF submissions" }).click();
  await page.getByRole("button", { name: "Open Amendment submissions" }).click();
  await expect(page.getByRole("button", { name: "Close Amendment submissions" })).toBeVisible();
  await page.screenshot({ path: "test-results/screens/register-portal-1440x900.png", fullPage: true });

  await expect(phone.getByRole("link", { name: "Submit a draft" })).toBeVisible({ timeout: 20_000 });
  await noSidewaysScroll(phone);
  await phone.screenshot({ path: "test-results/screens/delegate-home-360.png", fullPage: true });

  // Upload on the phone.
  await phone.getByRole("link", { name: "Submit a draft" }).click({ timeout: 20_000 });
  const pdf = textPdf([[{ text: "Licensing of orbital services", size: 20 }, ...DRAFT[0]!.slice(1)], DRAFT[1]!]);
  await phone.locator("#draft").setInputFiles({ name: "licensing.pdf", mimeType: "application/pdf", buffer: pdf });
  await phone.getByRole("button", { name: "Send to the Board" }).click();
  await expect(phone.getByRole("status").filter({ hasText: "Received as DISEC/" })).toBeVisible();
  await expect(phone.getByText("With the Board for verification")).toBeVisible({ timeout: 40_000 });
  await noSidewaysScroll(phone);
  expect(await smallTargets(phone)).toEqual([]);
  await phone.screenshot({ path: "test-results/screens/delegate-receipt-360.png", fullPage: true });

  const documents = (await (await page.request.get("/api/eb/documents")).json()).documents;
  const mine = documents.find((d: { originalName: string }) => d.originalName === "licensing.pdf");
  expect(mine.submittedBy).toBe("Belcarra");
  // Unverified: not readable by anyone on the public side.
  expect((await phone.request.get(`${PUBLIC}/api/delegate/resolutions/${mine.id}`)).status()).toBe(404);
  const detail = (await (await page.request.get(`/api/eb/documents/${mine.id}`)).json()).document;
  await post(page, `/api/eb/documents/${mine.id}`, { type: "approve", confirmed: true, expectedRevision: detail.revision });

  await page.goto("/amendments");
  // The desk holds one resolution at a time.
  await page.getByRole("group", { name: "Resolution" }).getByRole("button", { name: mine.reference, exact: true }).click();
  const section = page.getByRole("region", { name: mine.reference });
  await section.getByRole("button", { name: "Open the submission window" }).click();
  await expect(section.getByText("Submissions close at")).toBeVisible();

  // Propose a change to some words, by touch.
  await phone.getByRole("navigation", { name: "Portal" }).getByRole("link", { name: "Amend" }).click();
  await phone.getByRole("link", { name: /Propose a change to clause 4\./ }).click({ timeout: 20_000 });
  await phone.getByLabel("Some words").check();
  await phone.getByRole("button", { name: "seized", exact: true }).tap();
  await phone.getByRole("button", { name: "matter", exact: true }).tap();
  await expect(phone.getByTestId("original")).toContainText("seized of the matter");
  await phone.getByLabel("Proposed wording").fill("informed of developments");
  await phone.getByLabel("Your justification, in your own words").fill("A clearer commitment.");
  await noSidewaysScroll(phone);
  expect(await smallTargets(phone)).toEqual([]);
  await phone.screenshot({ path: "test-results/screens/delegate-amend-360.png", fullPage: true });
  await phone.getByRole("button", { name: "Send the amendment" }).click();
  await phone.waitForTimeout(400);
  await phone.getByRole("button", { name: "Press again to send" }).click();
  await expect(phone.getByText("Waiting for the Board")).toBeVisible();

  await section.getByRole("button", { name: "Admit" }).click({ timeout: 25_000 });
  await expect(section.getByRole("region", { name: "Consideration queue" }).getByRole("button", { name: /^1\s*Amendment 1/ })).toBeVisible();

  // Submissions close; the ledger stays.
  await page.screenshot({ path: "test-results/screens/amendments-board-1440x900.png" });
  await section.getByRole("button", { name: "Close submissions" }).click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Press again to close" }).click();
  await expect(section.getByText("Submissions closed")).toBeVisible();
  await phone.getByRole("link", { name: "Read the whole resolution" }).click();
  const approved = phone.getByRole("region", { name: "Approved amendments" });
  await expect(approved.getByText("Proposed by Belcarra")).toBeVisible({ timeout: 20_000 });
  await expect(phone.getByRole("link", { name: /Propose a change/ })).toHaveCount(0, { timeout: 20_000 });
  const late = await phone.request.post(`${PUBLIC}/api/delegate/amendments`, {
    headers: { origin: PUBLIC },
    data: { requestKey: "00000000-0000-4000-8000-000000000001", documentId: mine.id, baseVersion: 1, operation: "delete", clauseId: detail.content.operative[0].id, range: null, position: null, proposedText: "", justification: "Too late." },
  });
  expect(late.status()).toBe(403);
  await noSidewaysScroll(phone);
  await phone.screenshot({ path: "test-results/screens/delegate-ledger-360.png", fullPage: true });

  // Deliberation: present, classify, hear, vote and adopt, with the wall following.
  await command(page, { type: "stage.move", to: "formal_debate" });
  await section.getByRole("button", { name: "Open amendment deliberations" }).click({ timeout: 20_000 });
  const hand = section.getByRole("region", { name: "Amendment in hand" });
  await hand.getByRole("button", { name: "Present to the committee" }).click({ timeout: 20_000 });
  // A screen of its own, paired as a hall display would be.
  const wall = await (await browser.newContext()).newPage();
  wall.on("pageerror", (e) => errors.push(e.message));
  await wall.setViewportSize({ width: 1280, height: 720 });
  await wall.goto("/display");
  await wall.getByLabel("Display key").fill(demo().display.key);
  await wall.getByRole("button", { name: "Pair display" }).click();
  const onWall = wall.locator(".wl").first();
  await page.request.post("/api/eb/display", { headers: { origin: BOARD }, data: { type: "auto", expectedRevision: (await (await page.request.get("/api/eb/display")).json()).state.revision } });
  await expect(onWall).toHaveAttribute("data-scene", "amendment", { timeout: 20_000 });
  await expect(onWall).toContainText("informed of developments");
  await expect(onWall).not.toContainText("A clearer commitment.");
  await wall.screenshot({ path: "test-results/screens/wall-amendment-1280x720.png" });
  await hand.getByRole("button", { name: "Substantive" }).click();
  const belcarra = (await state(page)).delegations.find((d: { code: string }) => d.code === "BEL").id;
  await command(page, { type: "amendment.speech", speech: "justification", delegationId: belcarra });
  await expect(onWall).toHaveAttribute("data-scene", "amendment_speech", { timeout: 20_000 });
  await wall.screenshot({ path: "test-results/screens/wall-amendment-speech-1280x720.png" });
  await command(page, { type: "timer.end", target: "floor" });
  await hand.getByRole("button", { name: "Open the vote" }).click({ timeout: 20_000 });
  await expect(onWall).toHaveAttribute("data-scene", "voting", { timeout: 20_000 });
  await hand.getByLabel("For", { exact: true }).fill("30");
  await hand.getByLabel("Against", { exact: true }).fill("4");
  // The desk's own preview keeps up with amendment business.
  await expect(page.getByTestId("programme").locator(".wl")).toHaveAttribute("data-scene", "voting");
  await page.screenshot({ path: "test-results/screens/amendments-vote-1440x900.png", fullPage: true });
  await hand.getByRole("button", { name: "Record the vote" }).click();
  await page.waitForTimeout(500);
  await hand.getByRole("button", { name: "Press again to record" }).click();
  await expect(section.getByText("Working text, version 2.")).toBeVisible();
  await expect(section.getByTestId("integrity-count")).toContainText("1");
  await page.screenshot({ path: "test-results/screens/amendments-adopted-1440x900.png", fullPage: true });
  await expect(approved.getByText("Adopted")).toBeVisible({ timeout: 20_000 });
  await noSidewaysScroll(phone);
  await wall.close();
  await command(page, { type: "stage.move", to: "roll_call" });

  // Cross-origin writes and Board endpoints are refused from the public side.
  expect((await phone.request.post(`${PUBLIC}/api/delegate/amendments`, { headers: { origin: "http://elsewhere.example" }, data: {} })).status()).toBe(403);
  for (const path of ["/api/eb/portal", "/api/eb/amendments", "/amendments", `/api/documents/${mine.id}/file`])
    expect((await phone.request.get(PUBLIC + path)).status(), path).toBe(404);

  // Revocation throws the phone back to the sign-in page.
  await page.goto("/register");
  await page.getByRole("button", { name: "Revoke BEL" }).click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Press again" }).click();
  await expect(phone.getByRole("heading", { name: "Delegate Portal" })).toBeVisible({ timeout: 25_000 });
  expect(errors).toEqual([]);

  // Leave the switches as they were found.
  for (const name of ["Close Amendment submissions", "Close PDF submissions", "Close Delegate Portal"]) await page.getByRole("button", { name }).click();
});
