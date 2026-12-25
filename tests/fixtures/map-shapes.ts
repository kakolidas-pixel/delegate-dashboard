/** Invented shapes in open ocean, committed to the end-to-end database so the map has areas and lines to draw. */
import { eq } from "drizzle-orm";
import { getDb } from "../../src/server/db/client";
import { crisisChangeset } from "../../src/server/db/crisis-schema";
import { ebUser } from "../../src/server/db/schema";
import { commitChangeset, createChangeset, putChange } from "../../src/server/crisis/changes";
import { liveInstance } from "../../src/server/crisis/instance";

const db = getDb();
const member = db.select().from(ebUser).get()!;
const actor = { id: member.id, name: member.displayName };
const instance = liveInstance(db)!.id;
const set = createChangeset(db, actor, instance, { title: "Map test shapes", basis: "preparation" });
const open = [{ audience: "public", level: "full" }];
const square = (x: number, y: number) => ({ type: "Polygon", coordinates: [[[x, y], [x + 8, y], [x + 8, y + 8], [x, y + 8], [x, y]]] });
const changes = [
  { data: { name: "Test Region", level: "simulation", layer: "territorial", geometry: square(-38, -4) }, disclosure: open },
  { data: { name: "Test Route", level: "local", layer: "infrastructure", geometry: { type: "LineString", coordinates: [[-36, -10], [-30, 0], [-22, 8]] } }, disclosure: open },
  { data: { name: "Hidden Zone", level: "simulation", layer: "military", geometry: square(-22, -8) }, disclosure: [{ audience: "public", level: "approximate", shown: { title: "Reported zone", geometry: square(-20, -10) } }] },
];
const revision = () => db.select().from(crisisChangeset).where(eq(crisisChangeset.id, set)).get()!.revision;
changes.forEach((change) => putChange(db, actor, instance, set, revision(), { op: "create", kind: "geo_feature", ...change }));
commitChangeset(db, actor, instance, set, revision());
db.$client.close();
