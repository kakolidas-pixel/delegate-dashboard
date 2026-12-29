/**
 * The public-data projection: committee record in, public scene out. Pure, so the
 * server builds what the wall receives and the Board's browser builds its private
 * preview with the same rules, without telling the server anything.
 *
 * Every output is assembled field by field. Never spread a record into a scene.
 */
import { queueInUse, tallyMembers } from "../procedure/engine";
import type { Timer } from "../procedure/timer";
import { formatClock } from "../time";
import { isPresent, MOTION_LABELS, MOTION_SHORT, STAGE_LABELS, type Attendance, type Entry, type Motion, type Proceedings } from "../procedure/types";
import type { PublicLegislation } from "@/server/legislation/floor";
import type { PublicVotes } from "@/server/voting/public";
import { sample } from "./fixtures";
import { INTERNET_POLICIES, PublicScene, SceneContent, type Clock, type InternetPolicy, type SceneId, type SceneRequest, type Who } from "./scenes";

/** The slice of the Board's snapshot that scenes are drawn from. The snapshot satisfies it as it stands. */
export type Facts = {
  committee: { conference: string; name: string; abbreviation: string; status: string };
  agendas: { id: number; code: string; title: string }[];
  session: { id: number; number: number; status: "scheduled" | "open" | "suspended" | "adjourned"; agendaId: number | null } | null;
  delegations: { id: number; code: string; name: string; fullName: string; voting: boolean; removed: boolean; attendance: Attendance }[];
  proceedings: Proceedings;
  /** Verified drafts only. A draft under verification is not a fact the wall can be built from. */
  documents: { id: number; reference: string; title: string; main: number[]; co: number[] }[];
  /** Amendment business as far as it is public. */
  legislation: PublicLegislation;
  /** The question of a vote in hand, and confirmed results. Never ballots or running totals. */
  votes: PublicVotes;
};
/** Public notices the Board has set, and the address delegates use. */
export type Settings = { internetPolicy: InternetPolicy; portalUrl?: string | null };

const clockOf = (t: Timer | null): Clock | null =>
  t && { durationMs: t.durationMs, extensionMs: t.extensionMs, spentMs: t.spentMs, startedAt: t.startedAt, status: t.status };

function people(facts: Facts) {
  const byId = new Map(facts.delegations.map((d) => [d.id, d]));
  return (id: number | null | undefined, posture?: Who["posture"]): Who | null => {
    const d = id == null ? undefined : byId.get(id);
    if (!d) return null;
    return {
      code: d.code,
      name: d.name,
      fullName: d.fullName,
      posture: posture ?? (!isPresent(d.attendance) ? "absent" : d.attendance === "present_voting" ? "voting" : "present"),
    };
  };
}

// The first waiting motion is the one to be voted next.
const pendingMotion = (p: Proceedings, status: Motion["status"]) => p.motions.find((m) => m.status === status);
export const decidedMotions = (p: Proceedings) => p.motions.filter((m) => m.status === "passed" || m.status === "failed" || m.status === "consensus");

/** The times a waiting motion proposes, as the room reads them. */
const timesOf = (m: Motion) =>
  m.type === "moderated"
    ? `${formatClock(m.totalSeconds)}, ${m.speakerSeconds}s each`
    : m.type === "unmoderated" || m.type === "lobbying"
      ? formatClock(m.totalSeconds)
      : m.type === "round_robin"
        ? `${m.speakerSeconds}s each`
        : "";

const speaking = (t: Timer | null) => !!t && (t.status === "running" || t.status === "paused");
const asideIsQuestion = (p: Proceedings) => !!p.aside && ["poi", "question", "answer", "followup", "contention"].includes(p.aside.kind);

/**
 * The automatic triggers, in order of precedence. This reads procedural state and
 * nothing else: documents under review, correspondence and analysis are not among
 * the facts, so they cannot put anything on the wall. Never returns a scene that
 * publishes a result or needs sample content.
 */
