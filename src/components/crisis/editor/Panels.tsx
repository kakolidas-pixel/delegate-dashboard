"use client";

/**
 * Formatted creation panels for the World Editor:
 * - Add a Unit visual 4x2 icon grid (matches unit creation mockup)
 * - Zone form with Controlled by pills, Seen by segmented control, and Colour swatches
 * Styled strictly with existing design-system tokens.
 */
import { useState } from "react";
import type { Disclosure } from "@/lib/crisis/types";
import { Button, Field } from "../../ui";
import { UnitIcon } from "../shell/NavIcons";
import { TOOL_GROUPS, type Form, type Tool } from "./form";

export const UNIT_KINDS = [
  { id: "army", label: "Army", tool: "formation" as Tool, echelon: "Army" },
  { id: "navy", label: "Navy", tool: "formation" as Tool, echelon: "Navy" },
  { id: "air", label: "Air force", tool: "formation" as Tool, echelon: "Air force" },
  { id: "missiles", label: "Missiles", tool: "formation" as Tool, echelon: "Missile unit" },
  { id: "base", label: "Base", tool: "installation" as Tool, echelon: "Base" },
  { id: "spy", label: "Spy", tool: "intelligence" as Tool, echelon: "Intelligence" },
  { id: "submarine", label: "Submarine", tool: "formation" as Tool, echelon: "Submarine" },
  { id: "custom", label: "Custom", tool: "formation" as Tool, echelon: "" },
] as const;

export const ZONE_SWATCHES = [
  "#c0392b", "#e67e22", "#d4ac0d", "#6ab04c", "#27ae60", "#00897b", "#0097a7", "#2980b9", "#1e3a8a",
  "#5e35b1", "#8e44ad", "#d81b60", "#ad1457", "#ff7043", "#6d4c41", "#827717", "#455a64", "#607d8b",
] as const;

