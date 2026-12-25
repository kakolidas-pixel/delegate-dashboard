/**
 * A full set of invented trial data, for trying every screen by hand. It writes
 * only to a database under a "trial" folder and refuses to run over anything else.
 *
 *   DATABASE_PATH=./data/trial/secretariat.db npx tsx scripts/seed-trial.ts
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { loadEnvFile } from "node:process";
import { eq } from "drizzle-orm";
import type { AmendmentSubmission } from "../src/lib/amendment";
import { PublicationCommand } from "../src/lib/crisis/publication";
import { hashPassword, newToken } from "../src/server/auth/crypto";
import { delegateCommand, delegateDesk } from "../src/server/crisis/documents";
import { activate, control } from "../src/server/crisis/instance";
import { publicationCommand, publicationDesk } from "../src/server/crisis/publication";
import { createScenario, duplicateScenario, importNational, putScenarioItem, scenarioOf, updateScenario, type ItemInput } from "../src/server/crisis/scenarios";
import { validateScenario } from "../src/server/crisis/scenario-validate";
import { getDb, migrateDatabase } from "../src/server/db/client";
import { crisisInstance } from "../src/server/db/crisis-schema";
import { delegation, ebUser } from "../src/server/db/schema";
import { seedDemo } from "../src/server/db/seed";
import { runWorker } from "../src/server/documents/queue";
import { claimNext, executeDocument, finishExtraction, getDocument, submitDocument } from "../src/server/documents/service";
import { executeAmendment } from "../src/server/legislation/board";
import { submitAmendment } from "../src/server/portal/amendments";
import { executePortal, readControls } from "../src/server/portal/controls";
import { execute, getSnapshot } from "../src/server/proceedings";
import { DRAFT, textPdf, type FixtureLine } from "../tests/fixtures/pdf";

try {
  loadEnvFile(".env");
} catch {}

const path = resolve(process.env.DATABASE_PATH ?? "");
if (!path.split(sep).includes("trial")) {
  console.error("Set DATABASE_PATH to a file inside a 'trial' folder. Nothing was written.");
  process.exit(1);
}
process.env.DOCUMENTS_PATH ??= join(dirname(path), "documents");

const db = getDb();
migrateDatabase(db);
const credentials = seedDemo(db);

// Two further chairs, to show the accounts are not limited to a pair.
for (const [username, displayName] of [["chair.third", "Third Chair"], ["chair.fourth", "Fourth Chair"]] as const) {
  const password = newToken().slice(0, 20);
  db.insert(ebUser).values({ username, displayName, passwordHash: hashPassword(password) }).run();
  credentials.eb.push({ username, password });
}

const member = db.select().from(ebUser).get()!;
const chair = { id: member.id, name: member.displayName };
const who = (code: string) => db.select().from(delegation).where(eq(delegation.code, code)).get()!;
const run = (command: Parameters<typeof execute>[3]) => execute(db, chair, getSnapshot(db).revision, command);

/* ---- Committee ---- */

run({ type: "session.open" });
run({ type: "stage.move", to: "roll_call" });
for (const d of getSnapshot(db).delegations) {
  const { code } = db.select().from(delegation).where(eq(delegation.id, d.id)).get()!;
  const status = ["VEL", "WES", "ZEN"].includes(code) ? "absent" : ["ARV", "EST"].includes(code) ? "present_voting" : "present";
  run({ type: "attendance.mark", delegationId: d.id, status });
}
run({ type: "stage.move", to: "opening_speeches" });
for (let i = 0; i < 4; i++) {
  run({ type: "queue.recognize", queue: "opening" });
  run({ type: "timer.start", target: "floor" });
  run({ type: "timer.end", target: "floor" });
}
run({ type: "stage.move", to: "floor" });
run({ type: "motion.propose", motion: "moderated", proposerId: who("BAS").id, topic: "Registration of dual-use satellites", totalSeconds: 600, speakerSeconds: 60 });
run({ type: "stage.move", to: "lobbying" });

async function register(file: Buffer, name: string, approve: boolean) {
  const id = submitDocument(db, chair, { name, type: "application/pdf", data: file }, 1);
  const samples = join(dirname(path), "samples");
  mkdirSync(samples, { recursive: true });
  writeFileSync(join(samples, name), file);
  claimNext(db);
  finishExtraction(db, id, await runWorker(join(samples, name)));
  if (approve) executeDocument(db, chair, id, { type: "approve", confirmed: true, expectedRevision: getDocument(db, id).revision });
  return id;
}