export function autoScene(facts: Facts): SceneId {
  const session = facts.session;
  const p = facts.proceedings;
  if (session?.status === "suspended") return "intermission";
  if (session?.status === "adjourned") return "adjournment";
  if (!session || session.status !== "open") return "opening";

  const amendment = facts.legislation.presented;
  if (pendingMotion(p, "voting") || amendment?.vote || facts.votes.open?.category === "resolution") return "voting";
  if (asideIsQuestion(p) || p.floor?.kind === "questions") return "questions";
  if (pendingMotion(p, "proposed") && !speaking(p.floor)) return "motion";

  switch (p.stage) {
    case "roll_call":
    case "opening_speeches":
    case "moderated":
    case "unmoderated":
    case "round_robin":
    case "lobbying":
      return p.stage;
    case "formal_debate":
    case "amendments": {
      if (p.stage === "amendments" && amendment) return p.floor && p.floor.status !== "ended" && p.floor.kind.startsWith("amendment_") ? "amendment_speech" : "amendment";
      if (p.floor?.kind === "main_submitter") return "main_submitter";
      if (p.floor?.kind === "co_submitter") return "co_submitters";
      // A custom or yielded clock is shown as a speech, whatever the stage.
      if (p.floor?.kind === "custom" || p.floor?.kind === "yield") return "opening_speeches";
      if (p.stage === "formal_debate" && p.debate) return debateScene(facts, p.debate);
      return "for_against";
    }
    case "voting":
      if (p.debate) return "resolution_intro";
      return "opening";
    default:
      return p.floor && p.floor.status !== "ended" ? "opening_speeches" : "opening";
  }
}

/** The scene for a step of formal debate when nobody's speech decides it. */
function debateScene(facts: Facts, debate: NonNullable<Proceedings["debate"]>): SceneId {
  switch (debate.step) {
    case "presentation":
      return "original_pdf";
    case "for_against":
      return "for_against";
    case "window":
      return facts.legislation.windows.some((w) => w.documentId === debate.documentId && !w.closed) ? "amendment_window" : "resolution_intro";
    case "integrity":
      return facts.legislation.scrapped.some((s) => s.documentId === debate.documentId) ? "scrapped" : "resolution_intro";
    // What became of it is published only when the Board takes the result.
    case "disposition":
      return "opening";
    default:
      return "resolution_intro";
  }
}

// Named field by field, like everything else that reaches the wall.
const publicAmendment = (a: NonNullable<PublicLegislation["presented"]>) => ({
  number: a.number,
  by: a.by,
  action: a.action,
  target: a.target,
  originalLabel: a.originalLabel,
  original: a.original,
  proposed: a.proposed,
});

