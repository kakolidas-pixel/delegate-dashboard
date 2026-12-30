"use client";

/**
 * "Add a Resource" catalog picker matching the reference layout:
 * Category filter pills, dense card grid with already-added checkmarks,
 * right-side detail/configuration panel, and "+ Your own" custom resource button.
 * Saves new equipment records through the existing draft/registry flow.
 */
import { useMemo, useState } from "react";
import type { EditorObject } from "@/server/crisis/editor";
import { Dialog } from "../../Dialog";
import { Button, Field } from "../../ui";
import { nameOf } from "../RegisterView";
import { ResourceIcon } from "../shell/NavIcons";

export type ResourcePreset = {
  id: string;
  name: string;
  category: "shared" | "map" | "military" | "money" | "people" | "intelligence" | "science" | "other";
  categoryLabel: string;
  defaultQty: number;
  unit: string;
};

export const RESOURCE_CATEGORIES = [
  { id: "all", label: "All" },
  { id: "shared", label: "Shared total" },
  { id: "map", label: "From the map" },
  { id: "military", label: "Military" },
  { id: "money", label: "Money and supplies" },
  { id: "people", label: "People and politics" },
  { id: "intelligence", label: "Intelligence" },
  { id: "science", label: "Science and health" },
  { id: "other", label: "Other" },
] as const;

export const RESOURCE_PRESETS: ResourcePreset[] = [
  { id: "world-opinion", name: "World opinion", category: "shared", categoryLabel: "Shared total", defaultQty: 100, unit: "% to divide" },
  { id: "popular-support-shared", name: "Support of the people", category: "shared", categoryLabel: "Shared total", defaultQty: 100, unit: "% to divide" },
  { id: "seats-parliament", name: "Seats in parliament", category: "shared", categoryLabel: "Shared total", defaultQty: 200, unit: "seats to divide" },
  { id: "population", name: "Population", category: "shared", categoryLabel: "Shared total", defaultQty: 50, unit: "million people" },
  { id: "oil-fields", name: "Oil fields", category: "map", categoryLabel: "From the map", defaultQty: 20, unit: "fields" },
  { id: "trade-routes", name: "Trade routes", category: "map", categoryLabel: "From the map", defaultQty: 12, unit: "routes" },
  { id: "land-held", name: "Land held", category: "map", categoryLabel: "From the map", defaultQty: 1, unit: "map count" },
  { id: "troops", name: "Troops", category: "military", categoryLabel: "Military", defaultQty: 200, unit: "thousand troops" },
  { id: "conventional-troops", name: "Conventional troops", category: "military", categoryLabel: "Military", defaultQty: 400, unit: "thousand troops" },
  { id: "infantry-troops", name: "Infantry troops", category: "military", categoryLabel: "Military", defaultQty: 150, unit: "thousand men" },
  { id: "infantry-divisions", name: "Infantry divisions", category: "military", categoryLabel: "Military", defaultQty: 60, unit: "divisions" },
  { id: "armed-forces", name: "Armed forces", category: "military", categoryLabel: "Military", defaultQty: 150, unit: "thousand personnel" },
  { id: "artillery", name: "Artillery", category: "military", categoryLabel: "Military", defaultQty: 400, unit: "guns" },
  { id: "tanks", name: "Tanks", category: "military", categoryLabel: "Military", defaultQty: 2000, unit: "tanks" },
  { id: "aircraft", name: "Aircraft", category: "military", categoryLabel: "Military", defaultQty: 150, unit: "aircraft" },
  { id: "fighters", name: "Fighters and bombers", category: "military", categoryLabel: "Military", defaultQty: 1500, unit: "aircraft" },
  { id: "warships", name: "Warships", category: "military", categoryLabel: "Military", defaultQty: 25, unit: "ships" },
  { id: "naval-fleet", name: "Naval fleet", category: "military", categoryLabel: "Military", defaultQty: 120, unit: "ships" },
  { id: "nuclear-warheads", name: "Nuclear warheads", category: "military", categoryLabel: "Military", defaultQty: 10, unit: "warheads" },
  { id: "missiles", name: "Intercontinental missiles", category: "military", categoryLabel: "Military", defaultQty: 500, unit: "missiles" },
  { id: "arms-ammo", name: "Arms and ammunition", category: "military", categoryLabel: "Military", defaultQty: 800, unit: "crates" },
  { id: "cyber-teams", name: "Cyber teams", category: "intelligence", categoryLabel: "Intelligence", defaultQty: 8, unit: "teams" },
  { id: "budget", name: "Budget", category: "money", categoryLabel: "Money and supplies", defaultQty: 5000, unit: "$m" },
  { id: "trade-income", name: "Trade income", category: "money", categoryLabel: "Money and supplies", defaultQty: 400, unit: "$m per month" },
  { id: "foreign-aid", name: "Foreign aid budget", category: "money", categoryLabel: "Money and supplies", defaultQty: 20, unit: "$bn" },
  { id: "defence-budget", name: "Defence budget", category: "money", categoryLabel: "Money and supplies", defaultQty: 40, unit: "$bn" },
  { id: "emergency-budget", name: "Emergency budget", category: "money", categoryLabel: "Money and supplies", defaultQty: 2000, unit: "$m" },
  { id: "space-budget", name: "Space budget", category: "science", categoryLabel: "Science and health", defaultQty: 5, unit: "$bn" },
  { id: "treasury", name: "Treasury", category: "money", categoryLabel: "Money and supplies", defaultQty: 200, unit: "million" },
  { id: "oil-reserves", name: "Oil reserves", category: "money", categoryLabel: "Money and supplies", defaultQty: 120, unit: "million barrels" },
  { id: "fuel", name: "Fuel", category: "money", categoryLabel: "Money and supplies", defaultQty: 80, unit: "million barrels" },
  { id: "food-supplies", name: "Food and supplies", category: "money", categoryLabel: "Money and supplies", defaultQty: 4, unit: "months of supply" },
  { id: "factory-output", name: "Factory output", category: "money", categoryLabel: "Money and supplies", defaultQty: 100, unit: "% capacity" },
  { id: "public-approval", name: "Public approval", category: "people", categoryLabel: "People and politics", defaultQty: 60, unit: "%" },
  { id: "allied-support", name: "Allied support", category: "people", categoryLabel: "People and politics", defaultQty: 50, unit: "%" },
  { id: "allies", name: "Allies", category: "people", categoryLabel: "People and politics", defaultQty: 3, unit: "allies" },
  { id: "political-capital", name: "Political capital", category: "people", categoryLabel: "People and politics", defaultQty: 10, unit: "points" },
  { id: "diplomatic-capital", name: "Diplomatic capital", category: "people", categoryLabel: "People and politics", defaultQty: 10, unit: "points" },
  { id: "recon-satellites", name: "Recon satellites", category: "science", categoryLabel: "Science and health", defaultQty: 6, unit: "satellites" },
  { id: "drones", name: "Unmanned drones", category: "intelligence", categoryLabel: "Intelligence", defaultQty: 40, unit: "drones" },
  { id: "medical-stockpile", name: "Medical stockpiles", category: "science", categoryLabel: "Science and health", defaultQty: 100, unit: "% readiness" },
  { id: "custom-reserve", name: "Strategic reserve", category: "other", categoryLabel: "Other", defaultQty: 10, unit: "units" },
];

