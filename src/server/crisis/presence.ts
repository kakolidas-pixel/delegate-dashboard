/** Which chair is looking at which file. Held in memory, advisory only: it locks nothing. */
export type Presence = { memberId: number; name: string; caseId: string | null; editing: boolean };

const FRESH_MS = 15_000;
const holder = globalThis as unknown as { secretariatPresence?: Map<number, Presence & { at: number }> };
const seen = (holder.secretariatPresence ??= new Map());

export function markPresent(who: Presence, now = Date.now()) {
  seen.set(who.memberId, { ...who, at: now });
}

export function presentNow(now = Date.now()): Presence[] {
  for (const [id, p] of seen) if (now - p.at > FRESH_MS) seen.delete(id);
  return [...seen.values()].map(({ memberId, name, caseId, editing }) => ({ memberId, name, caseId, editing }));
}
