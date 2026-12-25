"use client";

import Link from "next/link";

/** The Event Scheduler: when a package is published, and whether it may publish itself. */
import { useState } from "react";
import { isTimed, SCHEDULE_STATUS, TRIGGER_KEYS, TRIGGERS, type Trigger } from "@/lib/crisis/publication";
import type { Desk, ScheduleView } from "@/server/crisis/publication";
import { Clocks } from "../shared";
import { Button, Heading, Notice } from "../../ui";
import { confirmed, fromBox, nextMidnight, timeLabel, toBox, useDesk, type Run } from "./shared";

type Form = { title: string; packageId: string; trigger: Trigger; when: string; condition: string; enabled: boolean; eventEntityId?: string };
const blank = (): Form => ({ title: "", packageId: "", trigger: "manual", when: "", condition: "", enabled: true });
const body = (f: Form) => ({ title: f.title, trigger: f.trigger, at: isTimed(f.trigger) ? fromBox(f.trigger, f.when) : null, condition: f.condition });

export function Scheduler({ initial }: { initial: Desk | null }) {
  const { desk, run, error, lost } = useDesk(initial);
  const [form, setForm] = useState(blank);
  if (!desk)
    return (
      <>
        <Heading title="Event Scheduler" />
        <p>No crisis has been activated.</p>
      </>
    );
  const waiting = desk.schedules.filter((s) => s.status === "review");
  const coming = desk.schedules.filter((s) => s.status === "scheduled");
  const past = desk.schedules.filter((s) => s.status === "published" || s.status === "cancelled");
  const free = desk.packages.filter((p) => p.status === "draft" && !desk.schedules.some((s) => s.packageId === p.id && (s.status === "scheduled" || s.status === "review")));

  const list = (title: string, rows: ScheduleView[], empty: string) => (
    <section className="panel" aria-label={title}>
      <h2 className="editorial-heading">{title}</h2>
      {!rows.length && <p className="muted m-0">{empty}</p>}
      <ul className="records">
        {rows.map((s) => (
          <li key={s.id}>
            <Event key={`${s.id}-${s.revision}`} event={s} desk={desk} run={run} />
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <>
      <Heading title="Event Scheduler" standfirst="Nothing publishes by itself unless a chair has approved that exact content for that time. Anything else waits here for review." />
      {desk.rehearsal && <p className="muted">Rehearsal: delegations see nothing of it.</p>}
      {desk.status === "suspended" && <Notice>The crisis is suspended. Anything that falls due will wait for review.</Notice>}
      {error && <Notice>{error}</Notice>}
      {lost && <Notice>Not connected. What is shown may be out of date.</Notice>}
      <Clocks serverNow={desk.now} sim={desk.simulation} />
      <div className="chamber-console">
        {list("Awaiting review", waiting, "Nothing needs a decision.")}
        {list("Coming", coming, "Nothing is scheduled.")}
        {desk.status !== "concluded" && (
          <section className="panel" aria-label="Schedule an event">
            <h2 className="editorial-heading">Schedule an event</h2>
            {!free.length && (
              <p className="muted m-0">
                Every open package is scheduled. Start one on the <Link href="/crisis/publications">Publication Desk</Link>.
              </p>
            )}
            {desk.planned.length > 0 && (
              <p className="m-0">
                Planned in the scenario:{" "}
                {desk.planned.map((p) => {
                  const trigger = p.data.trigger as { type: Trigger; at?: number; condition?: string };
                  return (
                    <Button
                      key={p.id}
                      variant="quiet"
                      onClick={() => setForm({ ...blank(), title: String(p.data.title), trigger: trigger.type, when: toBox(trigger.type, trigger.at ?? null), condition: trigger.condition ?? "", eventEntityId: p.id })}
                    >
                      {String(p.data.title)}
                    </Button>
                  );
                })}
              </p>
            )}
            <form
              className="panel"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await run({ type: "schedule.create", packageId: form.packageId, eventEntityId: form.eventEntityId, ...body(form) })) setForm(blank());
              }}
            >
              <div className="field">
                <label htmlFor="new-package-id">Package</label>
                <select id="new-package-id" required value={form.packageId} onChange={(e) => setForm({ ...form, packageId: e.target.value, title: form.title || (free.find((p) => p.id === e.target.value)?.title ?? "") })}>
                  <option value="">Choose a package</option>
                  {free.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>
              <When id="new" form={form} desk={desk} onChange={setForm} />
              <div className="row">
                <Button type="submit">Schedule</Button>
              </div>
            </form>
          </section>
        )}
        {list("Settled", past, "Nothing yet.")}
      </div>
    </>
  );
}

function When({ id, form, desk, onChange }: { id: string; form: Form; desk: Desk; onChange: (form: Form) => void }) {
  return (
    <>
      <div className="row">
        <div className="field grow">
          <label htmlFor={`${id}-title`}>Name of the event</label>
          <input id={`${id}-title`} required maxLength={200} value={form.title} onChange={(e) => onChange({ ...form, title: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-trigger`}>Happens</label>
          <select id={`${id}-trigger`} value={form.trigger} onChange={(e) => onChange({ ...form, trigger: e.target.value as Trigger, when: "" })}>
            {TRIGGER_KEYS.map((t) => (
              <option key={t} value={t}>
                {TRIGGERS[t]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {isTimed(form.trigger) && (
        <div className="row">
          <div className="field">
            <label htmlFor={`${id}-when`}>{form.trigger === "simulation_time" ? "Simulation time (UTC)" : "Conference time"}</label>
            <input id={`${id}-when`} type="datetime-local" required value={form.when} onChange={(e) => onChange({ ...form, when: e.target.value })} />
          </div>
          <Button variant="quiet" onClick={() => onChange({ ...form, when: toBox(form.trigger, nextMidnight(form.trigger, desk)) })}>
            Next midnight
          </Button>
        </div>
      )}
      {form.trigger === "conditional" && (
        <div className="field">
          <label htmlFor={`${id}-condition`}>Condition, in the Board’s words</label>
          <input id={`${id}-condition`} required maxLength={2000} value={form.condition} onChange={(e) => onChange({ ...form, condition: e.target.value })} />
        </div>
      )}
    </>
  );
}

function Event({ event: s, desk, run }: { event: ScheduleView; desk: Desk; run: Run }) {
  const [form, setForm] = useState<Form>({ title: s.title, packageId: s.packageId, trigger: s.trigger, when: toBox(s.trigger, s.at), condition: s.condition, enabled: s.enabled });
  const pack = desk.packages.find((p) => p.id === s.packageId);
  const check = pack?.validation;
  const open = s.status === "scheduled" || s.status === "review";
  const target = { scheduleId: s.id, expectedRevision: s.revision };
  const approved = s.approvedAt !== null && !s.lapsed;

  return (
    <div className="panel">
      <p className="m-0">
        <b>{s.title}</b> · {pack?.title ?? "discarded package"}
        <span className="muted block">
          {s.at !== null ? timeLabel(s.trigger, s.at) : s.trigger === "conditional" ? `When: ${s.condition}` : TRIGGERS[s.trigger]}
          {" · "}
          {!s.enabled && open ? "Disabled" : SCHEDULE_STATUS[s.status]}
          {open && isTimed(s.trigger) && s.status === "scheduled" && (approved ? " · will publish by itself" : s.lapsed ? " · approval lapsed: edited since" : " · will wait for review")}
        </span>
      </p>
      {s.reason && <p className="m-0">{s.reason}</p>}
      {open && (
        <>
          <div className="row">
            {s.status === "review" && (
              <Button
                disabled={!check || check.errors.length > 0}
                onClick={() => confirmed(`Publish “${pack!.title}” now? This cannot be undone.`, check!.warnings) && void run({ type: "package.publish", packageId: pack!.id, expectedRevision: pack!.revision, fingerprint: check!.fingerprint, acknowledged: check!.warnings })}
              >
                Publish now
              </Button>
            )}
            {s.status === "scheduled" && isTimed(s.trigger) && s.enabled && !approved && (
              <Button
                disabled={!check || check.errors.length > 0}
                onClick={() => confirmed(`Let “${pack!.title}” publish by itself at ${timeLabel(s.trigger, s.at!)}?`, check!.warnings) && void run({ type: "schedule.approve", ...target, fingerprint: check!.fingerprint, acknowledged: check!.warnings })}
              >
                Approve automatic publication
              </Button>
            )}
            {s.approvedAt !== null && s.status === "scheduled" && (
              <Button variant="quiet" onClick={() => void run({ type: "schedule.revoke", ...target })}>
                Withdraw approval
              </Button>
            )}
            {s.status === "scheduled" && !isTimed(s.trigger) && (
              <Button variant="quiet" onClick={() => void run({ type: "schedule.met", ...target })}>
                {s.trigger === "conditional" ? "Condition is met" : "Send to review"}
              </Button>
            )}
            <Button variant="quiet" onClick={() => window.confirm("Cancel this event? The package is kept.") && void run({ type: "schedule.cancel", ...target })}>
              Cancel event
            </Button>
          </div>
          {check?.errors.map((e) => <Notice key={e}>{e}</Notice>)}
          <details>
            <summary>Reschedule</summary>
            <form
              className="panel"
              onSubmit={(e) => {
                e.preventDefault();
                void run({ type: "schedule.update", ...target, enabled: form.enabled, ...body(form) });
              }}
            >
              <When id={s.id} form={form} desk={desk} onChange={setForm} />
              <label className="check">
                <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Enabled
              </label>
              <div className="row">
                <Button type="submit" variant="quiet">
                  Save (approval is asked again)
                </Button>
              </div>
            </form>
          </details>
        </>
      )}
    </div>
  );
}
