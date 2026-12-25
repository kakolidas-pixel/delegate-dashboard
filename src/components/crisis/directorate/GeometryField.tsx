/** A shape typed as coordinates. World Situation draws the same drafts on the map. */
import { useState } from "react";

type Position = [number, number];
type Shape = { type: "Point"; coordinates: Position } | { type: "LineString"; coordinates: Position[] } | { type: "Polygon"; coordinates: Position[][] };

const linesOf = (shape: Shape) => (shape.type === "Point" ? [shape.coordinates] : shape.type === "LineString" ? shape.coordinates : shape.coordinates[0]!.slice(0, -1)).map((p) => p.join(", ")).join("\n");

function shapeFrom(type: Shape["type"], text: string): Shape | null {
  const points: Position[] = [];
  for (const line of text.split("\n").filter((l) => l.trim())) {
    const [x, y, ...rest] = line.split(",").map((v) => (v.trim() === "" ? NaN : Number(v)));
    if (rest.length || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push([x!, y!]);
  }
  if (type === "Point") return points.length === 1 ? { type, coordinates: points[0]! } : null;
  if (type === "LineString") return points.length >= 2 ? { type, coordinates: points } : null;
  return points.length >= 3 ? { type, coordinates: [[...points, points[0]!]] } : null;
}

export function GeometryField({ id, label, value, onChange }: { id: string; label: string; value: unknown; onChange: (shape: Shape) => void }) {
  const shape = value as Shape;
  const [type, setType] = useState(shape.type);
  const [text, setText] = useState(() => linesOf(shape));
  const [bad, setBad] = useState(false);
  const holed = shape.type === "Polygon" && shape.coordinates.length > 1;

  function take(nextType: Shape["type"], nextText: string) {
    setType(nextType);
    setText(nextText);
    const next = shapeFrom(nextType, nextText);
    setBad(!next);
    if (next) onChange(next);
  }

  if (holed) return <p className="muted m-0">{label}: an area with holes. Change its shape in World Situation.</p>;
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="field">
        <label htmlFor={`${id}-type`}>Sort of shape</label>
        <select id={`${id}-type`} value={type} onChange={(e) => take(e.target.value as Shape["type"], text)}>
          <option value="Point">Point</option>
          <option value="LineString">Line</option>
          <option value="Polygon">Area</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor={id}>Longitude, latitude: one position to a line</label>
        <textarea id={id} rows={3} value={text} aria-invalid={bad || undefined} onChange={(e) => take(type, e.target.value)} />
        {bad && <span className="help">Not a complete shape yet. The last complete shape is kept.</span>}
      </div>
    </fieldset>
  );
}
