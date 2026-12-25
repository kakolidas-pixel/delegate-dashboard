import { hashPassword, newAccessCode, newToken, sha256 } from "../auth/crypto";
import { recordAudit } from "../audit";
import type { Db } from "./client";
import { agenda, committee, delegation, displayDevice, ebUser, session, systemSettings } from "./schema";

// Invented states. None is a real country or a real conference allocation.
export const DEMO_DELEGATIONS: [code: string, name: string][] = [
  ["ALD", "Aldmere"], ["ARV", "Arvenia"], ["BAS", "Basmora"], ["BEL", "Belcarra"], ["BRI", "Brisova"],
  ["CAL", "Calvora"], ["CAS", "Castellan Isles"], ["COR", "Corvath"], ["DAL", "Dalmar"], ["DOR", "Dorvenne"],
  ["ELS", "Elsinar"], ["EST", "Estrava"], ["FAL", "Falmouth Reach"], ["FER", "Ferrovia"], ["GAL", "Galdora"],
  ["HAL", "Halvard"], ["ILL", "Illyra"], ["ISK", "Iskavia"], ["JOR", "Jorvik Union"], ["KAR", "Karsova"],
  ["KES", "Kestria"], ["LOR", "Lorvale"], ["LUM", "Lumeria"], ["MAR", "Maravel"], ["MER", "Meridia"],
  ["NAL", "Nalvera"], ["NOV", "Novaria"], ["OST", "Ostrelle"], ["PEL", "Pelagia"], ["QUE", "Quessant"],
  ["RAV", "Ravenmark"], ["ROS", "Rosmarin"], ["SAB", "Sabrenne"], ["SEL", "Selvaria"], ["SOL", "Solvenna"],
  ["TAL", "Talmora"], ["TOR", "Torvald"], ["UMB", "Umbria Nova"], ["VAL", "Valdoria"], ["VEL", "Velasca"],
  ["WES", "Westmarch Federation"], ["ZEN", "Zenobia"],
];

export type DemoCredentials = {
  warning: string;
  eb: { username: string; password: string }[];
  delegations: { code: string; accessCode: string }[];
  display: { name: string; key: string };
};

/** Seeds an empty database with demonstration records and returns freshly generated credentials. */
export function seedDemo(db: Db): DemoCredentials {
  if (db.select().from(committee).get()) throw new Error("The database already holds a committee. Seeding refused.");

  const eb = [
    { username: "chair.demo", displayName: "Demo Chair", password: newToken().slice(0, 20) },
    { username: "vicechair.demo", displayName: "Demo Vice-Chair", password: newToken().slice(0, 20) },
  ];
  const delegations = DEMO_DELEGATIONS.map(([code, name]) => ({ code, name, accessCode: newAccessCode() }));
  const display = { name: "Demo display", key: newAccessCode() };

  db.transaction((tx) => {
    const { id: committeeId } = tx
      .insert(committee)
      .values({
        conference: "CISMUN XIII",
        name: "Disarmament and International Security Committee",
        abbreviation: "DISEC",
        isDemo: true,
      })
      .returning()
      .get();
    const [first] = tx
      .insert(agenda)
      .values([
        { committeeId, code: "A", position: 1, title: "Commercial space satellites and dual-use governance" },
        { committeeId, code: "B", position: 2, title: "Regulation of artificial intelligence in modern conflict" },
      ])
      .returning()
      .all();
    tx.insert(session).values({ committeeId, agendaId: first!.id, number: 1 }).run();
    tx.insert(delegation)
      .values(delegations.map((d) => ({ committeeId, code: d.code, name: d.name, fullName: d.name, accessCodeHash: sha256(d.accessCode) })))
      .run();
    tx.insert(ebUser)
      .values(eb.map((u) => ({ username: u.username, displayName: u.displayName, passwordHash: hashPassword(u.password) })))
      .run();
    tx.insert(displayDevice).values({ name: display.name, keyHash: sha256(display.key) }).run();
    tx.insert(systemSettings)
      .values([
        { key: "speaking.opening_seconds", value: JSON.stringify(90) },
        { key: "ai.enabled", value: JSON.stringify(false) },
      ])
      .run();
    recordAudit(tx, { actorKind: "system", actorLabel: "Seed script", action: "system.demo_seeded" });
  });

  return {
    warning: "DEMONSTRATION CREDENTIALS. Not for use at the conference.",
    eb: eb.map(({ username, password }) => ({ username, password })),
    delegations: delegations.map(({ code, accessCode }) => ({ code, accessCode })),
    display,
  };
}
