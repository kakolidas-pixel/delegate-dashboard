"use client";

/** The side of the workspace that is not the text: outline, metadata, inspector, warnings, versions. */
import { diffWords } from "diff";
import { useState } from "react";
import { layout } from "@/lib/resolution/export";
import { walk, type Edit, type Placed } from "@/lib/resolution/tree";
import { PARTY_ROLES, SECTIONS, type PartyRole, type Resolution, type SectionId } from "@/lib/resolution/types";
import { matcher } from "@/lib/resolution/names";
import type { DocumentDetail } from "@/server/documents/service";
import { Button } from "../ui";

export function Outline({ content, selected, onSelect }: { content: Resolution; selected: string | null; onSelect: (id: string) => void }) {
  const placed = walk(content);
  return (
    <nav aria-label="Document outline" className="outline">
      {(Object.keys(SECTIONS) as SectionId[]).map((section) => (
        <div key={section}>
          <h3>{SECTIONS[section]}</h3>
          <ol>
            {placed
              .filter((p) => p.section === section)
              .map((p) => (
                <li key={p.clause.id} style={{ paddingLeft: p.depth * 16 }}>
                  <button type="button" aria-current={selected === p.clause.id || undefined} onClick={() => onSelect(p.clause.id)}>
                    <b>{p.clause.label || p.index + 1}</b> {p.clause.text || "(empty)"}
                  </button>
                </li>
              ))}
          </ol>
        </div>
      ))}
    </nav>
  );
}

export function Inspector({ placed, editable, caret, onEdit }: { placed: Placed | null; editable: boolean; caret: () => number; onEdit: (edit: Edit) => void }) {
  if (!placed) return <p className="muted">Select a clause to inspect it.</p>;
  const { clause, index, siblings, depth } = placed;
  const act = (label: string, type: Exclude<Edit["type"], "append" | "split" | "change">, disabled = false) => (
    <Button variant="quiet" disabled={disabled} onClick={() => onEdit({ type, id: clause.id })}>
      {label}
    </Button>
  );
  return (
    <section aria-label="Clause inspector" className="panel">
      <h3>{placed.path}</h3>
      <p className="muted m-0 text-sm">
        {SECTIONS[placed.section]}, level {depth + 1}. Permanent identifier <code data-testid="clause-id">{clause.id}</code>.{" "}
        {clause.source.length ? `Read from page ${[...new Set(clause.source.map((b) => b.page))].join(" and ")}.` : "Not linked to a place on the original."}
      </p>
      {editable && (
        <>
          <div className="field">
            <label htmlFor="label">Number as displayed</label>
            <input id="label" maxLength={20} value={clause.label} onChange={(e) => onEdit({ type: "change", id: clause.id, label: e.target.value })} />
          </div>
          <div className="row">
            {act("Move up", "up", index === 0)}
            {act("Move down", "down", index === siblings - 1)}
            {act("Indent", "indent", index === 0)}
            {act("Outdent", "outdent", depth === 0)}
            <Button variant="quiet" onClick={() => onEdit({ type: "split", id: clause.id, at: caret() })}>
              Split at cursor
            </Button>
            {act("Merge into previous", "merge", index === 0)}
            {act("Add after", "add")}
            {act("Remove", "remove")}
          </div>
        </>
      )}
    </section>
  );
}