const second: FixtureLine[][] = [
  [
    { text: "Orbital debris and the duty to notify", size: 20 },
    "Committee: Disarmament and International Security Committee",
    "Main submitter: Galdora",
    "Co-submitters: Halvard",
    "Signatories: Aldmere, Arvenia, Basmora, Belcarra, Brisova, Calvora, Corvath,",
    { text: "Dalmar, Dorvenne, Elsinar, Estrava, Ferrovia, Illyra, Iskavia", x: 90 },
    "",
    "The General Assembly,",
    "",
    "Concerned by the growth of debris in low orbit,",
    "",
    "1. Urges operators to publish plans for disposal;",
    "2. Recommends that Member States consult before any manoeuvre;",
    "3. Decides to remain seized of the matter.",
  ],
];
const resolution = await register(textPdf(DRAFT), "draft-satellites.pdf", true);
await register(textPdf(second), "draft-debris-awaiting-check.pdf", false);

run({ type: "debate.open", documentId: resolution });
for (const step of ["introduction", "presentation", "main_speech", "co_speeches", "for_against", "window"] as const) run({ type: "debate.step", step });

for (const control_ of ["portal", "submissions", "amendments", "ballot"] as const)
  executePortal(db, chair, { type: "control", control: control_, open: true, expectedRevision: readControls(db).revision });
executeAmendment(db, chair, { type: "window.open", documentId: resolution, minutes: 240 });

const content = getDocument(db, resolution).versions.at(-1)!.content;
const clause = (n: number) => content.operative[n]!.id;
function amend(code: string, change: Partial<AmendmentSubmission>) {
  const d = who(code);
  return submitAmendment(db, { id: d.id, name: d.name }, {
    requestKey: randomUUID(),
    documentId: resolution,
    baseVersion: 1,
    operation: "replace",
    clauseId: clause(3),
    range: null,
    position: null,
    proposedText: "Decides to review the matter at its next session.",
    justification: "Trial proposal: a fixed review keeps the matter alive.",
    ...change,
  });
}
const proposals = [
  amend("CAL", {}),
  amend("COR", {}),
  amend("DAL", { proposedText: "Decides to close the matter.", justification: "Trial proposal: conflicts with the review proposals." }),
  amend("ELS", { clauseId: clause(0), proposedText: "Requires Member States to notify the Register of every commercial satellite capable of military use;", justification: "Trial proposal: turns an invitation into an obligation." }),
  amend("FER", { clauseId: clause(0), proposedText: "Invites Member States not to notify the Register of any commercial satellite;", justification: "Trial proposal: adds a negation." }),
  amend("GAL", { operation: "delete", clauseId: clause(2), proposedText: "", justification: "Trial proposal: annual reporting duplicates other work." }),
  amend("HAL", { operation: "insert", position: "after", clauseId: clause(2), proposedText: "Encourages regional consultations on the state of notification;", justification: "Trial proposal: adds a new clause." }),
];
for (const amendmentId of proposals.slice(0, 2)) executeAmendment(db, chair, { type: "admit", amendmentId, expectedRevision: 1 });

/* ---- Crisis ---- */

const open = { audience: "public", level: "full" };
const all = { audience: "all", level: "full" };
const scenario = createScenario(db, chair, "Trial: The Strait Incident (synthetic)", "Invented states and waters. For trying the software only.");
const revision = () => scenarioOf(db, scenario)!.revision;
const put = (item: ItemInput) => putScenarioItem(db, chair, scenario, revision(), item);
const start = Date.UTC(2040, 2, 1, 6);

updateScenario(db, chair, scenario, revision(), {
  config: { simulationStart: start, clockRate: 4, internet: "permitted" },
  narrative: {
    reality: "Trial text. The survey vessel lost power on its own; nobody interfered with it.",
    publicAccount: "Trial text. A survey vessel is adrift in the strait and its cause is disputed.",
    nationalKnowledge: "",
    undisclosed: "Trial text. A relay satellite was already degraded before the incident.",
    threads: [{ title: "The adrift vessel", premise: "Who helps, and on whose terms?", branches: [{ title: "Joint recovery", when: "Two or more states coordinate", then: "Tension falls", eventIds: [] }] }],
  },
});

