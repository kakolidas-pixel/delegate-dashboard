/** What every committee database starts with, demonstration or real. */
import type { Db } from "./client";
import { agenda, committee, session, systemSettings } from "./schema";

export function createCommittee(tx: Pick<Db, "insert">, options: { demo: boolean }): number {
  const { id: committeeId } = tx
    .insert(committee)
    .values({
      conference: "CISMUN XIII",
      name: "Disarmament and International Security Committee",
      abbreviation: "DISEC",
      isDemo: options.demo,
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
  tx.insert(systemSettings)
    .values([
      { key: "speaking.opening_seconds", value: JSON.stringify(90) },
      { key: "ai.enabled", value: JSON.stringify(false) },
    ])
    .run();
  return committeeId;
}
