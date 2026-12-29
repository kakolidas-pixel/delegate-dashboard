"use client";

/** The live programme monitor, with the controls that must be to hand on every Board screen. */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { sceneInfo } from "@/lib/display/scenes";
import { SceneView, useOffset } from "../display/SceneView";
import { Button } from "../ui";
import { DebatePanel } from "../voting/DebatePanel";
import { useDisplay } from "./DisplayProvider";

export function ModeLine() {
  const { status } = useDisplay();
  if (!status) return <p>Reading the display.</p>;
  const { blank, manual } = status.state;
  return (
    <p data-testid="display-mode">
      {blank ? (
        <b>Blanked. The wall shows nothing.</b>
      ) : manual ? (
        <>
          <b>Manual override.</b> {sceneInfo(manual.scene).label} is held.
        </>
      ) : (
        <>
          <b>Automatic.</b> The wall follows the committee.
        </>
      )}
    </p>
  );
}

export function ProgrammeView() {
  const { programme } = useDisplay();
  const offset = useOffset(programme?.now);
  return programme ? (
    <div data-testid="programme">
      <SceneView scene={programme.scene} offset={offset} label="Live programme monitor" />
    </div>
  ) : (
    <div className="display-frame" />
  );
}

export function BlankControl() {
  const { status, run } = useDisplay();
  if (!status) return null;
  return status.state.blank ? (
    <Button variant="live" onClick={() => void run({ type: "restore" })}>
      Restore the display
    </Button>
  ) : (
    <Button onClick={() => void run({ type: "blank" })}>Blank the display</Button>
  );
}

export function Monitor() {
  const { status, problem, run } = useDisplay();
  const path = usePathname();
  return (
    <aside className="monitor" aria-label="Public display">
      <h2 className="editorial-heading">On the wall</h2>
      <ProgrammeView />
      <ModeLine />
      {problem && <p role="alert">{problem}</p>}
      <BlankControl />
      {status?.state.manual && (
        <Button variant="quiet" onClick={() => void run({ type: "auto" })}>
          Return to automatic
        </Button>
      )}
      <Link href="/production" className="btn quiet">
        Open Production
      </Link>
      {path === "/chamber" && <DebatePanel compact />}
    </aside>
  );
}
