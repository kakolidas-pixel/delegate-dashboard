/** What leaves the server for delegates and the projector. Parsing strips anything not named here. */
import { z } from "zod";
import { CHANNELS, Geometry, INTERNET, KINDS } from "./types";

export const Item = z.object({
  id: z.string(),
  kind: z.enum(KINDS),
  level: z.enum(["full", "redacted", "approximate", "headline"]),
  /** The viewing delegation's own national record, in full. */
  own: z.boolean().optional(),
  title: z.string(),
  text: z.string().optional(),
  geometry: Geometry.optional(),
  /** What a redacted report states about itself. */
  report: z.object({ source: z.string().optional(), reportedAt: z.number().optional(), confidence: z.string().optional(), verification: z.string().optional() }).optional(),
  /** Attachments this viewer may fetch. Sent with a full disclosure to the Board or a delegation. */
  files: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  /** Published states of the viewer's own economy or domestic record, newest first. */
  history: z.array(z.object({ at: z.number(), worldRevision: z.number(), data: z.record(z.string(), z.unknown()) })).optional(),
  /** The record itself, for a full disclosure only. */
  data: z.record(z.string(), z.unknown()).optional(),
});
export type Item = z.output<typeof Item>;

const clock = z.object({ time: z.number(), rate: z.number(), running: z.boolean() });
const status = z.enum(["none", "active", "suspended", "concluded"]);
const channel = z.object({ channel: z.enum(CHANNELS), label: z.string(), open: z.boolean(), deadline: z.number().nullable() });

export const ProjectorView = z.object({
  now: z.number(),
  blank: z.boolean(),
  status,
  title: z.string(),
  simulation: clock.nullable(),
  /** Open submission channels, for the countdown. */
  open: z.array(channel),
  items: z.array(Item),
});
export type ProjectorView = z.output<typeof ProjectorView>;

export const CabinetView = z.object({
  now: z.number(),
  /** False: there is no crisis, it is over, or the Board has delegate access closed. Nothing else is sent. */
  available: z.boolean(),
  status,
  title: z.string(),
  simulation: clock.nullable(),
  internet: z.enum(INTERNET),
  channels: z.array(channel),
  items: z.array(Item),
});
export type CabinetView = z.output<typeof CabinetView>;
