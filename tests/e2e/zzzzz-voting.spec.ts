/** Formal debate to a confirmed result, in the production build. Runs after the other specs. */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { DemoCredentials } from "../../src/server/db/seed";

const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));
const BOARD = "http://127.0.0.1:3100";
const PUBLIC = "http://127.0.0.1:3101";
test.use({ actionTimeout: 15_000 });

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post(path, { headers: { origin: BOARD }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
const get = async (page: Page, path: string) => (await page.request.get(path)).json();
const command = async (page: Page, value: object) =>
  (await post(page, "/api/eb/command", { expectedRevision: (await get(page, "/api/eb/state")).revision, command: value })).snapshot;

async function knockTwice(page: Page, name: string) {
  await page.getByRole("button", { name, exact: true }).click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: /^Press again/ }).click();
}

test("a resolution goes through formal debate and a ballot to a confirmed result", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.getByLabel("Username").fill(demo().eb[0]!.username);
  await page.getByLabel("Password").fill(demo().eb[0]!.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/chamber$/);

  // Whatever earlier specs left behind: an open session, the roll taken, lobbying.
  let s = await get(page, "/api/eb/state");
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
  for (const d of s.delegations.filter((x: { removed: boolean }) => !x.removed)) {
    const status = /^X\d/.test(d.code) ? "absent" : "present";
    if (d.attendance !== status) s = await command(page, { type: "attendance.mark", delegationId: d.id, status });
  }
  for (const to of ["opening_speeches", "floor", "lobbying", "formal_debate"]) {
    if (s.proceedings.stage === "formal_debate") break;
    if (s.moves.includes(to)) s = await command(page, { type: "stage.move", to });
  }
  expect(s.proceedings.stage).toBe("formal_debate");

  const { resolutions } = await get(page, "/api/eb/votes");
  const r = resolutions.find((x: { disposition: unknown; blocked: unknown; waiting: number; agendaId: number; window?: { open: boolean } }) =>
    !x.disposition && !x.blocked && !x.waiting && !x.window?.open && x.agendaId === s.session.agendaId);
  expect(r, JSON.stringify(resolutions)).toBeTruthy();

  // A wall that follows the Board.
  const wall = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  wall.on("pageerror", (e) => errors.push(e.message));
  await wall.goto("/display");
  await wall.getByLabel("Display key").fill(demo().display.key);
  await wall.getByRole("button", { name: "Pair display" }).click();
  await post(page, "/api/eb/display", { type: "auto", expectedRevision: (await get(page, "/api/eb/display")).state.revision });
  const onWall = wall.locator(".wl").first();

  await page.goto("/chamber");
  const debate = page.getByRole("region", { name: "Formal debate" });
  await debate.getByLabel("Resolution", { exact: true }).selectOption(String(r.id));
  await debate.getByRole("button", { name: "Put it on the floor" }).click();
  await expect(debate.getByRole("button", { name: "Resolution introduction", exact: true })).toHaveAttribute("aria-current", "step");
  await expect(onWall).toContainText(r.title, { timeout: 20_000 });
  await wall.screenshot({ path: "test-results/screens/wall-introduction-1280x720.png" });

  await debate.getByRole("button", { name: "Next: Original document" }).click();
  await expect(onWall).toHaveAttribute("data-scene", "original_pdf", { timeout: 20_000 });
  await debate.getByRole("button", { name: "Next: Main submitter speech" }).click();
  await expect(debate.getByRole("button", { name: "Main submitter speech", exact: true })).toHaveAttribute("aria-current", "step");

  // Sides.
  await debate.getByRole("button", { name: "Speeches for and against", exact: true }).click();
  const queue = page.getByRole("region", { name: "Speakers list" });
  for (const [code, role] of [["CAS", "for"], ["BEL", "against"]] as const) {
    const d = s.delegations.find((x: { code: string }) => x.code === code) ?? s.delegations[role === "for" ? 2 : 3];
    await queue.getByLabel("Add to the list").selectOption(String(d.id));
    await queue.getByLabel("As", { exact: true }).selectOption(role);
    await queue.getByRole("button", { name: "Add speaker" }).click();
    await expect(queue.getByRole("region", { name: role === "for" ? "For speakers" : "Against speakers" })).toContainText(d.name);
  }
  await page.screenshot({ path: "test-results/screens/debate-queues-1440x900.png", fullPage: true });
  await queue.getByRole("button", { name: "Next for" }).click();
  await expect(queue.getByRole("region", { name: "For speakers" })).toContainText("Recognised");
  await wall.waitForTimeout(1500);
  await wall.screenshot({ path: "test-results/screens/wall-for-speech-1280x720.png" });
  s = await get(page, "/api/eb/state");
  if (s.proceedings.floor && s.proceedings.floor.status !== "ended") await command(page, { type: "timer.end", target: "floor" });

  // A delegation with a phone.
  const voter = s.delegations.find((x: { code: string }) => x.code === "CAS") ?? s.delegations[2];
  const { issued } = await post(page, "/api/eb/portal", { type: "issue", delegationId: voter.id });
  for (const control of ["portal", "ballot"]) {
    const { controls } = await get(page, "/api/eb/portal");
    if (!controls[control]) await post(page, "/api/eb/portal", { type: "control", control, open: true, expectedRevision: controls.revision });
  }
  const phone = await (await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true })).newPage();
  phone.on("pageerror", (e) => errors.push(e.message));
  await phone.goto(`${PUBLIC}/delegate`);
  await phone.getByLabel("Access code").fill(issued[0].accessCode);
  await phone.getByRole("button", { name: "Sign in" }).click();

  // The final vote, by digital ballot.
  await debate.getByRole("button", { name: "Final voting", exact: true }).click();
  await debate.getByLabel("How it is taken").selectOption("digital");
  await debate.getByRole("button", { name: "Open the final vote" }).click();
  const vote = page.getByRole("region", { name: "Vote in hand" });
  await expect(vote).toContainText("0 of 42");
  await expect(onWall).toHaveAttribute("data-scene", "voting", { timeout: 20_000 });
  await wall.screenshot({ path: "test-results/screens/wall-final-vote-1280x720.png" });

  const ballot = phone.getByRole("region", { name: "Ballot", exact: true });
  await ballot.getByRole("button", { name: "For", exact: true }).click({ timeout: 25_000 });
  await phone.screenshot({ path: "test-results/screens/delegate-ballot-360.png", fullPage: true });
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await ballot.getByRole("button", { name: "Cast your ballot: For" }).click();
  await expect(ballot).toContainText("Your delegation has voted");
  await expect(vote).toContainText("1 of 42", { timeout: 20_000 });
  await page.screenshot({ path: "test-results/screens/vote-open-1440x900.png", fullPage: true });
  await knockTwice(page, "Close the ballot");
  await expect(vote).toContainText("1 for, 0 against.");
  await expect(vote).toContainText("It does not carry.");
  await page.screenshot({ path: "test-results/screens/vote-closed-1440x900.png", fullPage: true });
  await knockTwice(page, "Confirm the result");
  await expect(vote).toHaveCount(0);
  await expect(debate).toContainText("Rejected.");
  await page.screenshot({ path: "test-results/screens/debate-disposed-1440x900.png", fullPage: true });

  // The result is published only when the Board takes it to the wall.
  await page.goto("/records");
  await expect(page.getByRole("heading", { name: "Votes taken" })).toBeVisible();
  await page.screenshot({ path: "test-results/screens/records-votes-1440x900.png", fullPage: true });
  await page.goto("/production");
  await page.screenshot({ path: "test-results/screens/production-result-1440x900.png", fullPage: true });
  const shown = await get(page, "/api/eb/state");
  const result = shown.votes.decided.at(-1);
  await post(page, "/api/eb/display", { type: "take", request: { scene: "result", params: { voteId: result.voteId } }, expectedRevision: (await get(page, "/api/eb/display")).state.revision });
  await expect(onWall).toHaveAttribute("data-scene", "result", { timeout: 20_000 });
  await wall.screenshot({ path: "test-results/screens/wall-result-1280x720.png" });

  for (const path of ["/api/eb/votes", "/records"]) expect((await phone.request.get(PUBLIC + path)).status(), path).toBe(404);
  expect(errors).toEqual([]);
});
