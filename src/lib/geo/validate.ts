/**
 * Whether a shape can be drawn and means one thing. Used by the editor for
 * immediate feedback and by the server, which decides.
 */
type Position = [number, number];
export type Shape =
  | { type: "Point"; coordinates: Position }
  | { type: "LineString"; coordinates: Position[] }
  | { type: "Polygon"; coordinates: Position[][] };

const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1];
const cross = (o: Position, a: Position, b: Position) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const within = (a: Position, b: Position, p: Position) =>
  Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);

/** True if the segments cross or touch. */
function meet(a: Position, b: Position, c: Position, d: Position) {
  const [p, q, r, s] = [cross(c, d, a), cross(c, d, b), cross(a, b, c), cross(a, b, d)];
  if (((p > 0 && q < 0) || (p < 0 && q > 0)) && ((r > 0 && s < 0) || (r < 0 && s > 0))) return true;
  return (p === 0 && within(c, d, a)) || (q === 0 && within(c, d, b)) || (r === 0 && within(a, b, c)) || (s === 0 && within(a, b, d));
}

function inside(point: Position, ring: Position[]) {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i]!, ring[j]!];
    if (a[1] > point[1] !== b[1] > point[1] && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
}

function pathProblem(points: Position[]): string | null {
  for (let i = 1; i < points.length; i++) {
    if (same(points[i]!, points[i - 1]!)) return "Two points in a row are in the same place.";
    if (Math.abs(points[i]![0] - points[i - 1]![0]) > 180) return "A side crosses the date line, which is not supported. Split the shape there.";
  }
  return null;
}

function ringProblem(ring: Position[]): string | null {
  if (ring.length < 4 || !same(ring[0]!, ring.at(-1)!)) return "An area needs at least three corners and must be closed.";
  const path = pathProblem(ring);
  if (path) return path;
  const sides = ring.length - 1;
  if (new Set(ring.slice(0, sides).map((p) => p.join())).size !== sides) return "Two corners are in the same place.";
  for (let i = 0; i < sides; i++)
    for (let j = i + 2; j < sides; j++) {
      if (i === 0 && j === sides - 1) continue; // Neighbours through the closing corner.
      if (meet(ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!)) return "The outline crosses or touches itself.";
    }
  let area = 0;
  for (let i = 0; i < sides; i++) area += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
  if (Math.abs(area) < 1e-9) return "The corners are in a straight line, so there is no area.";
  return null;
}

/** Null when the shape is sound. */
export function geometryProblem(shape: Shape): string | null {
  const points = shape.type === "Point" ? [shape.coordinates] : shape.type === "LineString" ? shape.coordinates : shape.coordinates.flat();
  if (points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90)) return "A position is off the globe.";
  if (shape.type === "Point") return null;
  if (shape.type === "LineString") return shape.coordinates.length < 2 ? "A line needs at least two points." : pathProblem(shape.coordinates);
  const [outer, ...holes] = shape.coordinates;
  if (!outer) return "An area needs an outline.";
  for (const ring of shape.coordinates) {
    const problem = ringProblem(ring);
    if (problem) return problem;
  }
  return holes.some((h) => !inside(h[0]!, outer)) ? "A hole lies outside its area." : null;
}

/** Drawn corners to a shape; null until there are enough. */
export function shapeOf(type: Shape["type"], points: Position[]): Shape | null {
  if (type === "Point") return points[0] ? { type, coordinates: points.at(-1)! } : null;
  if (type === "LineString") return points.length >= 2 ? { type, coordinates: points } : null;
  return points.length >= 3 ? { type, coordinates: [[...points, points[0]!]] } : null;
}

export const pointsOf = (shape: Shape): Position[] =>
  shape.type === "Point" ? [shape.coordinates] : shape.type === "LineString" ? shape.coordinates : shape.coordinates[0]!.slice(0, -1);

/** A map click can land on a repeated copy of the world; bring it back, to five places (about a metre). */
export const wrap = ([x, y]: Position): Position => {
  const lng = ((((x + 180) % 360) + 360) % 360) - 180;
  return [Math.round(lng * 1e5) / 1e5, Math.round(Math.max(-90, Math.min(90, y)) * 1e5) / 1e5];
};
