"use client";

/** One public scene in a 16:9 frame: what the wall shows, and what both monitors show. */
import { useEffect, useState } from "react";
import { sceneInfo, type PublicScene, type SceneId } from "@/lib/display/scenes";
import { DisplayFrame } from "../DisplayFrame";
import { HoldingScene } from "../HoldingScene";
import { Wall } from "./parts";
import { Composition } from "./scenes";

export function SceneView({ scene, offset = 0, label, main = false }: { scene: PublicScene; offset?: number; label: string; main?: boolean }) {
  const { content } = scene;
  const ground = content.kind === "blank" ? "blank" : sceneInfo(content.kind as SceneId).ground;

  return (
    <Wall.Provider value={{ offset, main }}>
      <DisplayFrame label={label}>
        <div className={`wl wl-${ground}`} key={content.kind} data-scene={content.kind}>
          {content.kind === "blank" ? null : content.kind === "opening" ? (
            <HoldingScene scene={{ ...scene.committee, agendas: scene.agendas }} session={content.session} line={content.line} as={main ? "h1" : "p"} />
          ) : (
            <>
              <Composition content={content} conference={scene.committee.conference} />
              <p className="wl-mark">
                {scene.committee.abbreviation}
                {scene.agenda && ` · Agenda ${scene.agenda.code}`}
              </p>
            </>
          )}
          {scene.sample && <p className="wl-sample">Sample content. Not the committee record.</p>}
        </div>
      </DisplayFrame>
    </Wall.Provider>
  );
}

/** Keeps a monitor's offset from the server clock, measured when the reply arrived. */
export function useOffset(serverNow: number | undefined) {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (serverNow === undefined) return;
    const id = window.setTimeout(() => setOffset(serverNow - Date.now()), 0);
    return () => window.clearTimeout(id);
  }, [serverNow]);
  return offset;
}