const place = (name: string, coordinates: [number, number], layer = "military") => {
  const id = randomUUID();
  put({ id, kind: "geo_feature", data: { name, geometry: { type: "Point", coordinates }, level: "local", layer }, disclosure: [open] });
  return id;
};
const strait = place("Trial Strait", [-30, 0], "territorial");
const port = place("Port Fixture Anchorage", [-28.4, -2.2], "infrastructure");
const station = place("Northern Listening Point", [-31.6, 2.4], "intelligence");
put({ kind: "geo_feature", data: { name: "Declared safety zone", geometry: { type: "Polygon", coordinates: [[[-31, -1], [-29, -1], [-29, 1], [-31, 1], [-31, -1]]] }, level: "simulation", layer: "military", form: "area" }, disclosure: [open] });

// Two states take the fuller example packages; six more get a compact set.
for (const [code, file] of [["ALD", "synthetic-maritime.json"], ["ARV", "synthetic-continental.json"]] as const)
  importNational(db, chair, scenario, revision(), who(code).id, JSON.parse(readFileSync(join("docs/examples", file), "utf8")));
for (const [i, code] of ["BAS", "BEL", "BRI", "CAL", "COR", "DAL"].entries()) {
  const d = who(code);
  const own = { delegationId: d.id };
  put({ ...own, kind: "national_profile", data: { name: d.name, officialName: `Republic of ${d.name}`, government: "Invented government, for testing.", briefing: `Trial briefing for ${d.name}. Shipping through the strait matters to your economy.` } });
  const formation = randomUUID();
  put({ ...own, id: formation, kind: "formation", data: { name: `${d.name} Patrol Group`, echelon: "Flotilla", type: "flotilla", readiness: "ready", locationId: port } });
  put({ ...own, kind: "equipment", data: { name: "Patrol vessel", category: "Vessel", quantity: 3 + i, allocations: [{ formationId: formation, quantity: 2 }] } });
}
for (const [i, code] of ["ALD", "ARV", "BAS", "BEL", "BRI", "CAL", "COR", "DAL"].entries()) {
  const d = who(code);
  put({ kind: "economy", delegationId: d.id, data: { name: d.name, gdp: (80 + i * 35) * 1e9, treasury: (4 + i) * 1e9, inflation: 2 + i, economicStability: 75 - i * 4, energySecurity: 60 + i * 3, supplyChainIntegrity: 70 - i * 2 } });
  put({ kind: "domestic", delegationId: d.id, data: { name: d.name, publicConfidence: 68 - i * 3, politicalStability: 72 - i * 2, internalSecurity: 80 - i, civilianResilience: 65 + i } });
}
put({ kind: "space_asset", delegationId: who("ARV").id, data: { name: "Trial Relay", orbit: "GEO", mission: "communications", condition: "degraded", services: [{ name: "Maritime relay", availability: "degraded" }] } });
put({ kind: "cyber_system", delegationId: who("ALD").id, data: { name: "Harbour traffic system", sector: "transport", availability: 55, integrity: 90, resilience: 60, status: "disrupted", locationIds: [port] } });
put({ kind: "intelligence", data: { title: "Vessel sighting", source: "Synthetic coastal observer", reportedAt: start, confidence: "moderate", verification: "unverified", body: "Invented: a survey vessel was seen without way on near the strait.", locationIds: [strait] }, disclosure: [all] });
put({ kind: "intelligence", data: { title: "Intercepted distress relay", source: "Synthetic listening post", reportedAt: start + 3_600_000, confidence: "high", verification: "corroborated", body: "Invented: the vessel reported a power failure to its operator.", locationIds: [station], boardNote: "True within the story." }, disclosure: [{ audience: "selected", delegations: [who("ALD").id, who("ARV").id], level: "full" }, { audience: "selected", delegations: [who("BAS").id], level: "redacted", shown: { title: "A distress report", text: "[redacted]" } }] });
put({ kind: "external_actor", data: { name: "Strait Shipping Council", category: "international_organisation", body: "An invented body speaking for shipowners." }, disclosure: [open] });
put({ kind: "development", data: { title: "Insurers raise strait premiums", category: "domestic", body: "Invented development.", datedAt: start, locationIds: [strait] }, disclosure: [open] });
const held = randomUUID();
put({ id: held, kind: "publication", data: { title: "Salvage tug dispatched", body: "Invented report, held until its event.", locationIds: [port], category: "news" }, disclosure: [open] });
put({ kind: "event", data: { title: "Tug leaves port", trigger: { type: "simulation_time", at: start + 6 * 3_600_000 }, releaseIds: [held] } });
put({ kind: "event", data: { title: "A second vessel appears", trigger: { type: "conditional", condition: "Any delegation sends a naval directive" } } });
put({ kind: "event", data: { title: "Weather worsens", trigger: { type: "manual" } } });