export function UnitPicker({
  onPickUnit,
  onPickTool,
  onClose,
}: {
  onPickUnit: (unit: (typeof UNIT_KINDS)[number]) => void;
  onPickTool: (tool: Tool) => void;
  onClose?: () => void;
}) {
  const [showPresets, setShowPresets] = useState(false);

  return (
    <section className="panel unit-picker" aria-label="Add a Unit">
      <div className="panel-card-head">
        <h2 className="editorial-heading">Add a Unit</h2>
        {onClose && (
          <Button variant="quiet" aria-label="Close" onClick={onClose}>
            ×
          </Button>
        )}
      </div>
      <p className="muted m-0 text-sm">Choose what kind of unit, then click the map to place it.</p>
      <div className="unit-grid" role="group" aria-label="Unit types">
        {UNIT_KINDS.map((unit) => (
          <button key={unit.id} type="button" className="unit-tile" onClick={() => onPickUnit(unit)}>
            <UnitIcon kind={unit.id} />
            <span>{unit.label}</span>
          </button>
        ))}
      </div>
      <div className="row">
        <Button variant="quiet" aria-expanded={showPresets} onClick={() => setShowPresets((s) => !s)}>
          {showPresets ? "Hide presets" : "Start from a preset"}
        </Button>
      </div>
      {showPresets && (
        <div className="unit-presets">
          {TOOL_GROUPS.map(([group, tools]) => (
            <div key={group} className="unit-preset-group">
              <span className="unit-preset-title">{group}</span>
              <div className="unit-preset-list">
                {tools.map(([tool, label]) => (
                  <button key={tool} type="button" className="unit-preset-btn" onClick={() => onPickTool(tool)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

type SeenMode = "everyone" | "chosen" | "staff";

export function currentSeenMode(rules: Disclosure[]): SeenMode {
  if (!rules.length) return "staff";
  const all = rules.find((r) => r.audience === "all" || r.audience === "public");
  if (all && all.level === "full") return "everyone";
  if (rules.some((r) => r.audience === "selected" || r.audience === "all_except")) return "chosen";
  return "staff";
}

export function ZoneFormExtras({
  form,
  delegations,
  onChange,
}: {
  form: Form;
  delegations: { id: number; name: string }[];
  onChange: (patch: Partial<Form>) => void;
}) {
  const [pickingOther, setPickingOther] = useState(false);
  const mode = currentSeenMode(form.rules);
  const selectedColor = typeof form.base.color === "string" ? form.base.color : "";
  const primaryDelegation = delegations.find((d) => d.name === form.controller || d.id === form.delegationId);

  function setSeen(next: SeenMode) {
    if (next === "staff") {
      onChange({ rules: [] });
    } else if (next === "everyone") {
      onChange({ rules: [{ audience: "all", delegations: [], level: "full" }] });
    } else {
      const existing = form.rules.find((r) => r.audience === "selected");
      onChange({
        rules: existing ? [existing] : [{ audience: "selected", delegations: delegations.slice(0, 1).map((d) => d.id), level: "full" }],
      });
    }
  }

  return (
    <>
      <div className="zone-field">
        <span className="zone-label">Controlled by</span>
        <div className="zone-controller-box">
          <div className="zone-pills">
            {primaryDelegation && (
              <button
                type="button"
                className="zone-pill"
                aria-pressed={form.controller === primaryDelegation.name}
                onClick={() => onChange({ controller: primaryDelegation.name, delegationId: primaryDelegation.id })}
              >
                {primaryDelegation.name}
              </button>
            )}
            <button
              type="button"
              className="zone-pill"
              aria-pressed={!form.controller}
              onClick={() => onChange({ controller: "", delegationId: null })}
            >
              Nobody
            </button>
          </div>
          {!pickingOther ? (
            <button type="button" className="zone-other-btn" onClick={() => setPickingOther(true)}>
              + Someone else...
            </button>
          ) : (
            <div className="field">
              <label htmlFor="zone-ctrl-select" className="sr-only">Choose controlling delegation</label>
              <select
                id="zone-ctrl-select"
                value={form.controller}
                onChange={(e) => {
                  const found = delegations.find((d) => d.name === e.target.value);
                  onChange({ controller: e.target.value, delegationId: found?.id ?? null });
                  setPickingOther(false);
                }}
              >
                <option value="">Nobody</option>
                {delegations.map((d) => (
                  <option key={d.id} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      <div className="zone-field">
        <span className="zone-label">Seen by</span>
        <div className="zone-segmented" role="group" aria-label="Zone visibility">
          <button type="button" aria-pressed={mode === "everyone"} onClick={() => setSeen("everyone")}>
            Everyone
          </button>
          <button type="button" aria-pressed={mode === "chosen"} onClick={() => setSeen("chosen")}>
            Chosen cabinets
          </button>
          <button type="button" aria-pressed={mode === "staff"} onClick={() => setSeen("staff")}>
            Staff only
          </button>
        </div>
      </div>

      <div className="zone-field">
        <span className="zone-label">Colour</span>
        <div className="zone-swatches" role="group" aria-label="Zone colour">
          {ZONE_SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              className="zone-swatch"
              style={{ backgroundColor: swatch }}
              aria-label={`Colour ${swatch}`}
              aria-pressed={selectedColor === swatch}
              onClick={() => onChange({ base: { ...form.base, color: swatch } })}
            />
          ))}
        </div>
      </div>

      <p className="muted m-0 text-sm">
        Click the map to place corners in order. Drag a corner to move it. A zone never changes who holds the land.
      </p>
    </>
  );
}

export function ZoneNameAndDescription({
  form,
  onChange,
}: {
  form: Form;
  onChange: (patch: Partial<Form>) => void;
}) {
  return (
    <>
      <Field id="f-name" label="Name" value={form.name} onChange={(e) => onChange({ name: e.target.value })} />
      <div className="field">
        <label htmlFor="f-note">Description</label>
        <textarea id="f-note" rows={3} value={form.note} onChange={(e) => onChange({ note: e.target.value })} />
      </div>
    </>
  );
}
