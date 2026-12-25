/**
 * Publication packages, the event schedule and the reader's feed. Shared by the
 * server and the screens. A package is the Board's working record: nothing in it
 * reaches anyone until it is published.
 */
import { z } from "zod";
import { id, PUBLICATION_CATEGORIES, type PublicationCategory } from "./types";
import type { Item } from "./views";

export const CATEGORY_LABELS: Record<PublicationCategory, string> = {
  bulletin: "Official crisis bulletin",
  news: "News (fictional press)",
  claim: "National claim",
  briefing: "Confidential briefing",
};

export const TRIGGERS = { manual: "When a chair publishes it", conference_time: "At a conference time", simulation_time: "At a simulation time", conditional: "When a condition is met" } as const;
export type Trigger = keyof typeof TRIGGERS;
export const TRIGGER_KEYS = Object.keys(TRIGGERS) as [Trigger, ...Trigger[]];
export const isTimed = (t: Trigger) => t === "conference_time" || t === "simulation_time";
export const SCHEDULE_STATUS = { scheduled: "Waiting", review: "Awaiting Board review", published: "Published", cancelled: "Cancelled" } as const;
export type ScheduleStatus = keyof typeof SCHEDULE_STATUS;

/** How late a pre-approved package may still publish by itself, for instance after a restart. */
export const LATE_LIMIT_MS = 15 * 60_000;

const title = z.string().trim().min(1).max(200);
const revision = z.number().int().min(1);
const target = { packageId: id, expectedRevision: revision };
const schedule = { scheduleId: id, expectedRevision: revision };
const acknowledged = z.array(z.string().max(1000)).max(100).default([]);
const when = {
  trigger: z.enum(TRIGGER_KEYS),
  at: z.number().int().nullable().default(null),
  condition: z.string().trim().max(2000).default(""),
};

export const PublicationCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("package.create"), title }),
  z.strictObject({ type: z.literal("package.rename"), ...target, title }),
  z.strictObject({ type: z.literal("package.discard"), ...target }),
  /** `fingerprint` is of the content the chair was shown. */
  z.strictObject({ type: z.literal("package.publish"), ...target, fingerprint: z.string(), acknowledged }),
  z.strictObject({ type: z.literal("item.save"), ...target, entityId: id.optional(), kind: z.enum(["publication", "development"]), data: z.unknown(), disclosure: z.unknown().optional() }),
  z.strictObject({ type: z.literal("item.retire"), ...target, entityId: id }),
  z.strictObject({ type: z.literal("item.remove"), ...target, entityId: id }),
  z.strictObject({ type: z.literal("draft.attach"), ...target, draftId: id }),
  z.strictObject({ type: z.literal("draft.detach"), ...target, draftId: id }),
  z.strictObject({ type: z.literal("response.add"), ...target, documentId: id, fromName: title, body: z.string().trim().min(1).max(20_000) }),
  z.strictObject({ type: z.literal("response.remove"), ...target, responseId: id }),
  z.strictObject({ type: z.literal("schedule.create"), packageId: id, title, ...when, eventEntityId: id.optional() }),
  z.strictObject({ type: z.literal("schedule.update"), ...schedule, title, ...when, enabled: z.boolean() }),
  z.strictObject({ type: z.literal("schedule.approve"), ...schedule, fingerprint: z.string(), acknowledged }),
  z.strictObject({ type: z.literal("schedule.revoke"), ...schedule }),
  /** The Board says the condition is met. It goes to review; nothing is published by this. */
  z.strictObject({ type: z.literal("schedule.met"), ...schedule }),
  z.strictObject({ type: z.literal("schedule.cancel"), ...schedule }),
]);
export type PublicationCommand = z.output<typeof PublicationCommand>;

export type FeedEntry = { id: string; label: string; tone: PublicationCategory | "intelligence" | "development" | "notice"; title: string; text: string; byline: string; at: number | null; correction: string; breaking: boolean; places: string[] };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const category = (v: unknown): PublicationCategory => (PUBLICATION_CATEGORIES as readonly string[]).includes(str(v)) ? (v as PublicationCategory) : "news";

/**
 * The chronological feed, newest first, made only from what this viewer was sent.
 * Anything short of a full release is labelled as a notice: its class is not sent.
 */
export function feedOf(items: Item[], reader: "public" | "delegation"): FeedEntry[] {
  return items
    .flatMap((item): FeedEntry[] => {
      if (item.kind !== "publication" && item.kind !== "intelligence" && item.kind !== "development") return [];
      const d = item.data ?? {};
      const at = d.datedAt ?? d.reportedAt ?? item.report?.reportedAt;
      const [tone, label]: [FeedEntry["tone"], string] =
        item.kind === "intelligence"
          ? ["intelligence", reader === "public" || d.standing === "public" ? "Released intelligence report" : "Confidential intelligence"]
          : !item.data
            ? ["notice", `Notice (${item.level})`]
            : item.kind === "development"
              ? ["development", "Crisis development"]
              : [category(d.category), CATEGORY_LABELS[category(d.category)]];
      return [
        {
          id: item.id,
          label,
          tone,
          title: item.title,
          text: item.text ?? str(d.body),
          byline: str(d.byline) || str(d.source),
          at: typeof at === "number" ? at : null,
          correction: str(d.correction),
          breaking: d.breaking === true,
          places: Array.isArray(d.locationIds) ? d.locationIds.filter((x): x is string => typeof x === "string") : [],
        },
      ];
    })
    .sort((a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity) || a.title.localeCompare(b.title));
}

/** The projector's marquee lines and spotlight, from fully released articles only. */
export function broadcastOf(items: Item[]) {
  const newest = items
    .filter((i) => i.kind === "publication" && i.data)
    .sort((a, b) => Number(b.data!.datedAt ?? 0) - Number(a.data!.datedAt ?? 0));
  const spotlight = newest.find((i) => i.data!.spotlight === true);
  return {
    marquee: newest.flatMap((i) => (str(i.data!.marquee) ? [{ id: i.id, line: str(i.data!.marquee), breaking: i.data!.breaking === true }] : [])),
    spotlight: spotlight ? { id: spotlight.id, title: spotlight.title, standfirst: str(spotlight.data!.standfirst) || str(spotlight.data!.body).slice(0, 280), byline: str(spotlight.data!.byline) } : null,
  };
}