export function ResourceCatalog({
  open,
  onClose,
  existing,
  busy,
  countryName,
  onAdd,
}: {
  open: boolean;
  onClose: () => void;
  /** The current country's records to mark already-added resources. */
  existing: EditorObject[];
  busy: boolean;
  countryName: string;
  onAdd: (payload: { name: string; category: string; quantity: number; note: string }) => Promise<boolean>;
}) {
  const [filter, setFilter] = useState<string>("all");
  const [selected, setSelected] = useState<ResourcePreset | null>(null);
  const [customMode, setCustomMode] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Military");
  const [quantity, setQuantity] = useState("10");
  const [note, setNote] = useState("");

  const existingNames = useMemo(
    () => new Set(existing.filter((o) => o.kind === "equipment").map((o) => nameOf(o).trim().toLowerCase())),
    [existing],
  );

  const visible = useMemo(
    () => (filter === "all" ? RESOURCE_PRESETS : RESOURCE_PRESETS.filter((p) => p.category === filter)),
    [filter],
  );

  function pickPreset(preset: ResourcePreset) {
    setCustomMode(false);
    setSelected(preset);
    setName(preset.name);
    setCategory(preset.categoryLabel);
    setQuantity(String(preset.defaultQty));
    setNote(preset.unit);
  }

  function startCustom() {
    setSelected(null);
    setCustomMode(true);
    setName("");
    setCategory("Other");
    setQuantity("1");
    setNote("");
  }

  async function submit() {
    const qty = Math.max(0, Math.round(Number(quantity) || 0));
    if (!name.trim()) return;
    const ok = await onAdd({ name: name.trim(), category: category.trim() || "Other", quantity: qty, note: note.trim() });
    if (ok) {
      setSelected(null);
      setCustomMode(false);
      setName("");
      setNote("");
    }
  }

  return (
    <Dialog open={open} onClose={onClose} label="Add a Resource">
      <div className="res-modal">
        <div className="res-modal-head">
          <div className="res-modal-title">
            <ResourceIcon category="other" />
            <h2 className="editorial-heading">Add a Resource</h2>
            {countryName && <span className="muted text-sm">· {countryName}</span>}
          </div>
          <div className="row">
            <Button variant="quiet" onClick={startCustom}>
              + Your own
            </Button>
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>

        <div className="res-filters" role="group" aria-label="Resource categories">
          {RESOURCE_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className="res-filter-pill"
              aria-pressed={filter === cat.id}
              onClick={() => setFilter(cat.id)}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="res-body">
          <div className="res-grid" role="list" aria-label="Available resources">
            {visible.map((preset) => {
              const added = existingNames.has(preset.name.toLowerCase());
              const isSelected = selected?.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="listitem"
                  className="res-card"
                  data-added={added ? "" : undefined}
                  aria-pressed={isSelected}
                  onClick={() => pickPreset(preset)}
                >
                  <span className="res-card-icon" aria-hidden="true">
                    {added ? "✓" : <ResourceIcon category={preset.category} />}
                  </span>
                  <span className="res-card-text">
                    <b>{preset.name}</b>
                    <small>
                      {preset.defaultQty.toLocaleString("en-US")} {preset.unit}
                    </small>
                  </span>
                </button>
              );
            })}
          </div>

          <aside className="res-detail" aria-label="Selected resource">
            {!selected && !customMode ? (
              <p className="muted m-0">Pick a resource.</p>
            ) : (
              <form
                className="panel"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <h3 className="editorial-heading">{customMode ? "Custom resource" : selected!.name}</h3>
                <Field id="res-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} />
                <Field id="res-cat" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} />
                <Field id="res-qty" label="Starting quantity" type="number" min="0" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
                <Field id="res-note" label="Unit or note" value={note} onChange={(e) => setNote(e.target.value)} />
                <div className="row">
                  <Button type="submit" disabled={busy || !name.trim()}>
                    Add to draft
                  </Button>
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setSelected(null);
                      setCustomMode(false);
                    }}
                  >
                    Clear
                  </Button>
                </div>
              </form>
            )}
          </aside>
        </div>
      </div>
    </Dialog>
  );
}
