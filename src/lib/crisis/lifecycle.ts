/** Activation creates an instance as active. Concluded is final. */
export type Status = "active" | "suspended" | "concluded";
export type Move = "suspend" | "resume" | "conclude";

const MOVES: Record<Status, Partial<Record<Move, Status>>> = {
  active: { suspend: "suspended", conclude: "concluded" },
  suspended: { resume: "active", conclude: "concluded" },
  concluded: {},
};

export const nextStatus = (status: Status, move: Move): Status | null => MOVES[status][move] ?? null;

export const STATUS_LABELS = { active: "Active", suspended: "Suspended", concluded: "Concluded" } as const;
