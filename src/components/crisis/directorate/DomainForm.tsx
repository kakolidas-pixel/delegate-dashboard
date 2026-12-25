/** The fields of one record. Saving is left to the directorate. */
import { formatIndicator } from "@/lib/crisis/indicators";
import { OWN_KINDS, type Disclosure, type Kind } from "@/lib/crisis/types";
import type { EditorObject } from "@/server/crisis/editor";
import { Button, Field } from "../../ui";
import { Rules } from "../editor/Rules";
import { GeometryField } from "./GeometryField";
import { AVAILABILITIES, DOMAINS, type DomainKind, type FieldSpec } from "./fields";

export type DomainDraft = { entityId: string | null; seen: string | null; kind: DomainKind; delegationId: number | null; data: Record<string, unknown>; rules: Disclosure[] };
export type FileRef = { id: string; name: string };

export const titleOf = (o: { data: Record<string, unknown> }) => String(o.data.title ?? o.data.name ?? "Untitled");
const toLocal = (ms: number) => new Date(ms).toISOString().slice(0, 16);

export function DomainForm({
  form,
  objects,
  delegations,
  files,
  busy,
  onChange,
  onUpload,
  onSave,
  onClose,
  spec: override,
  saveLabel = "Save to draft",
}: {
  form: DomainDraft;
  objects: EditorObject[];
  delegations: { id: number; name: string }[];
  files: FileRef[];
  busy: boolean;
  onChange: (form: DomainDraft) => void;
  onUpload: (file: File) => void;
  onSave: () => void;
  onClose: () => void;
  /** Other fields than the usual ones for this kind. */
  spec?: { label: string; fields: FieldSpec[] };
  saveLabel?: string;
}) {
  const shape = override ?? DOMAINS[form.kind];
  const set = (key: string, value: unknown) => onChange({ ...form, data: { ...form.data, [key]: value } });
  const own = OWN_KINDS.includes(form.kind as Kind) && form.delegationId !== null;

  function control(spec: FieldSpec) {
    const id = `d-${spec.key}`;
    const value = form.data[spec.key];
    const picked = (Array.isArray(value) ? value : []) as (string | number)[];
    const checks = (options: { id: string | number; name: string }[], empty: string) => (
      <details key={spec.key}>
        <summary>
          {spec.label} ({picked.length})
        </summary>
        {spec.help && <p className="muted m-0">{spec.help}</p>}
        <div className="editor-checks">
          {options.map((o) => (
            <label key={o.id} className="check">
              <input type="checkbox" checked={picked.includes(o.id)} onChange={(e) => set(spec.key, e.target.checked ? [...picked, o.id] : picked.filter((x) => x !== o.id))} /> {o.name}
            </label>
          ))}
          {!options.length && <p className="muted m-0">{empty}</p>}
        </div>
      </details>
    );
    const records = (kinds: readonly Kind[] | "any") => objects.filter((o) => o.id !== form.entityId && (kinds === "any" || kinds.includes(o.kind))).map((o) => ({ id: o.id, name: `${titleOf(o)} (${o.kind.replaceAll("_", " ")})` }));

    switch (spec.type) {
      case "text":
        return <Field key={spec.key} id={id} label={spec.label} value={String(value ?? "")} onChange={(e) => set(spec.key, e.target.value)} />;
      case "number":
        return <Field key={spec.key} id={id} label={spec.label} type="number" value={String(value ?? "")} onChange={(e) => set(spec.key, e.target.value === "" ? undefined : Number(e.target.value))} step="any" />;
      case "money":
        return (
          <Field
            key={spec.key}
            id={id}
            label={spec.label}
            type="number"
            min="0"
            step="1"
            value={String(value ?? "")}
            help={typeof value === "number" ? formatIndicator(value, "usd") : undefined}
            onChange={(e) => set(spec.key, e.target.value === "" ? undefined : Number(e.target.value))}
          />
        );
      case "list": {
        const rows = (Array.isArray(value) ? value : []) as Record<string, unknown>[];
        const change = (i: number, patch: object) => set(spec.key, rows.map((r, j) => (i === j ? { ...r, ...patch } : r)));
        return (
          <fieldset key={spec.key}>
            <legend>{spec.label}</legend>
            {rows.map((row, i) => (
              <div key={i} className="row">
                {spec.columns.map((c) =>
                  Array.isArray(c.type) ? (
                    <div key={c.key} className="field">
                      <label htmlFor={`${id}-${i}-${c.key}`}>{c.label}</label>
                      <select id={`${id}-${i}-${c.key}`} value={String(row[c.key] ?? "")} onChange={(e) => change(i, { [c.key]: e.target.value })}>
                        {c.type.map(([v, label]) => (
                          <option key={v} value={v}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <Field
                      key={c.key}
                      id={`${id}-${i}-${c.key}`}
                      label={c.label}
                      type={c.type ?? "text"}
                      value={String(row[c.key] ?? "")}
                      onChange={(e) => change(i, { [c.key]: c.type === "number" && e.target.value !== "" ? Number(e.target.value) : e.target.value })}
                    />
                  ),
                )}
                <Button variant="quiet" onClick={() => set(spec.key, rows.filter((_, j) => j !== i))}>
                  Remove
                </Button>
              </div>
            ))}
            <Button variant="quiet" onClick={() => set(spec.key, [...rows, { ...spec.blank }])}>
              {spec.add}
            </Button>
          </fieldset>
        );
      }
      case "time":
        return (
          <Field
            key={spec.key}
            id={id}
            label={spec.label}
            type="datetime-local"
            value={typeof value === "number" && value ? toLocal(value) : ""}
            onChange={(e) => set(spec.key, e.target.value ? Date.parse(`${e.target.value}Z`) : undefined)}
          />
        );
      case "area":
        return (
          <div key={spec.key} className="field">
            <label htmlFor={id}>{spec.label}</label>
            <textarea id={id} rows={4} value={String(value ?? "")} onChange={(e) => set(spec.key, e.target.value)} />
          </div>
        );
      case "check":
        return (
          <label key={spec.key} className="check">
            <input type="checkbox" checked={Boolean(value)} onChange={(e) => set(spec.key, e.target.checked)} /> {spec.label}
          </label>
        );
      case "select":
      case "ref": {
        const options = spec.type === "select" ? spec.options : [["", "Not stated"] as [string, string], ...records(spec.kinds).map((r): [string, string] => [r.id, r.name])];
        return (
          <div key={spec.key} className="field">
            <label htmlFor={id}>{spec.label}</label>
            <select id={id} value={String(value ?? "")} onChange={(e) => set(spec.key, e.target.value || undefined)}>
              {options.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        );
      }
      case "refs":
        return checks(records(spec.kinds), "Nothing to choose yet.");
      case "delegations":
        return checks(delegations, "No delegation.");
      case "geometry":
        return <GeometryField key={spec.key} id={id} label={spec.label} value={value} onChange={(shape) => set(spec.key, shape)} />;
      case "trigger": {
        const trigger = (value ?? { type: "manual" }) as { type: string; at?: number; condition?: string };
        const timed = trigger.type === "conference_time" || trigger.type === "simulation_time";
        return (
          <fieldset key={spec.key}>
            <legend>{spec.label}</legend>
            <div className="field">
              <label htmlFor={id}>Trigger</label>
              <select
                id={id}
                value={trigger.type}
                onChange={(e) => {
                  const type = e.target.value;
                  set(spec.key, type === "manual" ? { type } : type === "conditional" ? { type, condition: "" } : { type, at: 0 });
                }}
              >
                <option value="manual">The Board</option>
                <option value="conference_time">A conference time</option>
                <option value="simulation_time">A simulation time</option>
                <option value="conditional">A condition</option>
              </select>
            </div>
            {timed && (
              <Field
                id={`${id}-at`}
                // Conference time is this device's clock; simulation time is written as UTC.
                label={trigger.type === "simulation_time" ? "Simulation time (UTC)" : "Conference time"}
                type="datetime-local"
                value={!trigger.at ? "" : toLocal(trigger.type === "simulation_time" ? trigger.at : trigger.at - new Date(trigger.at).getTimezoneOffset() * 60_000)}
                onChange={(e) => set(spec.key, { ...trigger, at: e.target.value ? Date.parse(trigger.type === "simulation_time" ? `${e.target.value}Z` : e.target.value) : 0 })}
              />
            )}
            {trigger.type === "conditional" && <Field id={`${id}-condition`} label="Condition" value={trigger.condition ?? ""} onChange={(e) => set(spec.key, { ...trigger, condition: e.target.value })} />}
            <p className="muted m-0">{spec.help ?? "Nothing fires by itself. Events are kept for the Board to act on."}</p>
          </fieldset>
        );
      }
      case "files":
        return (
          <fieldset key={spec.key}>
            <legend>{spec.label}</legend>
            {checks(files, "No file has been uploaded.")}
            <div className="field">
              <label htmlFor={id}>Upload a PDF, PNG or JPEG (10 MB at most)</label>
              <input
                id={id}
                type="file"
                accept="application/pdf,image/png,image/jpeg"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUpload(file);
                  e.target.value = "";
                }}
              />
            </div>
          </fieldset>
        );
      case "services": {
        const rows = (Array.isArray(value) ? value : []) as { name: string; availability: string }[];
        const change = (i: number, patch: object) => set(spec.key, rows.map((r, j) => (i === j ? { ...r, ...patch } : r)));
        return (
          <fieldset key={spec.key}>
            <legend>{spec.label}</legend>
            {rows.map((row, i) => (
              <div key={i} className="row">
                <Field id={`${id}-${i}`} label="Service" value={row.name} onChange={(e) => change(i, { name: e.target.value })} />
                <div className="field">
                  <label htmlFor={`${id}-${i}-state`}>Availability</label>
                  <select id={`${id}-${i}-state`} value={row.availability} onChange={(e) => change(i, { availability: e.target.value })}>
                    {AVAILABILITIES.map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <Button variant="quiet" onClick={() => set(spec.key, rows.filter((_, j) => j !== i))}>
                  Remove
                </Button>
              </div>
            ))}
            <Button variant="quiet" onClick={() => set(spec.key, [...rows, { name: "", availability: "available" }])}>
              Add a service
            </Button>
          </fieldset>
        );
      }
    }
  }

  return (
    <form
      className="panel"
      aria-label="Record"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <h2 className="editorial-heading">
        {form.entityId ? "Edit" : "New"} {shape.label}
      </h2>
      {(OWN_KINDS.includes(form.kind as Kind) || form.kind === "development") && (
        <div className="field">
          <label htmlFor="d-owner">{form.kind === "development" ? "Country concerned" : "Belongs to"}</label>
          <select id="d-owner" value={form.delegationId ?? ""} onChange={(e) => onChange({ ...form, delegationId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">No delegation</option>
            {delegations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {shape.fields.map(control)}
      <Rules rules={form.rules} delegations={delegations} own={own} report={form.kind === "intelligence"} drawing={null} onChange={(rules) => onChange({ ...form, rules })} />
      <div className="row">
        <Button type="submit" disabled={busy}>
          {saveLabel}
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