const check = validateScenario(db, scenario);
if (check.errors.length) throw new Error(check.errors.map((e) => e.message).join("; "));
duplicateScenario(db, chair, scenario, "Trial copy: edit and rehearse this one");

const instanceId = activate(db, chair, { scenarioId: scenario, mode: "live", simulationStart: start });
const instance = () => db.select().from(crisisInstance).where(eq(crisisInstance.id, instanceId)).get()!;
for (const channel of ["delegate_access", "directive", "communique", "press_release", "signature", "intelligence_sharing"] as const)
  control(db, chair, { type: "channel.open", instanceId, expectedRevision: instance().revision, channel, ...(channel !== "delegate_access" && { minutes: 12 * 60 }) });
control(db, chair, { type: "clock.start", instanceId, expectedRevision: instance().revision });

function publish(title: string, data: object) {
  const pub = (command: object) => publicationCommand(db, chair, instanceId, PublicationCommand.parse(command));
  const packageId = pub({ type: "package.create", title }).packageId!;
  const pack = () => publicationDesk(db)!.packages.find((p) => p.id === packageId)!;
  pub({ type: "item.save", packageId, expectedRevision: pack().revision, kind: "publication", data: { title, locationIds: [strait], datedAt: start, ...data }, disclosure: [open] });
  const v = pack().validation!;
  pub({ type: "package.publish", packageId, expectedRevision: pack().revision, fingerprint: v.fingerprint, acknowledged: v.warnings });
}
publish("Survey vessel adrift in Trial Strait", { body: "Invented news. The cause is disputed.", byline: "Fixture News Agency", category: "news", spotlight: true, standfirst: "A survey vessel is without power in busy waters.", marquee: "Vessel adrift in Trial Strait", breaking: true });
publish("Notice to mariners", { body: "Invented bulletin. Keep two miles clear.", category: "bulletin", marquee: "Mariners told to keep clear" });
publish("Arvenia denies interference", { body: "Invented claim.", byline: "Arvenian ministry (fictional)", category: "claim" });

/* Delegate documents */
const para = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
function send(code: string, documentType: "directive" | "communique" | "press_release" | "agreement", title: string, body: string, extra: object = {}, finish: "submit" | "open" | "draft" = "submit") {
  const d = who(code);
  const author = { id: d.id, name: d.name };
  const { documentId } = delegateCommand(db, author, { type: "create", documentType });
  const row = () => delegateDesk(db, author).documents.find((x) => x.id === documentId)!;
  delegateCommand(db, author, { type: "save", documentId: documentId!, revision: row().revision, content: { title, body: para(body) as never, attribution: "attributed", pseudonym: "", partyIds: [], actorIds: [], addressee: "", locationIds: [], attachmentIds: [], ...extra } });
  if (finish !== "draft") delegateCommand(db, author, { type: finish, documentId: documentId!, revision: row().revision });
}
send("ALD", "directive", "Escort the salvage effort", "Trial directive: send two patrol vessels to stand by the adrift ship.", { locationIds: [strait] });
send("ARV", "directive", "Restore the maritime relay", "Trial directive: move traffic to a reserve channel and report within a day.");
send("BAS", "directive", "Protect national shipping", "Trial directive: advise flagged vessels to hold outside the safety zone.");
send("ARV", "communique", "Offer of assistance", "Trial communiqué to the shipping council offering coordination.", { addressee: "Strait Shipping Council" });
send("BEL", "press_release", "Statement on freedom of navigation", "Trial release: all parties should allow safe passage.");
send("ALD", "agreement", "Joint recovery arrangement", "Trial agreement: signatories will coordinate recovery and share reports.", { partyIds: [who("ARV").id, who("BAS").id] }, "open");
send("CAL", "directive", "Unsent draft", "Trial draft left for you to finish.", {}, "draft");

const credentialsPath = resolve(process.env.SEED_CREDENTIALS_PATH ?? ".secrets/trial-credentials.json");
mkdirSync(dirname(credentialsPath), { recursive: true });
// An earlier trial database may still be in use, and these are its only sign-in details.
if (existsSync(credentialsPath)) renameSync(credentialsPath, `${credentialsPath}.${Date.now()}.old`);
writeFileSync(credentialsPath, JSON.stringify(credentials, null, 2), { mode: 0o600 });
console.log(`Trial data written to ${path}\nSign-in details are in ${credentialsPath}`);
db.$client.close();
process.exit(0);
