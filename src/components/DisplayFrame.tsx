import type { ReactNode } from "react";

/** A 16:9 public-display surface. Contents size themselves from the frame, not the window. */
export function DisplayFrame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="display-frame" role="group" aria-label={label}>
      {children}
    </div>
  );
}
