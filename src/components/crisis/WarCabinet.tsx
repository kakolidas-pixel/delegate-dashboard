"use client";

/**
 * The National War Cabinet. The map stays mounted whatever is being read, so its
 * position survives. Everything shown was filtered on the server for this
 * delegation, and nothing here can change the world.
 */
import { useRef, useState, useSyncExternalStore } from "react";
import { SECTION_LABELS, SECTIONS, type Notice, type Section } from "@/lib/crisis/notices";
import { isDocument, placesOf } from "@/lib/geo/documents";
import { DelegateHeader } from "../delegate/DelegateHeader";
import { MapView } from "../map/MapView";
import { Button } from "../ui";
import { DeadlineStrip, Home, Notices, Register, type RegisterTab } from "./cabinet/Sections";
import { useCabinet, type CabinetLoad } from "./cabinet/useCabinet";
import { Documents, ForeignAffairs } from "./documents/Desk";
import { Clocks, Items } from "./shared";

const subscribe = (changed: () => void) => {
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
};
/** The section is in the address, so a reload or a lost connection comes back to it. */
const useSection = (): Section => {
  const hash = useSyncExternalStore(subscribe, () => location.hash.slice(1), () => "");
  return SECTIONS.find((s) => s === hash) ?? SECTIONS[0];
};
/** Wide screens keep the map beside everything; narrow ones only under its tab. */
const WIDE = "(min-width: 1000px)";
const subscribeWide = (changed: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
const go = (section: Section) => {
  location.hash = section;
};
type Target = { id: string; nonce: number };

export function WarCabinet({ initial, delegationName }: { initial: CabinetLoad; delegationName: string }) {
  const { view, desk, notices, lost, setDesk, markRead } = useCabinet(initial);
  const section = useSection();
  const [chosen, setChosen] = useState<string | null>(null);
  const [tab, setTab] = useState<RegisterTab>("forces");
  const [popup, setPopup] = useState<Target | null>(null);
  /** Where to go back to when a card opened from another section is closed. */
  const [from, setFrom] = useState<Section | null>(null);
  const [bell, setBell] = useState(false);
  const [pointPick, setPointPick] = useState<{ onPick: (pt: [number, number]) => void } | null>(null);
  // Documents stay mounted once opened, so a half-written draft is not rebuilt.
  const [wrote, setWrote] = useState(false);
  const mapArea = useRef<HTMLDivElement>(null);
  // The map is built once it can first be seen, then kept, so its position survives.
  const [mapped, setMapped] = useState(false);
  const wide = useWide();
  if (section === "documents" && !wrote) setWrote(true);
  if ((section === "map" || wide || popup) && !mapped) setMapped(true);

  const unread = notices.filter((n) => n.unread);
  const inSection = (s: Section) => unread.filter((n) => n.section === s).length;

  /** A document or record on the map, in its card, with the camera left alone. */
  const show = (id: string) => {
    setFrom(section === "map" ? null : section);
    setPopup((p) => ({ id, nonce: (p?.nonce ?? 0) + 1 }));
    markRead(unread.filter((n) => n.target === id).map((n) => n.key));
    // Beside the section on a wide screen; in its place on a narrow one.
    if (!window.matchMedia(WIDE).matches) go("map");
    // The card may be asked for from far down the page.
    requestAnimationFrame(() => mapArea.current?.scrollIntoView({ block: "nearest" }));
  };
  const openDocument = (id: string | null) => {
    setChosen(id);
    if (id) {
      markRead(unread.filter((n) => n.target === id).map((n) => n.key));
      go("documents");
    }
  };
  const openNotice = (n: Notice) => {
    setBell(false);
    markRead([n.key]);
    if (n.section === "documents" && n.target) return openDocument(n.target);
    if (n.kind === "release" && n.target) return show(n.target);
    go(n.section);
  };
  const returnFromCard = () => {
    if (from && section === "map" && !window.matchMedia(WIDE).matches) go(from);
    setFrom(null);
  };

  if (!view.available)
    return (
      <>
        <h1 className="editorial-title">National War Cabinet</h1>
        <p>The crisis has concluded.</p>
        <p>
          <a href="/delegate">Back to the Delegate Portal</a>
        </p>
      </>
    );

  return (
    <div className="cabinet" data-section={section}>
      <DelegateHeader name={delegationName} side="crisis" crisis />
      <header className="cabinet-head">
        <div>
          <h1 className="editorial-heading">National War Cabinet</h1>
          <p>
            {view.title}
            {view.status === "suspended" && " (suspended)"}
          </p>
        </div>
        <Clocks serverNow={view.now} sim={view.simulation} />
        <Button variant="quiet" aria-expanded={bell} onClick={() => setBell(!bell)}>
          Notifications{unread.length > 0 && <span className="unread">{unread.length}</span>}
        </Button>
      </header>
      <p className="m-0" role="status">
        {lost ? "Not connected. This may be out of date; it will catch up by itself." : ""}
      </p>
      <p className="sr-only" role="status">
        {unread.length ? `${unread.length} unread notifications` : ""}
      </p>
      {bell && (
        <div className="cabinet-notices">
          <Notices notices={notices} onOpen={openNotice} onReadAll={() => markRead(unread.map((n) => n.key))} />
        </div>
      )}
      <DeadlineStrip serverNow={view.now} channels={view.channels} />
      <nav className="cabinet-nav" aria-label="War Cabinet sections">
        {SECTIONS.map((s) => (
          <button key={s} type="button" aria-current={section === s ? "page" : undefined} onClick={() => go(s)}>
            {SECTION_LABELS[s]}
            {inSection(s) > 0 && (
              <span className="unread">
                {inSection(s)}
                <span className="sr-only"> unread</span>
              </span>
            )}
          </button>
        ))}
      </nav>
      <div className="cabinet-body">
        <div ref={mapArea} className="cabinet-map">
          {mapped && <MapView
            surface="delegate"
            items={view.items}
            open={popup}
            onDismiss={returnFromCard}
            onPointPick={pointPick ? (pt) => {
              pointPick.onPick(pt);
              setPointPick(null);
            } : null}
            onRecord={(id) => {
              const item = view.items.find((i) => i.id === id);
              if (!item) return;
              setFrom(null);
              setTab(item.kind === "intelligence" || item.kind === "intel_capability" ? "intelligence" : item.kind === "space_asset" || item.kind === "cyber_system" ? "systems" : item.kind === "economy" || item.kind === "domestic" || item.kind === "development" ? "nation" : "forces");
              go("register");
            }}
          />}
        </div>
        <div className="cabinet-panel">
          {section === "register" && <Register items={view.items} tab={tab} onTab={setTab} onShow={show} />}
          {wrote && (
            <div className="panel" hidden={section !== "documents"}>
              <Documents
                desk={desk}
                onDesk={setDesk}
                chosen={chosen}
                onChoose={openDocument}
                unread={new Set(unread.flatMap((n) => (n.section === "documents" && n.target ? [n.target] : [])))}
                onShow={show}
                pickingPoint={!!pointPick}
                onPickPoint={(cb) => {
                  setPointPick(cb ? { onPick: cb } : null);
                  if (cb && !window.matchMedia(WIDE).matches) go("map");
                }}
              />
            </div>
          )}
          {section === "foreign" && (
            <>
              <ForeignAffairs desk={desk} onDesk={setDesk} onOpen={openDocument} />
              <section className="panel" aria-label="Diplomatic relationships">
                <h2 className="editorial-heading">Relationships and commitments</h2>
                <Items items={view.items.filter((i) => i.kind === "diplomatic")} empty="None has been released to you." />
              </section>
            </>
          )}
          {section === "briefing" && (
            <Home
              view={view}
              desk={desk}
              onDesk={setDesk}
              onShow={show}
              onWrite={(id) => {
                openDocument(id);
                if (!id) go("documents");
                window.scrollTo(0, 0);
              }}
            />
          )}
        </div>
      </div>
      {section === "map" && (
        <section className="panel" aria-label="Documents on the map">
          <h2 className="editorial-heading">Released documents at places</h2>
          <ul className="records">
            {view.items
              .filter((i) => isDocument(i) && placesOf(i).length > 0)
              .map((i) => (
                <li key={i.id} className="row">
                  <span>{i.title}</span>
                  <Button variant="quiet" onClick={() => show(i.id)}>
                    Open
                  </Button>
                </li>
              ))}
          </ul>
        </section>
      )}
    </div>
  );
}
