"use client";

/**
 * The Directorate. One map in the middle, the chosen workspace beside it, the
 * inspector over the map, and the controls that must never be out of reach.
 */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { LAYOUTS, STAGES, type Hit, type Layout, type Preferences, type Target } from "@/lib/crisis/directorate";
import { nationNamed } from "@/lib/crisis/nations";
import { hrefOf, workspaceAt, WORKSPACES } from "@/lib/crisis/sections";
import type { Item } from "@/lib/crisis/views";
import type { DirectorateStatus } from "@/server/crisis/directorate";
import { Dialog } from "../../Dialog";
import { MapView, type MapPick } from "../../map/MapView";
import { useShortcuts } from "../../proceedings/useShortcuts";
import { Button, Notice } from "../../ui";
import { CentralMapContext, DirectorateContext, type Shown } from "./context";
import { WorkspaceIcon } from "./NavIcons";
import { offerCommands } from "./palette";
import { Panel } from "./Panel";
import { Search } from "./Search";
import { StatusBar, type Actions } from "./StatusBar";

const POLL_MS = 4000;
const CHORD_MS = 1500;
const SIDEBAR_GROUPS: readonly (readonly string[])[] = [
  ["", "world"],
  ["submissions", "adjudication", "diplomacy", "publications", "events"],
  ["nations", "governance", "intelligence", "systems"],
  ["broadcast", "archive", "scenarios", "administration"],
];

