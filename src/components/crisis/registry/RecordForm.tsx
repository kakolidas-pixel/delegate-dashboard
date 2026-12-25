/** The fields of one registry record. Saving is left to the registry. */
import { FORMATION_TYPES, hierarchy, READINESS, unassigned } from "@/lib/crisis/registry";
import { UNMANNED_DOMAINS, UNMANNED_ROLES } from "@/lib/crisis/types";
import type { EditorObject } from "@/server/crisis/editor";
import { Button, Field } from "../../ui";
import { isInstallation, nameOf } from "../RegisterView";
import { Rules } from "../editor/Rules";
import { LISTS, type Form } from "./form";

const CONDITIONS = ["operational", "degraded", "disabled", "destroyed"];
const HEADINGS = { national_profile: "national profile", formation: "formation", equipment: "equipment", geo_feature: "installation" } as const;

export function RecordForm({
  form,
  own,
  places,
  delegations,
  busy,
  onChange,
  onSave,
  onClose,
}: {
  form: Form;
  /** The country's records as drafted. */
  own: EditorObject[];
  /** Every place a formation may be stationed. */
  places: EditorObject[];
  delegations: { id: number; name: string }[];
  busy: boolean;
  onChange: (form: Form) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const v = form.values;
  const set = (key: string, value: string) => onChange({ ...form, values: { ...v, [key]: value } });
  const field = (key: string, label: string, props: { type?: string; help?: string } = {}) => <Field id={`r-${key}`} label={label} value={v[key] ?? ""} onChange={(e) => set(key, e.target.value)} {...props} />;
  const area = (key: string, label: string, rows = 3, help?: string) => (
    <div className="field">
      <label htmlFor={`r-${key}`}>{label}</label>
      <textarea id={`r-${key}`} rows={rows} value={v[key] ?? ""} onChange={(e) => set(key, e.target.value)} />
      {help && <span className="help">{help}</span>}
    </div>
  );
  const select = (key: string, label: string, options: [string, string][], fallback: string) => (
    <div className="field">
      <label htmlFor={`r-${key}`}>{label}</label>
      <select id={`r-${key}`} value={v[key] ?? fallback} onChange={(e) => set(key, e.target.value)}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
  const formations = own.filter((o) => o.kind === "formation");
  const tree = hierarchy(formations).map(({ record, depth }): [string, string] => [record.id, `${"– ".repeat(depth)}${nameOf(record)}`]);
  const terms = (own.find((o) => o.kind === "national_profile")?.data.echelons as { term: string }[] | undefined) ?? [];
  const state = (
    <>
      {select("condition", "Condition", CONDITIONS.map((c) => [c, c]), "operational")}
      {select("readiness", "Readiness", Object.entries(READINESS), "ready")}
    </>
  );
  const held = form.allocations.map((a) => ({ formationId: a.formationId, quantity: Number(a.quantity) || 0 }));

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
        {form.entityId ? "Edit" : "New"} {HEADINGS[form.kind]}
      </h2>
      {field("name", form.kind === "national_profile" ? "Country name" : "Name")}

      {form.kind === "national_profile" && (
        <>
          {field("officialName", "Official name")}
          {field("capital", "Capital")}
          {area("government", "Government structure")}
          {area("briefing", "Initial national briefing", 5)}
          {Object.entries(LISTS).map(([id, list]) => (
            <div key={id}>{area(id, list.label, 5, `One to a line. ${list.help}`)}</div>
          ))}
        </>
      )}

      {form.kind === "formation" && (
        <>
          <Field id="r-echelon" label="Echelon (local term)" list="r-terms" value={v.echelon ?? ""} onChange={(e) => set("echelon", e.target.value)} />
          <datalist id="r-terms">
            {terms.map((t) => (
              <option key={t.term} value={t.term} />
            ))}
          </datalist>
          {select("type", "Type", [["", "From the echelon term"], ...Object.entries(FORMATION_TYPES).map(([id, t]): [string, string] => [id, t.label])], "")}
          {select("parentId", "Sits under", [["", "Nothing: top level"], ...tree.filter(([id]) => id !== form.entityId)], "")}
          {select("locationId", "Stationed at", [["", "Not stated"], ...places.map((p): [string, string] => [p.id, nameOf(p)])], "")}
          <fieldset>
            <legend>Associated installations</legend>
            <div className="editor-checks">
              {own.filter(isInstallation).map((i) => (
                <label key={i.id} className="check">
                  <input
                    type="checkbox"
                    checked={form.installationIds.includes(i.id!)}
                    onChange={(e) => onChange({ ...form, installationIds: e.target.checked ? [...form.installationIds, i.id!] : form.installationIds.filter((x) => x !== i.id) })}
                  />{" "}
                  {nameOf(i)}
                </label>
              ))}
              {!own.some(isInstallation) && <p className="muted m-0">None recorded.</p>}
            </div>
          </fieldset>
          {state}
          {select("available", "Availability", [["true", "Available"], ["false", "Not available"]], "true")}
          {field("heritage", "Historical identity", { help: "Publicly documented history only. Everything operational here is fictional." })}
          {area("note", "Note")}
        </>
      )}

      {form.kind === "equipment" && (
        <>
          {field("category", "Category")}
          {select("domain", "Unmanned system", [["", "No: crewed or other equipment"], ...UNMANNED_DOMAINS.map((d): [string, string] => [d, `Unmanned: ${d}`])], "")}
          {v.domain ? select("role", "Unmanned role", UNMANNED_ROLES.map((r): [string, string] => [r, r]), "reconnaissance") : null}
          {field("quantity", "Quantity held", { type: "number" })}
          {field("unavailable", "Of which unavailable", { type: "number" })}
          <fieldset>
            <legend>Assignments</legend>
            {form.allocations.map((a, i) => {
              const change = (patch: Partial<typeof a>) => onChange({ ...form, allocations: form.allocations.map((x, j) => (i === j ? { ...x, ...patch } : x)) });
              return (
                <div key={i} className="row">
                  <div className="field">
                    <label htmlFor={`r-to-${i}`}>Formation</label>
                    <select id={`r-to-${i}`} value={a.formationId} onChange={(e) => change({ formationId: e.target.value })}>
                      <option value="">Choose</option>
                      {tree.map(([id, text]) => (
                        <option key={id} value={id} disabled={id !== a.formationId && form.allocations.some((x) => x.formationId === id)}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Field id={`r-n-${i}`} label="Number" type="number" min="1" value={a.quantity} onChange={(e) => change({ quantity: e.target.value })} />
                  <Button variant="quiet" onClick={() => onChange({ ...form, allocations: form.allocations.filter((_, j) => j !== i) })}>
                    Remove
                  </Button>
                </div>
              );
            })}
            <Button variant="quiet" disabled={!formations.length} onClick={() => onChange({ ...form, allocations: [...form.allocations, { formationId: "", quantity: "1" }] })}>
              Assign to a formation
            </Button>
            <p className="m-0" role="status">
              Unassigned: {unassigned({ quantity: Number(v.quantity) || 0, allocations: held })}
            </p>
          </fieldset>
          {state}
          {area("note", "Note")}
        </>
      )}

      {form.kind === "geo_feature" && (
        <>
          {field("category", "Type of installation")}
          {field("latitude", "Latitude (fictional position)")}
          {field("longitude", "Longitude")}
          {select("condition", "Condition", CONDITIONS.map((c) => [c, c]), "operational")}
          {area("note", "Note")}
        </>
      )}

      <Rules rules={form.rules} delegations={delegations} own drawing={null} onChange={(rules) => onChange({ ...form, rules })} />
      {form.kind === "national_profile" && <p className="muted m-0">A full disclosure to another audience sends the whole profile, records included.</p>}

      <div className="row">
        <Button type="submit" disabled={busy}>
          Save to draft
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
