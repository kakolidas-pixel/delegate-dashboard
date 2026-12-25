/** What stands between a transcription and its approval. Pure, so the screen and the server agree. */
import { oneThird } from "../majority";
import type { Attendance } from "../procedure/types";
import { walk } from "./tree";
import { PARTY_ROLES, type PartyRole, type Resolution } from "./types";

export type Member = { id: number; name: string; voting: boolean; attendance: Attendance };
/** The latest roll call taken, or null if none has been. */
export type RollCall = { sessionNumber: number; members: Member[] } | null;

export type SignatoryCheck = {
  sessionNumber: number | null;
  present: number;
  needed: number;
  counted: number[];
  excluded: { text: string; reason: string }[];
};

const isHere = (m: Member) => m.voting && (m.attendance === "present" || m.attendance === "present_voting");

/** One third of the voting delegations present at the latest roll call, main submitters and absentees not counted. */
export function checkSignatories(resolution: Resolution, rollCall: RollCall): SignatoryCheck {
  const byId = new Map((rollCall?.members ?? []).map((m) => [m.id, m]));
  const main = new Set(resolution.mainSubmitters.map((p) => p.delegationId));
  const counted = new Set<number>();
  const excluded: SignatoryCheck["excluded"] = [];
  for (const p of resolution.signatories) {
    const m = p.delegationId === null ? undefined : byId.get(p.delegationId);
    const reason = !p.delegationId
      ? "not matched to the roster"
      : main.has(p.delegationId)
        ? "main submitter"
        : counted.has(p.delegationId)
          ? "listed twice"
          : !m
            ? "not on the roster"
            : !m.voting
              ? "observer"
              : !isHere(m)
                ? "not present"
                : null;
    if (reason) excluded.push({ text: p.text, reason });
    else counted.add(p.delegationId!);
  }
  const present = (rollCall?.members ?? []).filter(isHere).length;
  return { sessionNumber: rollCall?.sessionNumber ?? null, present, needed: oneThird(present), counted: [...counted], excluded };
}

export type Problem = { severity: "blocks" | "note"; message: string; clauseId?: string };

export function validateResolution(resolution: Resolution, rollCall: RollCall, options: { checkThreshold: boolean }): { problems: Problem[]; signatories: SignatoryCheck } {
  const problems: Problem[] = [];
  const blocks = (message: string, clauseId?: string) => problems.push({ severity: "blocks", message, clauseId });
  const note = (message: string) => problems.push({ severity: "note", message });

  if (!resolution.title.trim()) blocks("The title is empty.");
  if (!resolution.mainSubmitters.length) blocks("No main submitter.");
  if (resolution.mainSubmitters.length > 1) note("More than one main submitter is listed.");

  const roles = new Map<number, PartyRole[]>();
  for (const role of Object.keys(PARTY_ROLES) as PartyRole[]) {
    const here = new Set<number>();
    for (const p of resolution[role]) {
      if (p.delegationId === null) {
        blocks(`${PARTY_ROLES[role]}: “${p.text}” is not matched to a delegation.`);
        continue;
      }
      if (here.has(p.delegationId)) blocks(`${PARTY_ROLES[role]}: ${p.text} is listed twice.`);
      else roles.set(p.delegationId, [...(roles.get(p.delegationId) ?? []), role]);
      here.add(p.delegationId);
    }
  }
  const nameOf = (id: number) => rollCall?.members.find((m) => m.id === id)?.name ?? "A delegation";
  for (const [id, held] of roles) {
    if (held.includes("mainSubmitters") && held.includes("coSubmitters")) blocks(`${nameOf(id)} is both main submitter and co-submitter.`);
    if (held.includes("mainSubmitters") && held.includes("signatories")) note(`${nameOf(id)} is a main submitter and does not count as a signatory.`);
    if (held.includes("coSubmitters") && held.includes("signatories")) note(`${nameOf(id)} is a co-submitter and also a signatory. It is counted.`);
  }

  if (!resolution.operative.length) blocks("There are no operative clauses.");
  for (const p of walk(resolution)) if (!p.clause.text.trim()) blocks(`${p.path} has no text.`, p.clause.id);

  const signatories = checkSignatories(resolution, rollCall);
  for (const e of signatories.excluded) if (e.reason !== "not matched to the roster" && e.reason !== "main submitter") note(`Signatory ${e.text} is not counted: ${e.reason}.`);
  if (options.checkThreshold) {
    if (!signatories.present) blocks("No roll call has recorded anyone present, so the one-third threshold cannot be checked.");
    else if (signatories.counted.length < signatories.needed)
      blocks(`Signatories: ${signatories.counted.length} count and ${signatories.needed} are needed (one third of ${signatories.present} present).`);
  }
  return { problems, signatories };
}