export function Shell({ initial, children }: { initial: DirectorateStatus; children: ReactNode }) {
  const router = useRouter();
  const workspace = workspaceAt(usePathname());
  const [status, setStatus] = useState(initial);
  const [prefs, setPrefs] = useState<Preferences>(initial.prefs);
  const [as, setAs] = useState("");
  const [live, setLive] = useState<{ as: string; items: Item[] } | null>(null);
  const [lent, setLent] = useState<Shown | null>(null);
  const [trail, setTrail] = useState<Target[]>([]);
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null);
  const [searching, setSearching] = useState(false);
  const [help, setHelp] = useState(false);
  const [menuOpen, setMenuOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const chord = useRef(0);

  const refresh = useCallback(async () => {
    const response = await fetch(`/api/eb/crisis/directorate?at=${workspace.slug}`, { cache: "no-store" }).catch(() => null);
    if (response?.status === 401) return location.reload();
    setStale(!response?.ok);
    if (response?.ok) setStatus((await response.json()) as DirectorateStatus);
  }, [workspace.slug]);
  useEffect(() => {
    const first = window.setTimeout(refresh, 0);
    const every = window.setInterval(refresh, POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [refresh]);

  const mapVisible = !workspace.ownMap && prefs.layout !== "workspace";
  // Once drawn the map is kept, hidden or not, so its camera and layers stay as they were.
  const [mapKept, setMapKept] = useState(mapVisible);
  if (mapVisible && !mapKept) setMapKept(true);

  const loadMap = useCallback(async () => {
    const response = await fetch(`/api/eb/crisis/world${as ? `?as=${as}` : ""}`, { cache: "no-store" }).catch(() => null);
    if (response?.ok) setLive({ as, items: ((await response.json()) as { items: Item[] }).items });
  }, [as]);
  useEffect(() => {
    if (!mapVisible) return;
    const first = window.setTimeout(loadMap, 0);
    const every = window.setInterval(loadMap, POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [mapVisible, loadMap]);
  // Never one audience's items under another's name, even for a moment.
  const items = lent && !as ? lent.items : live?.as === as ? live.items : [];

  const post = useCallback(
    async (path: string, body: object) => {
      setBusy(true);
      const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
      const reply = (await response?.json().catch(() => null)) as { error?: string } | null;
      setError(response?.ok ? null : (reply?.error ?? "The server did not answer. Nothing may have changed."));
      await Promise.all([refresh(), loadMap()]);
      setBusy(false);
    },
    [refresh, loadMap],
  );

  const actions: Actions = {
    crisis: (command) => void post("/api/eb/crisis", command),
    blank: (on) => void post("/api/eb/display", on ? { type: "blank" } : { type: "restore", expectedRevision: status.projector.revision }),
    stage: (stage) => status.instance && status.stage && void post("/api/eb/crisis/directorate", { type: "stage.set", instanceId: status.instance.id, stage, expectedRevision: status.stage.revision }),
    ai: (suspend) => void post("/api/eb/ai", { type: suspend ? "suspend" : "resume" }),
    backup: () => void post("/api/eb/crisis/directorate", { type: "backup.run" }),
  };

  const savePrefs = useCallback((patch: Partial<Preferences>) => {
    setPrefs((current) => ({ ...current, ...patch }));
    void fetch("/api/eb/crisis/directorate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "prefs.save", prefs: patch }) }).catch(() => null);
  }, []);
  useEffect(() => {
    if (workspace.slug) void fetch("/api/eb/crisis/directorate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "prefs.save", prefs: { lastWorkspace: workspace.slug } }) }).catch(() => null);
  }, [workspace.slug]);

  const inspect = useCallback((target: Target) => setTrail((t) => [...t.filter((x) => x.type !== target.type || x.id !== target.id), { type: target.type, id: target.id }].slice(-20)), []);
  const locate = (id: string) => {
    if (workspace.ownMap) router.push(hrefOf(""));
    if (prefs.layout === "workspace") savePrefs({ layout: "split" });
    setFocus((f) => ({ id, nonce: (f?.nonce ?? 0) + 1 }));
  };
  const onPick = (pick: MapPick) => {
    if ("ids" in pick) {
      if (!pick.ids[0]) return false;
      inspect({ type: "record", id: pick.ids[0] });
      return true;
    }
    const nation = pick.country ? nationNamed(pick.country, status.delegations) : null;
    if (!nation) return false;
    inspect({ type: "nation", id: String(nation.id) });
    return true;
  };

  const choose = (hit: Hit) => {
    setSearching(false);
    // The inspector sits over the map, so make sure the map is there.
    if (workspace.ownMap) router.push(hrefOf(""));
    if (prefs.layout === "workspace") savePrefs({ layout: "split" });
    inspect(hit);
    if (hit.type === "record") setFocus((f) => ({ id: hit.id, nonce: (f?.nonce ?? 0) + 1 }));
  };
  const cycleLayout = () => {
    const order = Object.keys(LAYOUTS) as Layout[];
    savePrefs({ layout: order[(order.indexOf(prefs.layout) + 1) % order.length]! });
  };

  const go = (key: string) => () => {
    if (Date.now() - chord.current > CHORD_MS) return;
    chord.current = 0;
    const target = WORKSPACES.find((w) => w.key === key);
    if (target) router.push(hrefOf(target.slug));
  };
  useShortcuts(
    prefs.shortcuts
      ? {
          ...Object.fromEntries(WORKSPACES.map((w) => [w.key, go(w.key)])),
          g: () => void (chord.current = Date.now()),
          "/": () => setSearching(true),
          "?": () => setHelp(true),
          v: cycleLayout,
          escape: trail.length ? () => setTrail([]) : undefined,
        }
      : { "?": () => setHelp(true) },
  );

  // The Chair's sentences while the Directorate is open.
  useEffect(() => {
    const c = status.instance;
    const running = c && c.status !== "concluded" ? c : null;
    offerCommands([
      { text: "searches the Directorate", run: () => setSearching(true) },
      ...(running
        ? [
            running.status === "active"
              ? { text: "suspends the crisis", run: () => actions.crisis({ type: "suspend", instanceId: running.id }) }
              : { text: "resumes the crisis", run: () => actions.crisis({ type: "resume", instanceId: running.id, expectedRevision: running.revision }) },
            ...running.channels.map((r) =>
              r.open
                ? { text: `closes ${r.label}`, run: () => actions.crisis({ type: "channel.close", instanceId: running.id, channel: r.channel }) }
                : { text: `opens ${r.label}`, reason: running.status === "active" ? undefined : "Resume the crisis first.", run: running.status === "active" ? () => actions.crisis({ type: "channel.open", instanceId: running.id, expectedRevision: running.revision, channel: r.channel }) : undefined },
            ),
            ...Object.entries(STAGES).map(([id, label]) => ({ text: `marks the stage: ${label}`, run: () => actions.stage(id as keyof typeof STAGES) })),
          ]
        : []),
      status.projector.blank ? { text: "restores the wall", run: () => actions.blank(false) } : { text: "blanks the wall", run: () => actions.blank(true) },
      ...WORKSPACES.map((w) => ({ text: `turns to crisis ${w.label}`, run: () => router.push(hrefOf(w.slug)) })),
      ...status.delegations.map((d) => ({ text: `inspects ${d.name}`, run: () => choose({ type: "nation", id: String(d.id), title: d.name, detail: "" }) })),
      { text: "views the world as the public", run: () => setAs("public") },
      { text: "views the world as the Board", run: () => setAs("") },
      ...status.delegations.map((d) => ({ text: `views the world as ${d.name}`, run: () => setAs(String(d.id)) })),
    ]);
  });
  useEffect(() => () => offerCommands([]), []);

  const audience = as === "public" ? "the public" : (status.delegations.find((d) => String(d.id) === as)?.name ?? "The Board");
  const top = trail.at(-1);
  /** The other chairs reading any of these workspaces. */
  const present = (labels: string[]) => {
    const names = status.presence.filter((p) => p.memberId !== status.me.id && labels.includes(p.workspace ?? "")).map((p) => p.name);
    return names.length > 0 && <small> · {[...new Set(names)].join(", ")}</small>;
  };
  const layout = workspace.ownMap ? "workspace" : prefs.layout;

  const sideTitle = status.instance?.title ?? "Crisis Directorate";
  const sideSub = status.instance ? (status.instance.rehearsal ? "Rehearsal" : "Active cabinet") : "DISEC Crisis";

  return (
    <DirectorateContext.Provider value={{ status, inspect: (t) => choose({ ...t, title: "", detail: "" }), refresh }}>
      <div className="dir dir-shell" data-collapsed={menuOpen ? undefined : ""}>
        <nav aria-label="Crisis Directorate" className="dir-rail">
          <button
            type="button"
            className="dir-rail-brand"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? "Collapse menu" : "Expand menu"}
            title={menuOpen ? "Collapse menu" : "Expand menu"}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <span className="dir-rail-emblem" aria-hidden="true">!</span>
            {menuOpen && (
              <span className="dir-rail-heading">
                <b>{sideTitle}</b>
                <small>{sideSub}</small>
              </span>
            )}
          </button>
          <div className="dir-rail-groups">
            {SIDEBAR_GROUPS.map((slugs, index) => (
              <div key={index} className="dir-rail-group">
                {slugs.map((slug) => {
                  const w = WORKSPACES.find((item) => item.slug === slug);
                  if (!w) return null;
                  const active = w.slug === workspace.slug;
                  return (
                    <Link
                      key={w.slug}
                      href={hrefOf(w.slug)}
                      aria-current={active ? "page" : undefined}
                      aria-label={w.label}
                      title={menuOpen ? undefined : w.label}
                      className="dir-rail-item"
                    >
                      <WorkspaceIcon slug={w.slug} />
                      {menuOpen && (
                        <span className="dir-rail-label">
                          {w.label}
                          {present([w.label])}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            ))}
          </div>
          <button
            type="button"
            className="dir-rail-item dir-rail-toggle"
            aria-label={menuOpen ? "Collapse sidebar" : "Expand sidebar"}
            title={menuOpen ? "Collapse sidebar" : "Expand sidebar"}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {menuOpen ? <path d="m15 18-6-6 6-6" /> : <path d="m9 18 6-6-6-6" />}
            </svg>
            {menuOpen && <span className="dir-rail-label">Collapse</span>}
          </button>
        </nav>
        <div className="dir-main">
          <div className="dir-top">
            <StatusBar status={status} as={as} onPerspective={setAs} onSearch={() => setSearching(true)} busy={busy} stale={stale} actions={actions} />
            <div className="dir-top-meta">
              <span className="dir-top-crumb">{workspace.label}</span>
              <span className="dir-view">
                {!workspace.ownMap && (
                  <>
                    <label htmlFor="dir-layout" className="sr-only">
                      Layout
                    </label>
                    <select id="dir-layout" value={prefs.layout} onChange={(e) => savePrefs({ layout: e.target.value as Layout })}>
                      {Object.entries(LAYOUTS).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                    {prefs.layout === "split" && <input type="range" min="30" max="70" step="2" aria-label="Map width" value={prefs.mapShare} onChange={(e) => savePrefs({ mapShare: Number(e.target.value) })} />}
                  </>
                )}
                <Button variant="quiet" aria-label="Keyboard shortcuts" onClick={() => setHelp(true)}>
                  ?
                </Button>
              </span>
            </div>
          </div>
          {error && <Notice action={<Button onClick={() => setError(null)}>Dismiss</Button>}>{error}</Notice>}
          {stale && <Notice>Not connected to the server. The controls and map may be out of date.</Notice>}
          <div className="dir-body" data-layout={layout} style={layout === "split" ? { gridTemplateColumns: `minmax(0, ${prefs.mapShare}fr) minmax(0, ${100 - prefs.mapShare}fr)` } : undefined}>
            {mapKept && (
              <section className="dir-map" aria-label="Central map" hidden={!mapVisible}>
                <div className="dir-stage">
                  <MapView
                    surface="board"
                    items={items}
                    onPick={onPick}
                    focus={focus}
                    sideExtra={
                      <div className="panel">
                        <p className="m-0 text-sm">
                          {as ? `Previewing what ${audience} is sent. Workspaces are unaffected.` : lent ? `Showing ${lent.label}.` : "The world as it stands."}
                          {!status.instance && " No crisis has been activated."}
                        </p>
                        <div className="field">
                          <label htmlFor="dir-nation">Inspect a nation</label>
                          <select id="dir-nation" value={top?.type === "nation" ? top.id : ""} onChange={(e) => (e.target.value ? inspect({ type: "nation", id: e.target.value }) : setTrail([]))}>
                            <option value="">Choose a nation</option>
                            {status.delegations.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    }
                  />
                  {top && <Panel target={top} as={as} audience={audience} onOpen={inspect} onLocate={locate} onBack={trail.length > 1 ? () => setTrail((t) => t.slice(0, -1)) : null} onClose={() => setTrail([])} />}
                </div>
              </section>
            )}
            <div className="dir-work" hidden={layout === "map"}>
              <CentralMapContext.Provider value={mapVisible && layout === "split" && !as ? setLent : null}>{children}</CentralMapContext.Provider>
            </div>
          </div>
        </div>
      </div>
      <Search open={searching} onClose={() => setSearching(false)} onChoose={choose} />
      <Dialog open={help} onClose={() => setHelp(false)} label="Keyboard shortcuts">
        <div className="command">
          <h2 className="editorial-heading">Keyboard shortcuts</h2>
          <ul className="records">
            <li>
              <span className="key">Ctrl K</span> The Chair&rsquo;s command line
            </li>
            <li>
              <span className="key">/</span> Search
            </li>
            <li>
              <span className="key">V</span> Map and workspace, map only, workspace only
            </li>
            <li>
              <span className="key">Esc</span> Close the inspector
            </li>
            {WORKSPACES.map((w) => (
              <li key={w.slug}>
                <span className="key">G {w.key.toUpperCase()}</span> {w.label}
              </li>
            ))}
          </ul>
          <label className="check">
            <input type="checkbox" checked={prefs.shortcuts} onChange={(e) => savePrefs({ shortcuts: e.target.checked })} /> Single-key shortcuts on
          </label>
        </div>
      </Dialog>
    </DirectorateContext.Provider>
  );
}