/** The scene's content from the committee record, or null if the record has nothing for it. */
function fromRecord(facts: Facts, settings: Settings, { scene, params }: SceneRequest, now: number): SceneContent | null {
  const p = facts.proceedings;
  const session = facts.session;
  const person = people(facts);
  const floorSpeaker = () => person(p.floor?.delegationId, "floor");
  /** The draft a document scene is about: the one named, or else the one on the floor. */
  const documentId = params.documentId ?? p.debate?.documentId;
  const present = (e: Entry) => person(e.delegationId)?.posture !== "absent";
  const waiting = (queue: keyof Proceedings["queues"], role?: Entry["role"]) =>
    p.queues[queue]
      .filter((e) => e.status === "queued" && (!role || e.role === role) && present(e))
      .flatMap((e) => person(e.delegationId) ?? []);

  const speech = (heading: string, queue: keyof Proceedings["queues"], role?: Entry["role"]) => ({
    heading,
    speaker: floorSpeaker(),
    // A custom time's label is the Board's own note, so it is not published.
    label: p.floor ? (p.floor.kind === "custom" ? "Speaking time" : p.floor.label) : "",
    clock: clockOf(p.floor),
    next: waiting(queue, role).slice(0, 4),
    note: "",
  });

  switch (scene) {
    case "opening":
      return {
        kind: "opening",
        session: session?.number ?? null,
        line: session?.status === "open" && !["opening", "not_opened"].includes(p.stage) ? STAGE_LABELS[p.stage] : "",
      };
    case "roll_call": {
      if (session?.status !== "open") return null;
      const roster = facts.delegations.filter((d) => !d.removed);
      const counts = tallyMembers(roster);
      return {
        kind: "roll_call",
        members: roster.map((d) => person(d.id)!),
        present: counts.votingPresent,
        quorumNeeded: counts.quorumNeeded,
        quorum: counts.quorum,
        registered: counts.registered,
      };
    }
    case "opening_speeches": {
      const inStage = p.stage === "opening_speeches";
      if (!inStage && !(p.floor && p.floor.status !== "ended")) return null;
      return { kind: "opening_speeches", ...speech(inStage ? "Opening speeches" : STAGE_LABELS[p.stage], queueInUse(p) ?? "opening") };
    }
    case "motion": {
      const m = pendingMotion(p, "proposed");
      if (!m) return null;
      const timed = m.type === "moderated" || m.type === "unmoderated" || m.type === "lobbying";
      return {
        kind: "motion",
        id: m.id,
        waiting: p.motions
          .filter((x) => x.status === "proposed" && x.id !== m.id)
          .map((x) => ({ id: x.id, title: MOTION_SHORT[x.type], by: person(x.proposerId)?.name ?? "", times: timesOf(x) })),
        title: MOTION_LABELS[m.type],
        topic: m.topic,
        proposer: person(m.proposerId)!,
        totalSeconds: timed ? m.totalSeconds : null,
        speakerSeconds: m.type === "moderated" || m.type === "round_robin" ? m.speakerSeconds : null,
        requirement: "Simple majority of voting delegations present. No abstentions.",
      };
    }
    case "moderated":
      if (p.stage !== "moderated") return null;
      return { kind: "moderated", topic: p.consultation?.topic ?? "", total: clockOf(p.block), ...speech("Moderated caucus", "consultation") };
    case "unmoderated":
      if (p.stage !== "unmoderated" || !p.block) return null;
      return {
        kind: "unmoderated",
        topic: p.consultation?.topic ?? "",
        total: clockOf(p.block)!,
      };
    case "round_robin": {
      if (p.stage !== "round_robin") return null;
      const current = p.queues.consultation.find((e) => e.status === "current");
      return {
        kind: "round_robin",
        topic: p.consultation?.topic ?? "",
        current: person(current?.delegationId, "floor"),
        clock: clockOf(p.floor),
        queue: p.queues.consultation
          .filter((e) => e.status !== "removed" && e.status !== "skipped")
          .flatMap((e) => {
            const w = person(e.delegationId, e.status === "current" ? "floor" : undefined);
            return w ? [{ ...w, spoken: e.status === "spoken" }] : [];
          }),
      };
    }
    case "lobbying": {
      // A consultation may have set lobbying aside; its clock waits in the frame.
      const block = p.stage === "lobbying" ? p.block : p.interrupted?.stage === "lobbying" ? p.interrupted.block : null;
      if (!block) return null;
      return {
        kind: "lobbying",
        total: clockOf(block)!,
        internet: settings.internetPolicy === "unstated" ? "" : INTERNET_POLICIES[settings.internetPolicy],
        submissions: "Hand draft resolutions to the Executive Board",
      };
    }
    case "main_submitter":
      if (p.floor?.kind !== "main_submitter") return null;
      return { kind: "main_submitter", ...speech("Main submitter", "debate", "co_submitter") };
    case "co_submitters":
      if (p.floor?.kind !== "co_submitter") return null;
      return { kind: "co_submitters", ...speech("Co-submitters", "debate", "co_submitter") };
    case "for_against": {
      if (p.stage !== "formal_debate" && p.stage !== "amendments") return null;
      const current = p.queues.debate.find((e) => e.status === "current");
      const side = current?.role === "for" || current?.role === "against" ? current.role : null;
      return {
        kind: "for_against",
        speaker: side ? person(current!.delegationId, "floor") : null,
        side,
        clock: side ? clockOf(p.floor) : null,
        for: waiting("debate", "for"),
        against: waiting("debate", "against"),
      };
    }
    case "questions": {
      if (!asideIsQuestion(p) && p.floor?.kind !== "questions") return null;
      const aside = asideIsQuestion(p) ? p.aside! : null;
      // An answer clock names the delegation answering; otherwise the aside names who asks.
      const answering = aside?.kind === "answer";
      return {
        kind: "questions",
        label: aside?.label ?? p.floor!.label,
        questioner: aside && !answering ? person(aside.delegationId) : null,
        respondent: answering ? person(aside!.delegationId, "floor") : floorSpeaker(),
        clock: clockOf(aside ?? p.floor),
      };
    }
    case "voting": {
      const amendment = facts.legislation.presented;
      const final = facts.votes.open;
      if (final?.category === "resolution")
        return {
          kind: "voting",
          others: [],
          question: final.question,
          eligible: final.eligible,
          needed: final.needed,
          majority: final.majority,
          abstentions: "Abstentions permitted unless present and voting.",
          showColumns: true,
          ballots: final.ballots,
        };
      if (amendment?.vote && !pendingMotion(p, "voting"))
        return {
          kind: "voting",
          others: [],
          question: `That amendment ${amendment.number} to ${amendment.reference} be adopted`,
          eligible: amendment.vote.eligible,
          needed: amendment.vote.needed,
          majority: "Simple majority",
          abstentions: "Abstentions permitted unless present and voting.",
          showColumns: false,
        };
      const m = pendingMotion(p, "voting");
      if (!m?.snapshot) return null;
      return {
        kind: "voting",
        others: p.motions.filter((x) => x.status === "proposed").map((x) => MOTION_SHORT[x.type]),
        question: m.topic ? `${MOTION_LABELS[m.type]}: ${m.topic}` : MOTION_LABELS[m.type],
        eligible: m.snapshot.eligible,
        needed: m.snapshot.needed,
        majority: "Simple majority",
        abstentions: "No abstentions",
        showColumns: false,
      };
    }
    case "result": {
      // The Board names the result it is publishing; a later one never replaces it by itself.
      if (params.voteId) {
        const v = facts.votes.decided.find((x) => x.voteId === params.voteId);
        if (!v) return null;
        const { question, outcome, votesFor, votesAgainst, eligible, needed, roll } = v;
        return { kind: "result", question, outcome, votesFor, votesAgainst, eligible, needed, roll };
      }
      if (params.amendmentId) {
        const a = facts.legislation.decided.find((x) => x.amendmentId === params.amendmentId);
        if (!a) return null;
        const { question, outcome, votesFor, votesAgainst, eligible, needed } = a;
        return { kind: "result", question, outcome, votesFor, votesAgainst, eligible, needed, roll: [] };
      }
      const m = decidedMotions(p).find((x) => x.id === params.motionId);
      if (!m) return null;
      return {
        kind: "result",
        question: m.topic ? `${MOTION_LABELS[m.type]}: ${m.topic}` : MOTION_LABELS[m.type],
        outcome: m.status === "passed" ? "The motion carries" : m.status === "failed" ? "The motion fails" : "Adopted by consensus",
        votesFor: m.tally?.votesFor ?? null,
        votesAgainst: m.tally?.votesAgainst ?? null,
        eligible: m.snapshot?.eligible ?? 0,
        needed: m.snapshot?.needed ?? 0,
        roll: [],
      };
    }
    case "announcement":
      return params.text ? { kind: "announcement", headline: params.headline || "Announcement", text: params.text } : null;
    case "intermission":
      return {
        kind: "intermission",
        returnAt: params.returnAt ?? null,
        note: session?.status === "suspended" ? "Proceedings are suspended." : "Intermission.",
      };
    case "adjournment":
      return { kind: "adjournment", session: session?.number ?? null };
    case "resolution_intro": {
      const d = facts.documents.find((x) => x.id === documentId);
      const main = person(d?.main[0]);
      if (!d || !main) return null;
      return { kind: "resolution_intro", title: d.title, documentId: d.reference, main, co: d.co.flatMap((id) => person(id) ?? []) };
    }
    case "original_pdf": {
      const d = facts.documents.find((x) => x.id === documentId);
      if (!d) return null;
      const t = params.clock ? p.floor : null;
      const { page, fit, zoom, x, y, marks, marksUntil } = params;
      return {
        kind: "original_pdf",
        title: d.title,
        documentId: d.reference,
        src: `/api/documents/${d.id}/file`,
        page, fit, zoom, x, y, marks,
        marksUntil: marksUntil ?? null,
        clock: clockOf(t),
        speaker: t ? person(t.delegationId, "floor") : null,
      };
    }
    case "amendment_window": {
      const w = facts.legislation.windows.find((x) => (documentId ? x.documentId === documentId : !x.closed && x.deadline > now));
      if (!w) return null;
      return {
        kind: "amendment_window",
        deadline: w.deadline,
        url: settings.portalUrl ?? null,
        count: w.count,
        internet: settings.internetPolicy === "unstated" ? "" : INTERNET_POLICIES[settings.internetPolicy],
      };
    }
    case "amendment": {
      const a = facts.legislation.presented;
      if (!a) return null;
      return { kind: "amendment", amendment: publicAmendment(a) };
    }
    case "amendment_speech": {
      const a = facts.legislation.presented;
      const speaker = floorSpeaker();
      if (!a || !speaker || !p.floor?.kind.startsWith("amendment_")) return null;
      return { kind: "amendment_speech", amendment: publicAmendment(a), speaker, label: p.floor.label, clock: clockOf(p.floor)! };
    }
    case "scrapped": {
      const s = params.documentId ? facts.legislation.scrapped.find((x) => x.documentId === params.documentId) : facts.legislation.scrapped.at(-1);
      if (!s) return null;
      return {
        kind: "scrapped",
        title: s.title,
        documentId: s.reference,
        affected: s.affected,
        operative: s.operative,
        threshold: s.threshold,
        disposition: "The resolution will not proceed to a final vote.",
        clause: null,
      };
    }
  }
}

