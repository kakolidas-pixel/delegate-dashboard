/** Where to write the name of an area: the centre of its largest ring. */
type Ring = [number, number][];

function centroid(ring: Ring): { area: number; point: [number, number] } {
  let area = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[i + 1]!;
    const cross = x1 * y2 - x2 * y1;
    area += cross;
    x += (x1 + x2) * cross;
    y += (y1 + y2) * cross;
  }
  return area === 0 ? { area: 0, point: ring[0]! } : { area: Math.abs(area / 2), point: [x / (3 * area), y / (3 * area)] };
}

export function labelPoint(geometry: { type: string; coordinates: unknown }): [number, number] | null {
  const rings = geometry.type === "Polygon" ? [(geometry.coordinates as Ring[])[0]!] : geometry.type === "MultiPolygon" ? (geometry.coordinates as Ring[][]).map((p) => p[0]!) : [];
  const best = rings.map(centroid).sort((a, b) => b.area - a.area)[0];
  return best ? [Number(best.point[0].toFixed(4)), Number(best.point[1].toFixed(4))] : null;
}
