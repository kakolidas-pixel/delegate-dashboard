/** A delegation's notifications, as sent to it. Each points at something it has already been given. */
import { z } from "zod";

/** In the order of the tabs. The first is where a delegation lands. */
export const SECTIONS = ["briefing", "documents", "foreign", "map", "register"] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABELS: Record<Section, string> = { briefing: "Home", documents: "Write", foreign: "Diplomacy", map: "Map", register: "Nation" };

export const NOTICE_LABELS = {
  question: "Clarification asked",
  signature: "Signature asked",
  deadline: "Deadline set",
  outcome: "Outcome",
  reply: "Reply received",
  signatory: "Signatory update",
  shared: "Intelligence shared",
  release: "New release",
} as const;
export type NoticeKind = keyof typeof NOTICE_LABELS;
/** These wait on the delegation, and are listed first. */
export const NEEDS_ACTION: readonly NoticeKind[] = ["question", "signature", "deadline"];

export type Notice = {
  key: string;
  kind: NoticeKind;
  title: string;
  /** Conference time. Null where only the present state is known. */
  at: number | null;
  section: Section;
  /** A document or a world record, according to `section`. */
  target: string | null;
  unread: boolean;
};

export const MarkRead = z.strictObject({ keys: z.array(z.string().max(200)).min(1).max(500) });
