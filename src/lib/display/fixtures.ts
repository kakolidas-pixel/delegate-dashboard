/**
 * SAMPLE CONTENT. Invented delegations, an invented resolution and invented
 * figures, for scenes the application cannot yet fill from the committee record.
 * The wall labels every scene drawn from here.
 */
import { specialMajority, oneThird } from "../majority";
import type { AmendmentView, Clock, SceneContent, SceneId, Who } from "./scenes";

export const SAMPLE_PDF = "/fixtures/sample-resolution.pdf";
export const SAMPLE_PDF_PAGES = 3;

const who = (code: string, name: string, posture: Who["posture"] = "present"): Who => ({ code, name, fullName: name, posture });
const ALD = who("ALD", "Aldmere");
const BAS = who("BAS", "Basmora");
const CAS = who("CAS", "Castellan Isles");
const DOR = who("DOR", "Dorvenne");
const WES = who("WES", "Westmarch Federation");
const speaking = (w: Who): Who => ({ ...w, posture: "floor" });

const held = (seconds: number, spent = 0): Clock => ({ durationMs: seconds * 1000, extensionMs: 0, spentMs: spent * 1000, startedAt: null, status: "ready" });

const TITLE = "Transparency of dual-use satellites";
const DOC = "DISEC/1/1";
const AMENDMENT: AmendmentView = {
  number: "A-04",
  by: CAS,
  action: "Replace",
  target: "Operative clause 1",
  originalLabel: "Now reads",
  original: "Invites Member States to notify the Register of any commercial satellite capable of military use;",
  proposed: "Requests Member States to notify the Register, within thirty days of launch, of any commercial satellite capable of military use;",
};

/** `now` places sample deadlines a little ahead of the server clock. */
export function sample(scene: SceneId, now: number): SceneContent {
  const speech = (heading: string, speaker: Who, label: string, seconds: number, next: Who[], note = "") => ({ heading, speaker: speaking(speaker), label, clock: held(seconds), next, note });
  const vote = { question: `That draft resolution ${DOC} be adopted`, eligible: 38 };

  switch (scene) {
    case "opening":
      return { kind: "opening", session: 1, line: "" };
    case "roll_call":
      return { kind: "roll_call", members: [ALD, BAS, CAS, { ...DOR, posture: "absent" }, { ...WES, posture: "voting" }], present: 4, quorumNeeded: 3, quorum: true, registered: 5 };
    case "opening_speeches":
      return { kind: "opening_speeches", ...speech("Opening speeches", ALD, "Opening speech", 90, [BAS, CAS, DOR, WES]) };
    case "motion":
      return { kind: "motion", id: "sample", waiting: [{ id: "s2", title: "Unmoderated caucus", by: "Basmora", times: "10:00" }, { id: "s3", title: "Round robin", by: "Belcarra", times: "45s each" }], title: "Moderated consultation of the whole", topic: "Notification of commercial satellites with military capability", proposer: ALD, totalSeconds: 600, speakerSeconds: 60, requirement: "Simple majority of voting delegations present. No abstentions." };
    case "moderated":
      return { kind: "moderated", topic: "Notification of commercial satellites with military capability", total: held(600, 120), ...speech("Moderated consultation", BAS, "Consultation speech", 60, [CAS, DOR, WES]) };
    case "unmoderated":
      return { kind: "unmoderated", topic: "Drafting on orbital transparency", total: held(900) };
    case "round_robin":
      return { kind: "round_robin", topic: "Definition of dual use", current: speaking(CAS), clock: held(45), queue: [{ ...ALD, spoken: true }, { ...BAS, spoken: true }, { ...speaking(CAS), spoken: false }, { ...DOR, spoken: false }, { ...WES, spoken: false }] };
    case "lobbying":
      return { kind: "lobbying", total: held(1800), internet: "Internet use permitted", submissions: "3 draft resolutions received" };
    case "resolution_intro":
      return { kind: "resolution_intro", title: TITLE, documentId: DOC, main: ALD, co: [BAS, DOR] };
    case "original_pdf":
      return { kind: "original_pdf", title: TITLE, documentId: DOC, src: SAMPLE_PDF, page: 1, fit: "page", zoom: 1, x: 0.5, y: 0, marks: [], marksUntil: null, clock: null, speaker: null };
    case "main_submitter":
      return { kind: "main_submitter", ...speech("Main submitter", ALD, "Main submitter speech", 180, [BAS, DOR], TITLE) };
    case "co_submitters":
      return { kind: "co_submitters", ...speech("Co-submitters", BAS, "Co-submitter speech", 120, [DOR], TITLE) };
    case "for_against":
      return { kind: "for_against", speaker: speaking(CAS), side: "for", clock: held(90), for: [WES, DOR], against: [BAS, ALD] };
    case "questions":
      return { kind: "questions", label: "Point of information", questioner: DOR, respondent: speaking(ALD), clock: held(30) };
    case "amendment_window":
      return { kind: "amendment_window", deadline: now + 20 * 60_000, url: null, count: 6, internet: "Internet use permitted" };
    case "amendment":
      return { kind: "amendment", amendment: AMENDMENT };
    case "amendment_speech":
      return { kind: "amendment_speech", amendment: AMENDMENT, speaker: speaking(CAS), label: "Justifying the amendment", clock: held(90) };
    case "voting":
      return { kind: "voting", others: [], ...vote, needed: specialMajority(vote.eligible), majority: "Two-thirds majority", abstentions: "Abstentions permitted unless present and voting." };
    case "result":
      return { kind: "result", question: vote.question, outcome: "Adopted", votesFor: 29, votesAgainst: 7, eligible: vote.eligible, needed: specialMajority(vote.eligible), roll: [] };
    case "scrapped":
      return { kind: "scrapped", title: TITLE, documentId: DOC, affected: 3, operative: 9, threshold: oneThird(9), disposition: "The resolution will not proceed to a final vote.", clause: null };
    case "announcement":
      return { kind: "announcement", headline: "Announcement", text: "Delegations are asked to take their places." };
    case "intermission":
      return { kind: "intermission", returnAt: now + 15 * 60_000, note: "Proceedings are suspended." };
    case "adjournment":
      return { kind: "adjournment", session: 1 };
  }
}
