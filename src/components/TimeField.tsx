import type { CSSProperties, ReactNode } from "react";
import { formatClock, timeState } from "@/lib/time";

/** The ground is the clock. Renders one state given to it; it keeps no time of its own. */
export function TimeField({
  left,
  total,
  paused,
  children,
  className = "",
}: {
  left: number;
  total: number;
  paused?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const { phase, lit } = timeState(left, total, paused);
  return (
    <div className={`time ${className}`} data-phase={phase} style={{ "--left": lit } as CSSProperties}>
      {children}
    </div>
  );
}

export function TimerDigits({ seconds, className = "" }: { seconds: number; className?: string }) {
  return (
    <span className={`digits ${className}`} role="timer" aria-label={`${formatClock(seconds)} on the clock`}>
      {formatClock(seconds)}
    </span>
  );
}