export const hasRecord = (facts: Facts, settings: Settings, request: SceneRequest, now: number) => fromRecord(facts, settings, request, now) !== null;

/** Choices that apply to sample content too: which page, and the Board's own wording. */
function sampled(facts: Facts, settings: Settings, { scene, params }: SceneRequest, now: number): SceneContent {
  const content = sample(scene, now);
  // The code on a sample scene still has to work when scanned.
  if (content.kind === "amendment_window") return { ...content, url: settings.portalUrl ?? null };
  if (content.kind === "original_pdf") {
    const t = params.clock ? facts.proceedings.floor : null;
    return { ...content, page: params.page, fit: params.fit, zoom: params.zoom, x: params.x, y: params.y, clock: clockOf(t), speaker: t ? people(facts)(t.delegationId, "floor") : null };
  }
  if (content.kind === "announcement" && params.text) return { ...content, headline: params.headline || content.headline, text: params.text };
  if (content.kind === "intermission" && params.returnAt) return { ...content, returnAt: params.returnAt };
  return content;
}

/**
 * The full public payload for one scene. Sample content appears only when it was
 * asked for; a scene with nothing to show falls back to the holding screen.
 */
export function project(facts: Facts, settings: Settings, request: SceneRequest, now: number): PublicScene {
  const real = request.params.sample ? null : fromRecord(facts, settings, request, now);
  const content = request.params.sample
    ? sampled(facts, settings, request, now)
    : (real ?? fromRecord(facts, settings, { ...request, scene: "opening" }, now)!);
  return publicScene(facts, content, request.params.sample);
}

export function publicScene(facts: Facts, content: SceneContent, isSample = false): PublicScene {
  const { conference, name, abbreviation } = facts.committee;
  const current = facts.agendas.find((a) => a.id === facts.session?.agendaId);
  // Parsing strips anything the schema does not name.
  return PublicScene.parse({
    committee: { conference, name, abbreviation },
    agenda: current ? { code: current.code, title: current.title } : null,
    agendas: facts.agendas.map((a) => ({ code: a.code, title: a.title })),
    sample: isSample,
    content,
  });
}

/** Nothing at all but the fact of the blank: an emergency blank transmits no content. */
export const BLANK: PublicScene = {
  committee: { conference: "", name: "", abbreviation: "" },
  agenda: null,
  agendas: [],
  sample: false,
  content: { kind: "blank" },
};
