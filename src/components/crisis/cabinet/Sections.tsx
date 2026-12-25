"use client";

/** Home, the nation's records, notifications and deadlines. */
import type { DelegateDesk } from "@/lib/crisis/documents";
import { NEEDS_ACTION, NOTICE_LABELS, type Notice } from "@/lib/crisis/notices";
import { tasksOf } from "@/lib/crisis/tasks";
import type { CabinetView, Item } from "@/lib/crisis/views";
import { Button } from "../../ui";
import { DOMAIN_KINDS, DomainView } from "../DomainView";
import { NewDocument } from "../documents/Desk";
import { Feed } from "../publication/Feed";
import { RegisterView } from "../RegisterView";
import { Items, left, useServerNow } from "../shared";

const SOON_MS = 5 * 60_000;
const POLICY = { unstated: "not stated", permitted: "permitted", not_permitted: "not permitted" } as const;
const clock = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit" });
const FED = ["publication", "intelligence", "development"];

export function DeadlineStrip({ serverNow, channels }: { serverNow: number; channels: CabinetView["channels"] }) {
  const now = useServerNow(serverNow);
  const due = channels.filter((c) => c.open && c.deadline !== null);
  if (!due.length || now === null) return null;
  return (
    <ul className="cabinet-strip" aria-label="Submission deadlines">
      {due.map((c) => (
        <li key={c.channel} data-soon={c.deadline! - now < SOON_MS ? "" : undefined}>
          {/* The server refuses at the deadline whatever this clock shows. */}
          {c.label}: {c.deadline! > now ? `${left(c.deadline! - now)} left, closes ${clock.format(c.deadline!)}` : "deadline passed"}
        </li>
      ))}
    </ul>
  );
}

type NoticeProps = { notices: Notice[]; onOpen: (n: Notice) => void; onReadAll: () => void };

export function Notices({ notices, onOpen, onReadAll }: NoticeProps) {
  return (
    <section className="panel" aria-label="Notifications">
      <div className="row">
        <h2 className="editorial-heading">Notifications</h2>
        <Button variant="quiet" disabled={!notices.some((n) => n.unread)} onClick={onReadAll}>
          Mark all as read
        </Button>
      </div>
      {!notices.length && <p className="muted m-0">Nothing yet.</p>}
      <ul className="records">
        {notices.slice(0, 100).map((n) => (
          <li key={n.key} className="row">
            <span>
              {n.unread && <span className="unread">New</span>} <b>{NOTICE_LABELS[n.kind]}</b>
              {NEEDS_ACTION.includes(n.kind) && n.kind !== "deadline" && " (waiting on you)"}: {n.title}
              {n.at !== null && <span className="muted"> · {clock.format(n.at)}</span>}
            </span>
            <Button variant="quiet" onClick={() => onOpen(n)} aria-label={`Open: ${NOTICE_LABELS[n.kind]}, ${n.title}`}>
              Open
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

type HomeProps = {
  view: CabinetView;
  desk: DelegateDesk;
  onDesk: (desk: DelegateDesk) => void;
  /** Null opens the list of documents, where the Board's questions are. */
  onWrite: (documentId: string | null) => void;
  onShow: (id: string) => void;
};

/** What waits on the delegation, what it can start, then what it has been told. */
export function Home({ view, desk, onDesk, onWrite, onShow }: HomeProps) {
  const tasks = tasksOf(desk);
  return (
    <>
      <section className="panel" aria-label="Waiting on you">
        <h2 className="editorial-heading">Waiting on you</h2>
        {!tasks.length && <p className="muted m-0">Nothing is waiting on you.</p>}
        <ul className="records">
          {tasks.map((t) => (
            <li key={t.key} className="row">
              <span>{t.text}</span>
              <Button onClick={() => onWrite(t.documentId)}>{t.action}</Button>
            </li>
          ))}
        </ul>
      </section>
      <NewDocument desk={desk} onDesk={onDesk} onCreated={onWrite} />
      <section className="panel" aria-label="Briefing">
        <h2 className="editorial-heading">News and briefings</h2>
        <p className="muted m-0">Internet use: {POLICY[view.internet]}</p>
        <Feed items={view.items} reader="delegation" empty="Nothing has been released to your delegation." onShow={onShow} />
      </section>
      <section className="panel" aria-label="Situation">
        <h2 className="editorial-heading">Situation</h2>
        <Items items={view.items.filter((i) => !i.own && !FED.includes(i.kind) && i.kind !== "external_actor" && i.kind !== "diplomatic" && !DOMAIN_KINDS.includes(i.kind))} empty="Nothing else has been released." />
      </section>
    </>
  );
}

const TABS = { forces: "Profile and forces", intelligence: "Intelligence", systems: "Space and cyber", nation: "Economy and domestic" } as const;
export type RegisterTab = keyof typeof TABS;

export function Register({ items, tab, onTab, onShow }: { items: Item[]; tab: RegisterTab; onTab: (tab: RegisterTab) => void; onShow: (id: string) => void }) {
  return (
    <section className="panel" aria-label="National Register">
      <h2 className="editorial-heading">Your nation</h2>
      <p className="muted m-0">Your records, to read and to cite by their reference. Only the Board changes them, and nothing here orders any action.</p>
      <div className="row" role="group" aria-label="Part of the register">
        {(Object.keys(TABS) as RegisterTab[]).map((t) => (
          <Button key={t} variant="quiet" aria-pressed={tab === t} onClick={() => onTab(t)}>
            {TABS[t]}
          </Button>
        ))}
      </div>
      {tab === "forces" ? (
        <RegisterView
          records={items.filter((i) => i.own)}
          actions={(record) => (
            <Button variant="quiet" onClick={() => onShow(record.id)}>
              Details on map
            </Button>
          )}
        />
      ) : (
        <DomainView items={items} only={tab} onShow={onShow} fileHref={(id) => `/api/delegate/crisis/attachments/${id}`} />
      )}
    </section>
  );
}