export function Metadata({ content, roster, editable, onChange }: { content: Resolution; roster: DocumentDetail["roster"]; editable: boolean; onChange: (next: Resolution) => void }) {
  const match = matcher(roster);
  const [adding, setAdding] = useState<Partial<Record<PartyRole, string>>>({});
  const text = (key: "title" | "committee" | "agendaTopic" | "issuingBody", label: string) => (
    <div className="field">
      <label htmlFor={key}>{label}</label>
      <input id={key} value={content[key]} readOnly={!editable} onChange={(e) => onChange({ ...content, [key]: e.target.value })} />
    </div>
  );
  return (
    <section aria-label="Metadata" className="panel">
      {text("title", "Title")}
      {text("committee", "Committee, as written")}
      {text("agendaTopic", "Agenda topic, as written")}
      {text("issuingBody", "Issuing body line")}
      {(Object.keys(PARTY_ROLES) as PartyRole[]).map((role) => (
        <fieldset key={role} className="parties">
          <legend>
            {PARTY_ROLES[role]} ({content[role].length})
          </legend>
          <ul>
            {content[role].map((p, i) => (
              <li key={i} className="row">
                <span>
                  {p.text}
                  {p.delegationId === null && <b> (not matched)</b>}
                </span>
                {editable && (
                  <>
                    <select
                      aria-label={`Delegation for ${p.text}`}
                      value={p.delegationId ?? ""}
                      onChange={(e) => onChange({ ...content, [role]: content[role].map((q, j) => (j === i ? { ...q, delegationId: Number(e.target.value) || null } : q)) })}
                    >
                      <option value="">Not matched</option>
                      {roster.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                    <Button variant="quiet" aria-label={`Remove ${p.text} from ${PARTY_ROLES[role]}`} onClick={() => onChange({ ...content, [role]: content[role].filter((_, j) => j !== i) })}>
                      Remove
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {editable && (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const value = adding[role]?.trim();
                if (!value) return;
                onChange({ ...content, [role]: [...content[role], { text: value, delegationId: match(value) }] });
                setAdding({ ...adding, [role]: "" });
              }}
            >
              <input aria-label={`Add to ${PARTY_ROLES[role]}`} list="delegation-names" value={adding[role] ?? ""} onChange={(e) => setAdding({ ...adding, [role]: e.target.value })} />
              <Button variant="quiet" type="submit">
                Add
              </Button>
            </form>
          )}
        </fieldset>
      ))}
      <datalist id="delegation-names">
        {roster.map((d) => (
          <option key={d.id} value={d.name} />
        ))}
      </datalist>
    </section>
  );
}

const Words = ({ from, to }: { from: string; to: string }) => (
  <>
    {diffWords(from, to).map((part, i) => (part.added ? <ins key={i}>{part.value}</ins> : part.removed ? <del key={i}>{part.value}</del> : <span key={i}>{part.value}</span>))}
  </>
);

/** Every verified version, read only, with what changed from the one before. */
export function Versions({ document: doc }: { document: DocumentDetail }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const version = doc.versions.find((v) => v.number === (chosen ?? doc.versions.length));
  if (!version) return <p className="muted">No version has been verified yet.</p>;
  const before = doc.versions.find((v) => v.number === version.number - 1);
  const name = (id: number) => doc.roster.find((r) => r.id === id)?.name;
  const blocks = layout(version.content, name);
  const old = new Map((before ? layout(before.content, name) : []).map((b) => [b.clauseId ?? `${b.kind}:${b.label}`, b]));
  const kept = new Set(blocks.map((b) => b.clauseId ?? `${b.kind}:${b.label}`));
  return (
    <section aria-label="Version history" className="panel">
      <ul className="records">
        {doc.versions.map((v) => (
          <li key={v.number} className="row">
            <Button variant="quiet" aria-pressed={v.number === version.number} onClick={() => setChosen(v.number)}>
              Version {v.number}
            </Button>
            <span className="text-sm">
              {v.number === 1 ? "Registered baseline. " : ""}
              {v.kind === "amended" ? "Adoption recorded by" : "Verified by"} {v.approvedBy}, {new Date(v.approvedAt).toLocaleString("en-GB")}
              {v.note ? `. ${v.note}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <p className="m-0 text-sm" data-testid="signatory-record">
        Signatories at verification: {version.signatories.counted.length} counted, {version.signatories.needed} needed, {version.signatories.present} present at the roll call of session{" "}
        {version.signatories.sessionNumber}.
      </p>
      <div className="sheet blue">
        <div className="stock">
          <b>{version.kind === "amended" ? "Working text" : "Verified text"}, version {version.number}</b>
          <span>{doc.reference}</span>
        </div>
        {blocks.map((b, i) => {
          const was = old.get(b.clauseId ?? `${b.kind}:${b.label}`);
          return (
            <p key={i} className="version-block" data-kind={b.kind} style={{ marginLeft: b.depth * 24 }}>
              {b.kind === "meta" ? `${b.label}: ` : b.label ? `${b.label} ` : ""}
              {before ? <Words from={was?.text ?? ""} to={b.text} /> : b.text}
            </p>
          );
        })}
        {[...old].filter(([k]) => !kept.has(k)).map(([k, b]) => (
          <p key={k} className="version-block">
            <del>
              {b.label} {b.text}
            </del>
          </p>
        ))}
      </div>
      <div className="row">
        <a className="btn quiet" href={`/api/eb/documents/${doc.id}/export?format=txt&version=${version.number}`} download>
          Export as text
        </a>
        <a className="btn quiet" href={`/api/eb/documents/${doc.id}/export?format=json&version=${version.number}`} download>
          Export as JSON
        </a>
      </div>
    </section>
  );
}

const ACTIONS: Record<string, string> = {
  "document.submitted": "Submitted",
  "document.extracted": "Read from the file",
  "document.extraction_failed": "Could not be read",
  "document.corrected": "Corrected",
  "document.approved": "Verified",
  "document.correction_opened": "Correction opened",
  "document.correction_discarded": "Correction discarded",
  "document.retried": "Read again",
  "document.withdrawn": "Withdrawn",
};

export function History({ entries }: { entries: DocumentDetail["history"] }) {
  return (
    <section aria-label="Record of corrections" className="panel">
      <ol className="records">
        {entries.map((h) => (
          <li key={h.id}>
            <span>
              <b>{ACTIONS[h.action] ?? h.action}</b> by {h.actor}, {new Date(h.at).toLocaleString("en-GB")}
              {typeof h.detail?.reason === "string" ? `. ${h.detail.reason}` : ""}
            </span>
            {Array.isArray(h.detail?.changes) && (
              <ul className="changes">
                {(h.detail.changes as { what: string; from: string | null; to: string | null }[]).map((c, i) => (
                  <li key={i}>
                    {c.what}: <Words from={c.from ?? ""} to={c.to ?? ""} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
