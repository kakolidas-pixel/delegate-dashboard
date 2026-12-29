/**
 * The optional local model against the production build, with an imitation of
 * Ollama that can be switched off. Runs last and uses what earlier specs left.
 */
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import type { DemoCredentials } from "../../src/server/db/seed";

const demo = (): DemoCredentials => JSON.parse(readFileSync("test-results/e2e-data/credentials.json", "utf8"));
const BOARD = "http://127.0.0.1:3100";
const PUBLIC = "http://127.0.0.1:3101";
const PORT = 3199;
test.use({ actionTimeout: 15_000 });

let server: Server | null = null;
function answer(system: string) {
  if (system.includes("rival new wordings")) return { reason: "The obligation differs.", verdict: "different" };
  if (system.includes("rival amendments")) return { explanation: "Both replace the same clause.", relation: "conflicting" };
  return { summary: "It replaces the clause." };
}
async function startModel() {
  server = createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      const body =
        req.url === "/api/version"
          ? { version: "0.0.imitation" }
          : req.url === "/api/tags"
            ? { models: [{ name: "qwen3:1.7b" }, { name: "qwen3:4b" }, { name: "nomic-embed-text:latest" }] }
            : req.url === "/api/embed"
              ? { embeddings: [[1, 0.2], [0.9, 0.4]] }
              : { message: { content: JSON.stringify(answer((JSON.parse(text) as { messages: { content: string }[] }).messages[0]!.content)) }, done_reason: "stop" };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((done) => server!.listen(PORT, "127.0.0.1", done));
}
async function stopModel() {
  if (!server) return;
  server.closeAllConnections();
  await new Promise((done) => server!.close(done));
  server = null;
}
test.afterAll(stopModel);

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post(path, { headers: { origin: BOARD }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

test("local AI: settings, suggestions in pencil, an absent laptop and suspension", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await startModel();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.getByLabel("Username").fill(demo().eb[0]!.username);
  await page.getByLabel("Password").fill(demo().eb[0]!.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/chamber$/);

  await page.goto("/settings");
  const ai = page.getByRole("region", { name: "Local AI" });
  await ai.getByLabel("Ollama address").fill("http://8.8.8.8:11434");
  await ai.getByRole("button", { name: "Save AI settings" }).click();
  await ai.getByRole("button", { name: "Test the connection" }).click();
  await expect(ai.getByRole("alert")).toContainText("not this machine");
  await ai.getByLabel("Ollama address").fill(`http://127.0.0.1:${PORT}`);
  for (const name of ["Reading ambiguous lines in a draft", "Proposals that may be equivalent", "Explaining conflicts between proposals", "Technical or substantive"])
    await ai.getByLabel(name, { exact: true }).check();
  await ai.getByRole("button", { name: "Save AI settings" }).click();
  await ai.getByRole("button", { name: "Test the connection" }).click();
  await expect(ai.getByTestId("ai-health")).toContainText("Reachable. Ollama 0.0.imitation");

  // Two delegations propose different wording for the same clause.
  const documents = (await (await page.request.get("/api/eb/documents")).json()).documents;
  const resolution = documents.find((d: { status: string }) => d.status === "approved");
  const detail = (await (await page.request.get(`/api/eb/documents/${resolution.id}`)).json()).document;
  for (const control of ["portal", "amendments"]) {
    const { controls } = await (await page.request.get("/api/eb/portal")).json();
    await post(page, "/api/eb/portal", { type: "control", control, open: true, expectedRevision: controls.revision });
  }
  const ledger = await (await page.request.get("/api/eb/amendments")).json();
  const window = ledger.resolutions.find((r: { id: number }) => r.id === resolution.id).window;
  await post(
    page,
    "/api/eb/amendments",
    window ? { type: "window.extend", documentId: resolution.id, minutes: 30, expectedRevision: window.revision } : { type: "window.open", documentId: resolution.id, minutes: 30 },
  );
  for (const [n, code] of ["ALD", "BAS"].entries()) {
    const phone = await browser.newContext();
    const tab = await phone.newPage();
    await tab.goto(`${PUBLIC}/delegate`);
    await tab.getByLabel("Access code").fill(demo().delegations.find((d) => d.code === code)!.accessCode);
    await tab.getByRole("button", { name: "Sign in" }).click();
    await expect(tab.getByRole("button", { name: "Sign out" })).toBeVisible();
    const sent = await tab.request.post(`${PUBLIC}/api/delegate/amendments`, {
      headers: { origin: PUBLIC },
      data: {
        requestKey: `00000000-0000-4000-9000-00000000000${n}`,
        documentId: resolution.id,
        baseVersion: detail.versions.length,
        operation: "replace",
        clauseId: detail.content.operative[1].id,
        range: null,
        position: null,
        proposedText: n ? "Invites operators to publish nothing." : "Decides that operators shall publish everything.",
        justification: "For the committee.",
      },
    });
    expect(sent.ok(), await sent.text()).toBe(true);
    // Nothing about assistance reaches the public side.
    for (const path of ["/api/eb/ai", `/api/eb/ai/suggestions?documentId=${resolution.id}`]) expect((await tab.request.get(PUBLIC + path)).status()).toBe(404);
    await phone.close();
  }

  await page.goto("/amendments");
  await page.getByRole("group", { name: "Resolution" }).getByRole("button", { name: resolution.reference, exact: true }).click();
  const section = page.getByRole("region", { name: resolution.reference });
  await section.getByRole("button", { name: "Compare overlapping proposals" }).click();
  await expect(section.getByText("May conflict.").first()).toBeVisible();
  await expect(section.getByText("Possible substantive difference.").first()).toBeVisible();
  const ask = section.getByRole("button", { name: /technical or substantive/ });
  await ask.first().click();
  await expect(section.getByText("May be substantive: review it.")).toBeVisible();
  await page.screenshot({ path: "test-results/screens/amendments-ai-1440x900.png", fullPage: true });

  // The laptop goes away: the request waits and the Board's work goes on.
  await stopModel();
  // Technical or substantive is answered by rule here, so a summary is what has to wait.
  await page.goto("/settings");
  await ai.getByLabel("Amendment: summary", { exact: true }).check();
  await ai.getByRole("button", { name: "Save AI settings" }).click();
  await page.goto("/amendments");
  await page.getByRole("group", { name: "Resolution" }).getByRole("button", { name: resolution.reference, exact: true }).click();
  await section.getByRole("button", { name: /^Amendment 2/ }).click();
  const summarise = section.getByRole("button", { name: "Summarise the amendment" });
  if (await summarise.isVisible()) await summarise.click();
  await expect(section.getByText(/waiting\. Ollama could not be reached/)).toBeVisible();
  await section.getByRole("button", { name: "Admit" }).first().click();
  await expect(section.getByRole("region", { name: "Consideration queue" }).getByRole("button", { name: /^1\s*Amendment/ })).toBeVisible();
  await page.goto("/settings");
  await expect(ai.getByTestId("ai-health")).toContainText("Unreachable");
  // The Board's page scrolls inside itself, so a tall window is needed to see the whole panel.
  await page.setViewportSize({ width: 1440, height: 2000 });
  await ai.screenshot({ path: "test-results/screens/settings-ai.png" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // It comes back.
  await startModel();
  await ai.getByRole("button", { name: "Test the connection" }).click();
  await expect(ai.getByTestId("ai-counts")).toContainText("0 running, 0 waiting");

  await ai.getByRole("button", { name: "Suspend AI now" }).click();
  await expect(ai.getByTestId("ai-health")).toContainText("Suspended");
  expect(errors).toEqual([]);

  // Leave things as they were found.
  await ai.getByRole("button", { name: "Resume AI assistance" }).click();
  for (const name of ["Reading ambiguous lines in a draft", "Proposals that may be equivalent", "Explaining conflicts between proposals", "Technical or substantive"])
    await ai.getByLabel(name, { exact: true }).uncheck();
  await ai.getByRole("button", { name: "Save AI settings" }).click();
  for (const control of ["amendments", "portal"]) {
    const { controls } = await (await page.request.get("/api/eb/portal")).json();
    await post(page, "/api/eb/portal", { type: "control", control, open: false, expectedRevision: controls.revision });
  }
});
