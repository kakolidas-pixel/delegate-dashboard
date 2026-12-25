"use client";

import { useEffect, useRef, type CSSProperties } from "react";

export type Posture = "absent" | "present" | "voting" | "raised" | "floor";

const SAID: Record<Posture, string> = {
  absent: "absent",
  present: "present",
  voting: "present and voting",
  raised: "placard raised",
  floor: "has the floor",
};

/** Stretches or condenses the name along the width axis until it fills the card. */
function fit(label: HTMLElement) {
  const room = (label.parentElement?.clientWidth ?? 0) * 0.88;
  if (!room) return;
  const set = (width: number) => {
    label.style.setProperty("--fit", String(width));
    return label.offsetWidth;
  };
  label.style.setProperty("--track", "0px");
  label.style.fontSize = "";
  const size = () => parseFloat(getComputedStyle(label).fontSize);
  if (set(150) <= room) {
    const gaps = Math.max(1, (label.textContent?.length ?? 2) - 1);
    label.style.setProperty("--track", `${Math.min((room - label.offsetWidth) / gaps, size() * 0.12)}px`);
    return;
  }
  if (set(50) > room) {
    label.style.fontSize = `${(size() * room) / label.offsetWidth}px`;
    return;
  }
  let [low, high] = [50, 150];
  for (let i = 0; i < 7; i++) {
    const middle = (low + high) / 2;
    if (set(middle) <= room) low = middle;
    else high = middle;
  }
  set(low);
}

/** A delegation. Its posture is its status; `said` overrides the spoken wording where needed. */
export function Placard({
  name,
  fullName = name,
  posture = "present",
  said = SAID[posture],
  width,
}: {
  name: string;
  fullName?: string;
  posture?: Posture;
  said?: string;
  width?: string;
}) {
  const label = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = label.current;
    if (!el?.parentElement) return;
    const observer = new ResizeObserver(() => fit(el));
    observer.observe(el.parentElement);
    // Measure again once the card face's own font has arrived.
    void document.fonts.load(`750 40px ${getComputedStyle(el).fontFamily}`).then(() => fit(el));
    return () => observer.disconnect();
  }, [name]);

  return (
    <span
      className="placard"
      data-posture={posture}
      role="img"
      aria-label={`${fullName}, ${said}`}
      style={width ? ({ "--w": width } as CSSProperties) : undefined}
    >
      <span className="down">{name}</span>
      <span className="face">
        <b ref={label}>{name}</b>
      </span>
    </span>
  );
}
