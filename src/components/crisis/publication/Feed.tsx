/** The news and briefing feed. Every entry says what sort of thing it is, in words. */
import { feedOf } from "@/lib/crisis/publication";
import type { Item } from "@/lib/crisis/views";
import { Button } from "../../ui";
import { simulationLabel } from "../shared";

export function Feed({ items, reader, empty, onShow }: { items: Item[]; reader: "public" | "delegation"; empty: string; onShow?: (id: string) => void }) {
  const entries = feedOf(items, reader);
  if (!entries.length) return <p className="muted">{empty}</p>;
  const places = new Map(items.map((i) => [i.id, i.title]));
  return (
    <ol className="feed">
      {entries.map((e) => (
        <li key={e.id} className="sheet white" data-tone={e.tone}>
          <div className="stock">
            <b>{e.breaking ? `Breaking · ${e.label}` : e.label}</b>
            {e.at !== null && <span>{simulationLabel(e.at)}</span>}
          </div>
          <p className="m-0 font-semibold">{e.title}</p>
          {e.byline && <p className="muted m-0">{e.byline}</p>}
          {e.text && <p className="world-body mb-0 mt-2">{e.text}</p>}
          {e.places.some((id) => places.has(id)) && <p className="world-facts mt-2">On the map: {e.places.flatMap((id) => places.get(id) ?? []).join(", ")}</p>}
          {e.correction && <p className="mb-0 mt-2">Correction: {e.correction}</p>}
          {onShow && (
            <Button variant="quiet" onClick={() => onShow(e.id)}>
              Open on map
            </Button>
          )}
        </li>
      ))}
    </ol>
  );
}
