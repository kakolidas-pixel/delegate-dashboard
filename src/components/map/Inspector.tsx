import { useEffect, useRef } from "react";
import { Button } from "../ui";

export type Inspection = {
  title: string;
  kind: string;
  facts: [string, string][];
  text?: string;
  /** Absent for a record that is nowhere on the map. */
  position?: [number, number];
  fictional?: boolean;
};

const degrees = (value: number, positive: string, negative: string) => `${Math.abs(value).toFixed(2)}° ${value >= 0 ? positive : negative}`;

/** Closing it leaves the camera and layers exactly as they were. */
export function Inspector({
  inspection: i,
  autoFocus,
  onClose,
  onEdit,
  onLocate,
  onRecord,
}: {
  inspection: Inspection;
  /** Set when the card was opened from a list elsewhere on the screen. */
  autoFocus?: boolean;
  onClose: () => void;
  onEdit?: () => void;
  onLocate?: () => void;
  onRecord?: () => void;
}) {
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (autoFocus) card.current?.focus();
  }, [autoFocus, i.title]);
  const [lng, lat] = i.position ?? [0, 0];
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return (
    <aside ref={card} tabIndex={-1} className="world-inspector sheet white" aria-label="Inspection" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="stock">
        <b>{i.kind}</b>
        <span>{i.fictional ? "Scenario (fictional)" : "Geography"}</span>
      </div>
      <h3 className="editorial-heading">{i.title}</h3>
      {i.text && <p className="m-0">{i.text}</p>}
      <dl>
        {i.facts.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        {i.position && (
          <div>
            <dt>Position</dt>
            <dd>
              {degrees(lat, "N", "S")}, {degrees(wrapped, "E", "W")}
            </dd>
          </div>
        )}
      </dl>
      <div className="row">
        {onLocate && (
          <Button variant="quiet" onClick={onLocate}>
            Centre the map on it
          </Button>
        )}
        {onRecord && (
          <Button variant="quiet" onClick={onRecord}>
            Full record
          </Button>
        )}
        {onEdit && (
          <Button variant="quiet" onClick={onEdit}>
            Edit
          </Button>
        )}
        <Button variant="quiet" onClick={onClose}>
          Close
        </Button>
      </div>
    </aside>
  );
}
