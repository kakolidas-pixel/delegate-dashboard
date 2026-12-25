"use client";

/** One article or development in a package: what it says and who is told. */
import { useState } from "react";
import { DEVELOPMENTS } from "@/lib/crisis/indicators";
import { CATEGORY_LABELS } from "@/lib/crisis/publication";
import { PUBLICATION_CATEGORIES, type Disclosure } from "@/lib/crisis/types";
import type { Desk } from "@/server/crisis/publication";
import { Button } from "../../ui";

export type Item = { entityId?: string; kind: "publication" | "development"; data: Record<string, unknown>; disclosure: Disclosure[] };

const AUDIENCES = { board: "Board only", public: "Public and projector", all: "All delegations", selected: "Selected delegations", all_except: "All except" } as const;
type Audience = keyof typeof AUDIENCES | "keep";

export const blankItem = (): Item => ({ kind: "publication", data: { category: "bulletin", title: "", body: "", byline: "", locationIds: [], relatedIds: [] }, disclosure: [{ audience: "public", delegations: [], level: "full" }] });

/** A single full rule can be set here. Anything finer is kept as the World Editor left it. */
function audienceOf(rules: Disclosure[]): Audience {
  if (!rules.length) return "board";
  const [rule] = rules;
  return rules.length === 1 && rule!.level === "full" && rule!.releaseAt === undefined && !rule!.shown && rule!.audience !== "owner" ? rule!.audience : "keep";
}

export function Composer({ item, desk, onSave, onCancel }: { item: Item; desk: Desk; onSave: (item: Item) => void; onCancel: () => void }) {
  const [data, setData] = useState(item.data);
  const [kind, setKind] = useState(item.kind);
  const [audience, setAudience] = useState<Audience>(audienceOf(item.disclosure));
  const [who, setWho] = useState<number[]>(item.disclosure[0]?.delegations ?? []);
  const set = (part: Record<string, unknown>) => setData((d) => ({ ...d, ...part }));
  const text = (key: string) => String(data[key] ?? "");
  const places = (data.locationIds as string[] | undefined) ?? [];
  const article = kind === "publication";
  const picks = audience === "selected" || audience === "all_except";
  const held = !article && (data.timing === "delayed" || data.timing === "conditional");

  const line = (key: string, label: string, max: number, required = false) => (
    <div className="field">
      <label htmlFor={`c-${key}`}>{label}</label>
      <input id={`c-${key}`} value={text(key)} maxLength={max} required={required} onChange={(e) => set({ [key]: e.target.value })} />
    </div>
  );
  const tick = (key: string, label: string) => (
    <label className="check">
      <input type="checkbox" checked={data[key] === true} onChange={(e) => set({ [key]: e.target.checked })} /> {label}
    </label>
  );
  const changeKind = (next: Item["kind"]) => {
    setKind(next);
    set({ category: next === "publication" ? "bulletin" : Object.keys(DEVELOPMENTS)[0] });
  };

  return (
    <form
      className="panel composer"
      onSubmit={(e) => {
        e.preventDefault();
        const disclosure = audience === "keep" ? item.disclosure : audience === "board" ? [] : [{ audience, delegations: picks ? who : [], level: "full" as const }];
        // A new development holds fewer fields than the article the form started as.
        const fields = !item.entityId && !article ? { title: data.title, body: data.body, category: data.category, locationIds: data.locationIds } : data;
        onSave({ entityId: item.entityId, kind, data: fields, disclosure });
      }}
    >
      <h3 className="editorial-heading">{item.entityId ? "Revise" : "Compose"}</h3>
      <div className="row">
        {!item.entityId && (
          <div className="field">
            <label htmlFor="c-kind">What it is</label>
            <select id="c-kind" value={kind} onChange={(e) => changeKind(e.target.value as Item["kind"])}>
              <option value="publication">Article or briefing</option>
              <option value="development">Crisis development</option>
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="c-category">Sort</label>
          <select id="c-category" value={text("category")} onChange={(e) => set({ category: e.target.value })}>
            {(article ? PUBLICATION_CATEGORIES.map((c) => [c, CATEGORY_LABELS[c]] as const) : Object.entries(DEVELOPMENTS)).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {line("title", "Headline", 200, true)}
      <div className="field">
        <label htmlFor="c-body">Text</label>
        <textarea id="c-body" rows={6} maxLength={20000} value={text("body")} onChange={(e) => set({ body: e.target.value })} />
      </div>
      {article && line("byline", "Byline (needed for a national claim)", 200)}
      {held && tick("occurred", "It has now happened")}
      <div className="field">
        <label htmlFor="c-audience">Who is told</label>
        <select id="c-audience" value={audience} onChange={(e) => setAudience(e.target.value as Audience)}>
          {Object.entries(AUDIENCES).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
          {audienceOf(item.disclosure) === "keep" && <option value="keep">Keep its release rules as they are</option>}
        </select>
      </div>
      {picks && (
        <fieldset className="electorate">
          <legend>Delegations</legend>
          {desk.delegations.map((d) => (
            <label key={d.id} className="block">
              <input type="checkbox" checked={who.includes(d.id)} onChange={(e) => setWho(e.target.checked ? [...who, d.id] : who.filter((x) => x !== d.id))} /> {d.name}
            </label>
          ))}
        </fieldset>
      )}
      {desk.places.length > 0 && (
        <details>
          <summary>Map pins ({places.length})</summary>
          {desk.places.map((p) => (
            <label key={p.id} className="block">
              <input type="checkbox" checked={places.includes(p.id)} onChange={(e) => set({ locationIds: e.target.checked ? [...places, p.id] : places.filter((x) => x !== p.id) })} /> {p.name}
            </label>
          ))}
        </details>
      )}
      {article && (
        <details>
          <summary>Projector and corrections</summary>
          {line("marquee", "Marquee headline", 160)}
          {tick("breaking", "Breaking news")}
          {tick("spotlight", "Spotlight this article")}
          {line("standfirst", "Spotlight introduction", 400)}
          {item.entityId && line("correction", "Correction note, shown to readers", 1000)}
        </details>
      )}
      <div className="row">
        <Button type="submit">Save in the package</Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
