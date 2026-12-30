"use client";

/**
 * Chair edit card modal for a delegation/character, formatted after the reference mockup:
 * Header: large circular initials avatar, name, title, status pill, close button.
 * Tabs: Profile | Resources | Records
 * Includes inline Resource Changes right inside the card (as requested by the user).
 * Bottom bar: quick action buttons on left, Close + Save on right.
 * Strictly styled with the existing design-system tokens.
 */
import { useMemo, useState } from "react";
import type { EditorObject } from "@/server/crisis/editor";
import { Dialog } from "../../Dialog";
import { Button, Field } from "../../ui";
import { nameOf } from "../RegisterView";

export function initialsOf(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0]!}${words[1]![0]!}`.toUpperCase();
  return name.trim().slice(0, 2).toUpperCase() || "??";
}

type CardTab = "profile" | "resources" | "records";

export function DelegateCardModal({
  open,
  onClose,
  delegation,
  profile,
  own,
  editing,
  busy,
  onSaveProfile,
  onUpdateResourceQty,
  onOpenResourceCatalog,
  onAddFormation,
  onEditRecord,
}: {
  open: boolean;
  onClose: () => void;
  delegation: { id: number; name: string } | null;
  profile: EditorObject | undefined;
  own: EditorObject[];
  editing: boolean;
  busy: boolean;
  onSaveProfile: (patch: { name: string; officialName: string; capital: string; government: string; briefing: string }) => Promise<boolean>;
  onUpdateResourceQty: (record: EditorObject, nextQuantity: number) => Promise<boolean>;
  onOpenResourceCatalog: () => void;
  onAddFormation: () => void;
  onEditRecord: (record: EditorObject) => void;
}) {
  const [tab, setTab] = useState<CardTab>("profile");
  const d = useMemo(() => profile?.data ?? {}, [profile]);
  const [name, setName] = useState(String(d.name ?? delegation?.name ?? ""));
  const [officialName, setOfficialName] = useState(String(d.officialName ?? ""));
  const [capital, setCapital] = useState(String(d.capital ?? ""));
  const [government, setGovernment] = useState(String(d.government ?? ""));
  const [briefing, setBriefing] = useState(String(d.briefing ?? ""));
  const [staffNote, setStaffNote] = useState("");
  const [pendingQty, setPendingQty] = useState<Record<string, string>>({});

  const resources = useMemo(() => own.filter((o) => o.kind === "equipment"), [own]);
  const formations = useMemo(() => own.filter((o) => o.kind === "formation"), [own]);

  if (!delegation) return null;

  async function saveProfile() {
    const ok = await onSaveProfile({
      name: name.trim() || delegation!.name,
      officialName: officialName.trim(),
      capital: capital.trim(),
      government: government.trim(),
      briefing: briefing.trim(),
    });
    if (ok) onClose();
  }

  return (
    <Dialog open={open} onClose={onClose} label={`Edit ${delegation.name}`}>
      <div className="del-card">
        <div className="del-card-head">
          <div className="del-avatar" aria-hidden="true">
            {initialsOf(name || delegation.name)}
          </div>
          <div className="del-head-fields">
            <input
              className="del-name-input"
              aria-label="Delegation name"
              value={name}
              disabled={!editing}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              className="del-title-input"
              aria-label="Official title"
              placeholder="Title / official designation"
              value={officialName}
              disabled={!editing}
              onChange={(e) => setOfficialName(e.target.value)}
            />
            <div className="del-meta-row">
              <span className="del-badge">{profile ? "Profile active" : "No profile yet"}</span>
              <span className="del-badge">{resources.length} resources</span>
              <span className="del-badge">{formations.length} formations</span>
            </div>
          </div>
          <Button variant="quiet" aria-label="Close" onClick={onClose}>
            ×
          </Button>
        </div>

        <div className="del-tabs" role="tablist" aria-label="Delegate card sections">
          <button type="button" role="tab" aria-selected={tab === "profile"} onClick={() => setTab("profile")}>
            Profile
          </button>
          <button type="button" role="tab" aria-selected={tab === "resources"} onClick={() => setTab("resources")}>
            Resources ({resources.length})
          </button>
          <button type="button" role="tab" aria-selected={tab === "records"} onClick={() => setTab("records")}>
            Formations &amp; Records ({own.length})
          </button>
        </div>

        <div className="del-card-body">
          {tab === "profile" && (
            <div className="del-section">
              <div className="del-grid-2">
                <div className="field">
                  <label htmlFor="dc-briefing">Bio / National briefing</label>
                  <textarea id="dc-briefing" rows={4} disabled={!editing} value={briefing} onChange={(e) => setBriefing(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="dc-gov">Government structure / Powers</label>
                  <textarea id="dc-gov" rows={4} disabled={!editing} value={government} onChange={(e) => setGovernment(e.target.value)} />
                </div>
              </div>
              <div className="del-grid-2">
                <Field id="dc-capital" label="Capital / Location" disabled={!editing} value={capital} onChange={(e) => setCapital(e.target.value)} />
                <div className="field">
                  <label htmlFor="dc-status">Status note</label>
                  <input id="dc-status" disabled value={editing ? "Editing in active draft" : "Start a draft to edit"} />
                </div>
              </div>
              <div className="del-staff-box">
                <span className="del-staff-label">Staff only. The delegate never sees these</span>
                <div className="field">
                  <label htmlFor="dc-staff-notes">Chair notes (session scratchpad)</label>
                  <textarea
                    id="dc-staff-notes"
                    rows={3}
                    placeholder="Private notes kept while this card is open…"
                    value={staffNote}
                    onChange={(e) => setStaffNote(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}

          {tab === "resources" && (
            <div className="del-section">
              <div className="panel-card-head">
                <p className="muted m-0 text-sm">
                  Adjust resource quantities in the active draft or add new resources from the catalog.
                </p>
                {editing && (
                  <Button variant="quiet" onClick={onOpenResourceCatalog}>
                    + Add resource
                  </Button>
                )}
              </div>
              {!resources.length ? (
                <p className="muted m-0">No resources recorded for {delegation.name} yet.</p>
              ) : (
                <ul className="records">
                  {resources.map((res) => {
                    const currentQty = Number(res.data.quantity ?? 0);
                    const draftVal = pendingQty[res.id] ?? String(currentQty);
                    const nextNum = Math.max(0, Math.round(Number(draftVal) || 0));
                    const changed = draftVal !== String(currentQty);
                    return (
                      <li key={res.id} className="res-adjust-row">
                        <div className="res-adjust-info">
                          <b>{nameOf(res)}</b>
                          <small className="muted">
                            {String(res.data.category ?? "Resource")}
                            {res.data.note ? ` · ${String(res.data.note)}` : ""}
                          </small>
                        </div>
                        <div className="res-adjust-controls">
                          {editing && (
                            <Button
                              variant="quiet"
                              aria-label={`Decrease ${nameOf(res)}`}
                              onClick={() => setPendingQty((p) => ({ ...p, [res.id]: String(Math.max(0, nextNum - 1)) }))}
                            >
                              −
                            </Button>
                          )}
                          <input
                            type="number"
                            min="0"
                            aria-label={`${nameOf(res)} quantity`}
                            className="res-qty-input"
                            disabled={!editing}
                            value={draftVal}
                            onChange={(e) => setPendingQty((p) => ({ ...p, [res.id]: e.target.value }))}
                          />
                          {editing && (
                            <Button
                              variant="quiet"
                              aria-label={`Increase ${nameOf(res)}`}
                              onClick={() => setPendingQty((p) => ({ ...p, [res.id]: String(nextNum + 1) }))}
                            >
                              +
                            </Button>
                          )}
                          {editing && changed && (
                            <Button
                              disabled={busy}
                              onClick={async () => {
                                const ok = await onUpdateResourceQty(res, nextNum);
                                if (ok) {
                                  setPendingQty((p) => {
                                    const copy = { ...p };
                                    delete copy[res.id];
                                    return copy;
                                  });
                                }
                              }}
                            >
                              Apply
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {tab === "records" && (
            <div className="del-section">
              {!own.length ? (
                <p className="muted m-0">No records yet for {delegation.name}.</p>
              ) : (
                <ul className="records">
                  {own.map((record) => (
                    <li key={record.id} className="row">
                      <span>
                        <b>{nameOf(record)}</b> <span className="muted">{record.kind.replace("_", " ")}</span>
                      </span>
                      {editing && (
                        <Button
                          variant="quiet"
                          onClick={() => {
                            onClose();
                            onEditRecord(record);
                          }}
                        >
                          Edit
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="del-card-foot">
          <div className="row">
            {editing && (
              <>
                <Button variant="quiet" onClick={onOpenResourceCatalog}>
                  + Resource
                </Button>
                <Button
                  variant="quiet"
                  onClick={() => {
                    onClose();
                    onAddFormation();
                  }}
                >
                  + Formation
                </Button>
              </>
            )}
          </div>
          <div className="row">
            <Button variant="quiet" onClick={onClose}>
              Close
            </Button>
            {editing && tab === "profile" && (
              <Button disabled={busy} onClick={() => void saveProfile()}>
                Save
              </Button>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
