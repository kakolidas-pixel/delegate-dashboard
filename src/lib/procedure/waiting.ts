import type { Proceedings } from "./types";

/** What is waiting on the Board: motions to rule on, and points and appeals still open. */
export function waitingOnBoard(p: Proceedings) {
  return {
    motions: p.motions.filter((m) => m.status === "proposed" || m.status === "voting").length,
    points: p.points.filter((x) => ["raised", "deferred", "heard"].includes(x.status)).length + p.appeals.filter((a) => a.status === "pending").length,
  };
}
