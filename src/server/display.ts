/**
 * What is on the wall. The display keeps its own revision, separate from the
 * committee's, so that working the production console never makes a procedural
 * command stale, or the reverse.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { autoScene, BLANK, hasRecord, project } from "@/lib/display/project";
import { sceneInfo, SceneParams, SceneRequest, type Programme } from "@/lib/display/scenes";
import { ProceduralError } from "@/lib/procedure/engine";
import { validPortalUrl } from "@/lib/qr";
import { walk } from "@/lib/resolution/tree";
import { Box } from "@/lib/resolution/types";
import { recordAudit } from "./audit";
import type { Db } from "./db/client";
import { systemSettings } from "./db/schema";
import { getDocument } from "./documents/service";
import { type Actor, getSnapshot } from "./proceedings";

const KEY = "display.state";

const DisplayState = z.object({
  blank: z.boolean().default(false),
  /** Null means automatic. Otherwise the scene the Board has put up and holds there. */
  manual: SceneRequest.nullable().default(null),
  internetPolicy: z.enum(["unstated", "permitted", "not_permitted"]).default("unstated"),
});
export type DisplayState = z.output<typeof DisplayState>;

const revision = z.number().int().min(0);
export const DisplayCommand = z.discriminatedUnion("type", [
  /** Blanking never waits on a revision: in an emergency it must not be refused as stale. */
  z.object({ type: z.literal("blank") }),
  z.object({ type: z.literal("restore"), expectedRevision: revision }),
  z.object({ type: z.literal("auto"), expectedRevision: revision }),
  z.object({ type: z.literal("hold"), expectedRevision: revision }),
  z.object({ type: z.literal("take"), expectedRevision: revision, request: SceneRequest }),
  /** Following the Board's own reading of the document. Frequent, so the last one wins. */
  z.object({
    type: z.literal("view"),
    documentId: z.number().int().positive(),
    page: SceneParams.shape.page.unwrap(),
    fit: SceneParams.shape.fit.unwrap(),
    zoom: SceneParams.shape.zoom.unwrap(),
    x: SceneParams.shape.x.unwrap(),
    y: SceneParams.shape.y.unwrap(),
  }),
  /** A temporary highlight on the wall: a verified clause, a region, or neither to clear it. */
  z.object({ type: z.literal("highlight"), documentId: z.number().int().positive(), clauseId: z.string().max(20).optional(), region: Box.optional() }),
  z.object({ type: z.literal("internet"), expectedRevision: revision, policy: DisplayState.shape.internetPolicy.unwrap() }),
]);
export type DisplayCommand = z.output<typeof DisplayCommand>;

export const HIGHLIGHT_MS = 30_000;

export class DisplayConflict extends Error {
  constructor() {
    super("The display changed before your action arrived. Nothing was done. Check the programme monitor and repeat it if still needed.");
  }
}

type Reader = Pick<Db, "select">;

export function readDisplayState(db: Reader): DisplayState & { revision: number } {
  const row = db.select().from(systemSettings).where(eq(systemSettings.key, KEY)).get();
  if (!row) return { ...DisplayState.parse({}), revision: 0 };
  // An unreadable stored state must not put something unexpected on the wall.
  let stored: unknown;
  try {
    stored = JSON.parse(row.value);
  } catch {
    stored = null;
  }
  const parsed = DisplayState.safeParse(stored);
  return { ...(parsed.success ? parsed.data : DisplayState.parse({ blank: true })), revision: row.revision };
}

export const portalUrl = () => validPortalUrl(process.env.DELEGATE_PORTAL_URL);

/** Exactly what display clients are sent. */
export function getProgramme(db: Db, now = Date.now()): Programme {
  const state = readDisplayState(db);
  const facts = getSnapshot(db, now);
  const request = state.manual ?? SceneRequest.parse({ scene: autoScene(facts) });
  return {
    now,
    committeeRevision: facts.revision,
    displayRevision: state.revision,
    scene: state.blank ? BLANK : project(facts, { internetPolicy: state.internetPolicy, portalUrl: portalUrl() }, request, now),
  };
}

export function executeDisplay(db: Db, actor: Actor, command: DisplayCommand, now = Date.now()): number {
  const facts = getSnapshot(db, now);
  return db.transaction(
    (tx) => {
      const current = readDisplayState(tx);
      if ("expectedRevision" in command && command.expectedRevision !== current.revision) throw new DisplayConflict();
      const { revision: was, ...state } = current;
      let subject: string | undefined;

      switch (command.type) {
        case "blank":
          if (state.blank) return was;
          state.blank = true;
          break;
        case "restore":
          state.blank = false;
          break;
        case "auto":
          state.manual = null;
          break;
        case "hold": {
          const shown = state.manual ?? SceneRequest.parse({ scene: autoScene(facts) });
          state.manual = shown;
          subject = sceneInfo(shown.scene).label;
          break;
        }
        case "take": {
          const { scene, params } = command.request;
          const request = { scene, params: { ...params, marks: [], marksUntil: undefined, returnAt: scene === "intermission" && params.minutes ? now + params.minutes * 60_000 : undefined } };
          if (!params.sample && !hasRecord(facts, state, request, now))
            throw new ProceduralError(`The committee record has nothing for "${sceneInfo(scene).label}" now. Nothing changed on the wall.`);
          state.manual = request;
          state.blank = false;
          subject = sceneInfo(scene).label;
          break;
        }
        case "view":
        case "highlight": {
          const shown = state.manual;
          if (shown?.scene !== "original_pdf" || shown.params.documentId !== command.documentId) {
            // A scroll that was on its way when the document came down changes nothing.
            if (command.type === "view") return was;
            throw new ProceduralError("That document is not on the wall.");
          }
          const params = { ...shown.params };
          if (command.type === "view") {
            const { page, fit, zoom, x, y } = command;
            if (page !== params.page) Object.assign(params, { marks: [], marksUntil: undefined });
            Object.assign(params, { page, fit, zoom, x, y });
          } else {
            let marks = command.region ? [command.region] : [];
            if (command.clauseId) {
              const verified = getDocument(db, command.documentId).versions.at(-1);
              const clause = verified && walk(verified.content).find((c) => c.clause.id === command.clauseId)?.clause;
              if (!clause?.source.length) throw new ProceduralError("That clause has no verified place on the original.");
              marks = clause.source;
            }
            const first = marks[0];
            if (first) Object.assign(params, { page: first.page, y: first.y, x: 0.5 });
            Object.assign(params, { marks, marksUntil: first ? now + HIGHLIGHT_MS : undefined });
          }
          state.manual = { scene: "original_pdf", params };
          break;
        }
        case "internet":
          state.internetPolicy = command.policy;
          break;
      }

      const next = was + 1;
      const row = { value: JSON.stringify(state), revision: next, updatedAt: new Date(now) };
      tx.insert(systemSettings).values({ key: KEY, ...row }).onConflictDoUpdate({ target: systemSettings.key, set: row }).run();
      if (command.type !== "view") recordAudit(tx, {
        actorKind: "eb",
        actorId: actor.id,
        actorLabel: actor.name,
        action: `display.${command.type}`,
        subject,
        detail: command.type === "take" ? state.manual : command.type === "highlight" ? { documentId: command.documentId, clauseId: command.clauseId } : command.type === "internet" ? { policy: command.policy } : undefined,
      });
      return next;
    },
    { behavior: "immediate" },
  );
}
