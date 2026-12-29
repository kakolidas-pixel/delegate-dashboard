# Crisis architecture

Phase 12. The specification is [crisis.md](../crisis.md). This describes the foundation that later crisis phases build on.

## What exists

| Area | State |
| --- | --- |
| Database, migrations `0011`, `0012` | Built |
| Activation, suspension, resumption, conclusion | Built, on `/crisis` |
| Simulation clock, submission deadlines, channel switches | Built, on `/crisis` |
| Draft changesets, commit, history, audit | World Editor, `/crisis/world` |
| National profiles and military registry | `/crisis/nations`, War Cabinet |
| Scenario Builder, rehearsal, packages, migration `0025` | `/crisis/scenarios` |
| Server-side disclosure filtering | Built, with an audience preview on `/crisis` |
| War Cabinet, Situation Room | Map of released matter, with effects and documents |
| Intelligence Directorate, Space and Cyber | `/crisis/intelligence`, `/crisis/systems` |
| Economy and domestic governance, migration `0016` | `/crisis/governance`, War Cabinet |
| Submissions and Diplomatic Registry | `/crisis/submissions`, `/crisis/diplomacy` |
| Delegate documents, signatures, intelligence sharing | War Cabinet |
| Collation and Adjudication, migrations `0019`, `0020` | `/crisis/adjudication` |
| Publication Desk, Event Scheduler, news feed, migrations `0021`, `0022` | `/crisis/publications`, `/crisis/events` |
| Directorate frame, Overview, Historical Archive | `/crisis` and `/crisis/*` |
| Live Situation Room and Broadcast Control | `/display/situation`, `/crisis/broadcast` |

## Independence

The crisis writes only to `crisis_*` tables and the audit history. It has its own revisions, so nothing done in it can make a committee command stale, and no parliamentary rule reads it. With no crisis activated the only visible difference is the Crisis entry in the Board's navigation.

It reuses delegations, Board accounts, delegate and display sessions, the two listeners, the wall's emergency blank, the `/ws/display` signal and `audit_event`.

## Configuration and live state

```
crisis_scenario + items ── activate (copy) ──▶ crisis_instance
   editable template                           ├─ initial snapshot + SHA-256, fixed
                                               ├─ channels, clocks, lifecycle (revision)
                                               └─ entities ◀─ changesets (world_revision)
```

- Editing or duplicating a scenario never reaches an instance.
- An object keeps its scenario identifier (a UUID) in every instance. The key is `(instance_id, id)`.
- References between live objects are composite foreign keys (`crisis_link`), so one instance cannot point into another.
- `live` and `rehearsal` instances are separate. One unfinished live instance at most. Delegates and the projector are only ever shown the latest live one.

## One table for world objects

National profiles, geographical features, formations, equipment, intelligence, diplomatic records, publications, adjudications and events share `crisis_entity`: identity, kind, owning delegation, revision, disclosure and a JSON body validated by a strict Zod schema per kind (`src/lib/crisis/types.ts`).

**Why:** drafts, history, disclosure and isolation are then written once and apply to every kind, and references are still enforced by the database. **Cost:** fields inside the body cannot be queried or constrained in SQL. A later phase that needs that should add an index table or generated column.

Delegate documents are not world objects. They belong to their author and have their own tables.

## Changing the world

```
createChangeset ─▶ putChange … ─▶ commitChangeset (one immediate transaction)
                   live untouched    revision checks → content checks → entities + history
                                     → references rebuilt → world_revision + 1 → audit
```

- Every change states a basis: activation, preparation, an event, an adjudication, or a correction (with a reason).
- A draft has its own revision, so two chairs cannot silently overwrite each other. Commit refuses an object changed since it was drafted.
- A failure anywhere rolls back the whole changeset.
- Objects are retired, never deleted. History, snapshots, committed drafts, sealed document versions, signatures and concluded instances are protected by triggers.

## Disclosure

A delegation sees its own national records (profile, formations, equipment, installations) in full without any rule. For everything else, no rule means the Board only. A rule names an audience (`public`, `all`, `selected`, `all_except`), a level (`full`, `redacted`, `approximate`, `headline`) and optionally `releaseAt`.

- Below `full`, only the Board's prepared `shown` text and geometry are sent. Nothing is derived from the record.
- The most informative applicable rule wins. So `all_except` does not hide something that another rule also makes public.
- References to objects the viewer has not been given are removed from full records.
- `{ audience: "owner", level: "withheld" }` hides a national record from its own delegation. Other rules still apply to them, so a redacted version can be given instead.
- Other kinds are never automatic, even when they name a delegation: a report *about* a country is not shown to it.
- Filtering is in `src/server/crisis/view.ts`; payloads are parsed by the schemas in `src/lib/crisis/views.ts`.
- A released object reveals its kind and identifier even at headline level.

## World Editor (Phase 14)

`GET/POST /api/eb/crisis/world` (private listener, Board session). Logic in `src/server/crisis/editor.ts`.

- **Preview** applies the draft inside a transaction that is always rolled back, then reads it through `worldFor`. The perspective selector therefore uses the same filter as publication.
- **Undo** replays `crisis_draft_step` (migration `0013`), which records what the draft held before each edit. Published history is never rewritten: restoring a revision puts it into a new draft.
- **Geometry** is checked on the server (`src/lib/geo/validate.ts`): range, closure, repeated points, self-intersection, zero area, holes outside their area. Sides crossing the date line are refused.
- **Kinds.** `effect` is a new object kind. `geo_feature` gained `form` (label, annotation, installation, territorial control and so on) and a holder name for control. Formations may carry their own point. Publications may carry a simulation date.
- **Territorial control** is an overlay. The basemap's recognised boundaries are never changed.

### Effects

Drawn by each browser on a canvas over the map (`src/lib/geo/effects.ts`). Only an effect released in full animates; anything less is the still shape the Board wrote, if any. An effect arriving while a screen is open plays; one already there when the screen opens shows its still picture unless it repeats. The low profile and reduced motion draw still pictures only. Without WebGL everything is listed in words.

### Map documents

Publications, intelligence and diplomatic records are read in a viewer over the map. It holds identifiers and looks each up in the latest payload, so a withdrawn release disappears from an open viewer. Related references to unreleased objects are removed by the server before sending. Closing restores the camera if following a related document moved it.

### Limits of this phase

- A released object still reveals its kind and identifier at any level, so a headline about an effect is known to be about an effect.
- Delayed disclosure uses conference time and reaches screens at their next poll (up to 8 seconds).
- A screen keeps what it has already received; withdrawing a release cannot recall what was read or copied.
- Shapes across the date line cannot be drawn. Holes cannot be drawn in the editor.
- National profiles and equipment are edited in the National Registry. Diplomatic records, adjudications and events have no editor yet.
- Documents are plain text. Rich text and attachments are later phases.
- Effects have not been measured on the Ubuntu server's clients, a GTX 1650 Ti laptop or a real projector.

## National Registry (Phase 15)

Registry records are ordinary world objects, so drafts, publication, history, audit and disclosure apply to them unchanged.

- **Rules** (`src/lib/crisis/registry.ts`) run over the whole world whenever a changeset is applied, so the World Editor, activation and the registry are all held to them.
- **Hierarchy.** Each formation has a local echelon term and a general type. A child ranks below the nearest ranked formation above it; commands may nest; reserves and "other" sit anywhere. A country's structure may instead list the terms an echelon sits under, which replaces the rank check.
- **Inventory.** One record holds a quantity and its assignments, so what is assigned cannot exceed what is held. Records written with a single `formationId` are still read.
- **Commands** (`src/server/crisis/registry.ts`) are atomic and are refused if the draft could not be published.
- **Own records.** The War Cabinet marks them `own` and lists them as a National Register. References are the first eight characters of the persistent identifier: for citing, not looking up. The submission phase must store the full identifier.
- **Packages** are JSON (`docs/examples/`): profile, installations, formations and equipment, tied together by keys used only inside the file.

Limits:

- Registry commands here work on a crisis instance; scenario records are written in the Scenario Builder. What is changed inside a rehearsal is not carried back to the scenario.
- Delegations can cite references but there is nowhere to submit a document yet.
- "Undo last record" steps back one record; an import or subtree command touches several. Discard the draft to drop all of it.
- A full disclosure of a profile to another audience sends the whole profile. Capabilities and records cannot be released one at a time.
- A historical identity is free text. Nothing checks that it is accurate or publicly documented.
- Economic and domestic records came in Phase 17, below.

## Intelligence, unmanned, space and cyber (Phase 16)

Fictional records only. Nothing observes, tracks, targets or connects to any real system.

- **Kinds.** `intelligence` gained fields; `intel_capability`, `space_asset` and `cyber_system` are new. An unmanned system is an `equipment` record with `unmanned: { domain, role }`, so quantities and assignments follow the registry's rules. All new fields have defaults: older records still read.
- **Three accounts of the world.** World objects (a satellite's condition, a system's integrity) are the authoritative fictional reality. A report has a `standing`: fictional reality, national assessment or public information. A delegation is told what a report says only as the Board releases it.
- **Board-only fields.** `misleading` and `boardNote` are removed by `worldFor` for every audience, whatever the level. `accessIds` is replaced, for each delegation, by whether it has access.
- **Ownership.** Capabilities, space assets and digital systems with an owning delegation are national records: the owner sees them in full unless withheld. To hide a compromise from its owner, withhold the record and release a redacted variant.
- **Redacted variants** are ordinary disclosure rules. `shown.report` may state source, time, confidence and verification. Nothing is derived from the record.
- **Cross-domain links** (`aboutIds`, `dependsOnIds` and the rest) are ordinary references: checked at publication, removed for a viewer who was not given the target. A record still referred to cannot be retired until the reference is removed. To keep an old report readable, mark it outdated or replace it; do not retire it.
- **Attachments** (`crisis_attachment`, migrations `0014`, `0015`) are written once, typed by their bytes, checksummed, and never changed or deleted. A delegation may download one only while a record it currently holds in full carries it. The projector is sent none.
- **Orbits** (`src/lib/geo/orbits.ts`) are a schematic: ring size, speed and tilt are chosen for reading. At most 12 marks per asset and 600 in all, drawn at up to 30 frames a second, still under reduced motion.

Limits:

- A full disclosure sends the whole record. A released object still reveals its kind and identifier.
- A file already downloaded cannot be recalled. File names are shown to readers, so name them accordingly.
- An upload that is never attached to a report stays on disk and in the list.
- There is no editor for intelligence requests: they use directives, which cannot yet be submitted.
- Not checked in a browser. Canvas drawing speed has not been measured on the server's clients, the laptop or a projector; only the geometry and the server filter are timed in tests.

## Economy and domestic governance (Phase 17)

- **Kinds.** `economy`, `domestic` and `development`, all ordinary world objects: drafts, publication, history, audit and disclosure apply unchanged. `economy` and `domestic` are national records, one live record of each per delegation (checked at publication, and by the index in migration `0016`).
- **One place for each figure.** `src/lib/crisis/indicators.ts` defines every indicator once, with the record that holds it. Schemas, forms, the bulk tool and dashboards are built from that list. Energy and food security are held by the economy record only. Debt to GDP is derived. Leadership and institutions stay in the national profile. The profile's old `indicators` field is retired.
- **Separate measures.** A digital system's availability (`cyber_system`) and an essential service's availability are different things; neither is copied from the other, and the Board keeps them consistent.
- **Bulk adjustment** is `indicators.adjust` on `POST /api/eb/crisis/registry`. It writes to a draft, creates a missing record when setting a value, and fails as a whole.
- **History** is read from `crisis_revision`; nothing is stored twice. A delegation is sent the last 20 published states of its own records, figures and advisory only, leaving out states withheld from it then.

Limits:

- A full disclosure sends the whole record, advisory included. Individual figures cannot be released one at a time: use a redacted variant with the Board's wording.
- National packages cannot import economy or domestic records.
- Drafts made here have the basis "preparation". Attaching changes to an adjudication waits for the adjudication workspace.
- A development is not shown to the country it concerns without a disclosure rule.
- An advisory left empty in a bulk adjustment keeps the earlier one.
- Not checked in a browser.

## Documents and diplomacy (Phase 18)

One infrastructure for directives, communiqués, press releases and agreements. A directive has no categories.

- **Text** (`src/lib/crisis/richtext.ts`) is a closed set of nodes: paragraph, heading, bulleted and numbered lists, bold, italic. No HTML, links or images. Readers draw it element by element.
- **Versions.** The draft is one unsealed row, overwritten by autosave under an optimistic revision. Sending it seals the row; any change after that starts a new one. Attribution, signatories, addressees, places and files are stored with the version (`meta`) and sealed with it.
- **Signatures** are an authenticated delegation session's consent to one version, bound to a SHA-256 of its type, text, `meta` and file checksums. The signer sends back the hash it was shown. Readers are warned if the stored text no longer matches. They are not cryptographic key signatures: whoever can rewrite the database can rewrite both.
- **Joint documents** are submitted by their author only after every named delegation has confirmed the sealed text. Changing the text lapses the confirmations.
- **Agreements** are opened for signature. A signatory may withdraw its own consent; the signature stays on record. The Board records termination. Nothing here changes the world.
- **Sight.** Drafts are the author's alone. The Board sees what was submitted or opened. A named delegation sees only sealed versions that name it. Another delegation's document is answered as if it did not exist.
- **Publication** builds a new `publication` object with no owning delegation, from the title, plain text, byline and the places the Board ticks. The link back is in `crisis_release`, which no reader is sent. Files are never published.
- **External actors** are world objects (`external_actor`) released by ordinary disclosure rules. Replies (`crisis_response`) are read by the signatories only. Nothing leaves the application.
- **Intelligence sharing** copies a report the sharer holds in full, without its links or files and without any message. The copy cannot be recalled. It cannot be passed on.
- **No messaging.** Sharing, declining and withdrawing carry no free text from a delegation.

Routes: `GET/POST /api/delegate/crisis/documents` and `POST /api/delegate/crisis/files` (public, delegate session); `GET/POST /api/eb/crisis/documents` (private).

Assumptions to confirm:

- Delegations may draft while a channel is closed or the crisis suspended, but not send or sign.
- An author may withdraw a submitted document. An agreement another delegation has signed can only be left or terminated.
- Only the Board records termination. Whether the parties may end an agreement by mutual consent is undecided.
- Declining a joint document does not remove the delegation; the author removes it, which makes a new version.

Limits:

- A publication is plain text: formatting is not carried over.
- Anonymity cannot protect what the text, a pinned place or the timing of a release suggests. The Board reads it before publishing.
- Draft history is not kept: only sealed versions.
- If two tabs edit one draft, the second is asked whether to save its text over the other or discard it. The texts are not merged.
- Uploads cannot be deleted. Each delegation may hold 200.
- Delegations see changes by others at the next poll (up to 8 seconds); there are no notifications.
- Grouping, adjudication outcomes and clarification requests belong to a later phase.
- Not checked in a browser. The editor and both desks are untested on screen.

## Collation and adjudication (Phase 19)

- **Working record and world are apart.** Files (`crisis_case`), their submissions, links, notes and clarifications (migrations `0019`, `0020`) are the Board's own and change nothing. A decision is an `adjudication` object, published through the ordinary draft path, so it has history and audit. It has no disclosure rule, so only the Board sees it.
- **Consequences** are an ordinary changeset with basis `adjudication`. `applyChangeset` refuses one whose decision is `withdrawn` or `clarification_required`, from any screen. The editor is the World Editor's commands with one form over every kind.
- **Concurrency** is optimistic. A file has a revision; drafts already had one; an object changed since it was drafted refuses publication. Drafts touching the same object are pointed out beforehand. Presence is held in memory and locks nothing. Locking was not used: a chair who walks away would hold up committee.
- **AI** uses the existing queue. `ai_job.document_id` is now optional and `crisis_ref` names a file or submission. Code: `server/ai/crisis-tasks.ts`, `server/crisis/assist.ts`. Since 0.26.0 the model summarises, extracts, groups and compares only: drafting replies to communiqués and suggesting consequences were removed.

Assumptions to confirm:

- Refused as contradictory: executed without completion; completion under any outcome but executed or partially executed; interrupted without initiation; infeasible or clarification required with any authorisation. Other combinations are allowed.
- Nothing is published under `withdrawn` or `clarification_required`. `unsuccessful`, `infeasible` and `deferred` may carry consequences, which the Board writes itself.
- A submission belongs to one file. Once a decision answers it, it stays there.
- A clarification may be answered while the submission channel is closed, but not while the crisis is suspended or delegate access closed.
- A delayed or conditional development carries no disclosure rule until it is marked as happened.
- Agreements are not adjudicated; they stay in the Diplomatic Registry.

Limits:

- Delayed developments never fire by themselves. To time one, put it in a publication package and schedule that.
- Shapes are typed as coordinates here. To draw on the map, open the same draft in World Situation.
- National profiles and equipment assignments are still edited in the National Registry.
- Outcomes are not told to delegations here. Publication and briefings are how they learn of them.
- The page polls every 4 seconds; presence lapses after 15.
- Not checked in a browser. The workspace, the change-set editor and the delegate reply form are untested on screen.

## Publication and scheduling (Phase 20)

```
package ── own draft (articles, developments)  ┐
        ── attached drafts (map, nations, adjudication) ├─ one immediate transaction ─▶ world + replies + audit
        ── replies to communiqués               ┘
schedule ─▶ package     trigger: manual | conference time | simulation time | condition
```

- **Package** (`src/server/crisis/publication.ts`; `crisis_package*` tables). Attached drafts are applied first and references are checked once at the end, so an article may pin a place a map draft creates. A failure anywhere keeps nothing. A draft in an open package cannot be published or discarded elsewhere.
- **Checking and preview** apply the package inside a transaction that is rolled back, then read it through `worldFor`, the filter that serves readers. Errors block; warnings must be confirmed by the chair who publishes or approves.
- **Fingerprint.** A SHA-256 of every change, rule and reply. Publishing names the one the chair was shown; approval records it. Any edit, by either chair or in another editor, lapses both.
- **Sorts.** A publication is an official bulletin, fictional news, a national claim or a confidential briefing. Intelligence stays its own kind. The feed (`feedOf`) labels each in words, from what the viewer was sent; a partial release is a "Notice". Older publications read as news.
- **Projector.** (See Phase 23.) `marquee`, `spotlight`, `standfirst` and `breaking` are fields of the article, so they are sent only with a full release.
- **Corrections** are ordinary revisions with a note to readers. Earlier revisions and published packages are fixed by trigger.
- **Scheduler** (`scheduler.ts`, started by `server.ts`, every 5 seconds). All state is in `crisis_schedule`; publication settles the row in the same transaction, so a restart neither repeats nor loses one. It publishes by itself only a timed event a chair approved, unchanged, with no new warning. Everything else becomes "awaiting review" with the reason.

Assumptions to confirm:

- A pre-approved package more than 15 minutes overdue (`LATE_LIMIT_MS`), or due while the crisis is suspended, waits for review.
- Moving the simulation clock past a time makes it due then, so an overnight jump fires everything approved in between, in the order set.
- Conditional events are never automatic. A chair records the condition as met, then publishes from review.
- One chair's approval is enough; either may withdraw it, reschedule or cancel. Rescheduling asks for approval again.

Limits:

- One open schedule per package. Repeating events are not provided: "Next midnight" sets one time.
- The press release button on Submissions still publishes at once, outside any package.
- A publication withdrawn or corrected cannot recall what a reader has already seen.
- The server's time zone is not used: "midnight" is worked out on the chair's device for conference time, and in UTC for simulation time.
- AI help with preparing publications is not built.
- Not checked in a browser. The composer, scheduler, feed, marquee and spotlight are untested on screen.

## The Directorate (Phase 21)

`components/crisis/shell` is the frame around every `/crisis` route, so the map and its camera survive moving between workspaces.

- **One map.** A workspace that wants to show items (registry, draft or audience preview) lends them to the central map through `WorkspaceMap`. World Situation is the exception: its editing map takes the whole width.
- **Status** is one polled read (`server/crisis/directorate.ts`). Health is measured: scheduler heartbeat, `quick_check` (cached five minutes), migration count, newest file in the backup directory, the AI queue's last probe, and this screen's socket.
- **Inspection** (`inspect.ts`) under a perspective returns only what `worldFor` sends that audience, and no submissions or files.
- **No migration.** The stage marker and each chair's preferences are rows in `system_settings`. The stage is revision-checked and audited; it controls nothing.
- **Presence** is in memory and advisory. Conflicts are still caught by revisions on the records themselves.
- **Corrections** from the archive are ordinary `correction` drafts using `draft.restore`.

Limits: the central map and status are polled every four seconds rather than pushed. The archive reads the whole revision table on each query, which suits one conference. A retired record cannot be restored from the archive. Search matches words, not meaning.

## National War Cabinet (Phase 22)

- **One map, kept mounted.** Sections are read beside it (from 1000 px) or instead of it. The section is in the address after `#`. A card opened from a list leaves the camera where it was; "Centre the map on it" moves and closing moves back.
- **One snapshot.** `cabinetState` reads view, desk and notifications in one transaction. The poll sends a tag and gets "unchanged" when only the clocks have moved.
- **Notifications are derived**, never written: they come from the filtered view and desk, so they cannot name anything withheld. Only read marks are stored (`crisis_notice_read`), shared by all of a delegation's devices. A release is new again if what the delegation is shown of it changes.
- **Outcomes** reach delegations only through `crisis_outcome_release`, append-only, written by an explicit Board action. The adjudication object and the case stay with the Board.
- **Autosave** (`src/lib/crisis/autosave.ts`) keeps unsaved text in session storage, keyed by delegation and document, and cleared at sign-out. It asks before writing over a newer revision. The server treats a save identical to the latest text as done.
- **Limits.** Unsaved text is lost if the tab is closed while offline (the browser warns). A delegation's first sign-in shows every release as unread. A sign-in that expires leaves the text in that tab's storage until the same delegation returns or the tab closes. Not checked in a browser; map performance on real phones and tablets is unmeasured.

## Live Situation Room (Phase 23)

```
public view (worldFor public) ─┐
situation.state (preview, live) ┴─▶ resolveProgramme ─▶ SituationFeed.parse ─▶ /api/display/crisis ─▶ <Stage>
```

- **One boundary.** `situationFeed` (`src/server/crisis/broadcast.ts`) starts from the public view and only selects from it. A programme holds identifiers, never copies of records; one not public is dropped, identifier and all. Saving or taking one is refused. The feed schema strips anything it does not name.
- **Words the Board types** (heading, message, banner, marquee lines, speakers title) are not checked against anything. They are public once taken; the preview shows them first. Words in a stored sequence reach the wall when the step does.
- **One component, three places.** `<Stage>` draws the wall, the preview and the live monitor from the same feed shape, sized in container units.
- **State** is two `system_settings` rows with their own revision: preview, live, presets, sequence and speakers, and the held picture. It is keyed to the live instance, so a new crisis starts clean, and it changes nothing in the world.
- **Freeze** keeps the picture taken at that moment. Anything withdrawn since is removed from it, and anything cut back is replaced by the reduced form. A correction at the same level waits for unfreeze: blank the wall if it cannot. Clocks, deadlines and the speakers' time stay live.
- **Sequences** are worked out from their start time, so they survive a restart. A non-repeating one returns to the taken scene. Take stops a sequence and lifts a freeze. Banner and marquee stay as taken.
- **Speakers list** uses the shared server timer. It acts at once, with no preview.
- **Reconnect** logic is `src/lib/crisis/feed-link.ts`: socket signal, 5-second poll, 12-second silence watchdog, back-off to 8 seconds, late answers ignored.
- **Rendering** is all on the screen's device. The low profile and reduced motion draw still pictures; a lost graphics context rebuilds the map after 5 seconds.

Assumptions to confirm:

- The Presidential Speakers List is a list of delegations with equal time each, run by the chairs. The specification gives no rules for yields or points during it, so there are none.
- A released article is not put on screen merely by being published, except through its marquee line or spotlight mark.

Limits:

- Not checked in a browser. Layout at distance, transitions, map drawing, the console and real projector hardware are unverified. Extended operation is tested on the server and the reconnect logic only, with simulated time: browser memory over a session is unmeasured.
- The speakers list shows names as text, not placards.
- Replaying one event plays its effect if it has one; otherwise the camera only goes to it.
- A screen keeps what it has already received.

## Scenario Builder (Phase 24)

```
scenario (config, narrative, items, assets) ── validate ── snapshotOf ── instantiate ──▶ instance
        ▲                     │                                              initial snapshot + SHA-256
        └── import ◀── package (secretariat.scenario v1) ◀── export
```

- **Templates** are `crisis_scenario` and its items, plus `config` and `narrative` columns and `crisis_scenario_asset` (migration `0025`). Code: `server/crisis/scenarios.ts`, `scenario-assets.ts`, `scenario-package.ts`, `scenario-validate.ts`, `instantiate.ts`, `rehearsal.ts`; `lib/crisis/scenario.ts`. Routes: `/api/eb/crisis/scenarios{,/export,/assets}` (private listener, Board session).
- **Activation** builds a snapshot and instantiates it. A live activation is refused while validation has errors. Editing the master never reaches an instance.
- **Events** name the records they release (`releaseIds`, Board-only). Those are left out of the opening world. Each such event becomes a publication package and a schedule row, never pre-approved.
- **Validation** covers references, roster, hierarchy and inventory rules, assets, releases and confidentiality, then tries the activation in a transaction that is rolled back. Previews use `worldFor`, the filter that serves readers.
- **Rehearsal** instances are never shown to delegates or the projector. Test access is a `rehearsal` session on the private listener only, tied to one instance and delegation; it ends when the rehearsal closes, the chair signs out or the delegation is removed, and never falls back to a real delegate session.
- **Packages** name delegations by code and carry assets as base64 (40 MB of assets, 64 MB in all). Passwords, access codes and sessions are not included.

Assumptions to confirm:

- A scenario's `preapproved` mark is not honoured: a chair approves automatic publication after activation. Conditional events are never automatic.
- The narrative is planning material for the Board. It is kept in the instance's snapshot but not shown in the running crisis.
- Import always creates a new scenario.

Limits:

- While a live crisis runs, the Directorate desks work on it, so a rehearsal's content cannot be operated from them. Test access and the builder's controls still work.
- Test access is on the chair's own device; no codes are issued for others.
- The confidentiality check finds text copied verbatim (16 characters or more), not paraphrases.
- Media files attach only to intelligence reports. Some fields, unmanned systems among them, are edited as data.
- Hierarchy and inventory faults are reported one at a time.
- Scenarios cannot be deleted. Export fails if an asset file is missing.
- Validation briefly holds the database; results are cached for 60 seconds. Activation always checks afresh.
- Not checked in a browser.

## Lifecycle and clocks

`active ⇄ suspended → concluded`. Activation creates an active instance. Conclusion is final.

- **Conference time** is the server's clock.
- **Simulation time** is stored as a value, the moment it was set and a speed. It starts stopped.
- **Deadlines** are conference times, per channel. Suspension freezes the time left and stops the simulation clock; resumption restores both.

Channels (all closed at first): delegate crisis access, directives, communiqués, press releases, agreement signatures, intelligence sharing. Internet use is a notice only. Suspending and closing are never refused as stale.

`channelRefusal()` (`src/server/crisis/instance.ts`) is the gate: a live crisis, delegate access open, not suspended, channel open, before the deadline. **Every future submission endpoint must call it inside its transaction.**

## When the screens open

- `/delegate/crisis` opens only while a live crisis has delegate crisis access switched on. Otherwise it returns to `/delegate`, and an open screen leaves within a few seconds. After conclusion it shows only that the crisis is over.
- `/display/situation` opens only once a live crisis has been activated (never for a rehearsal). Before that it returns to `/display`. After conclusion it shows only that the crisis is over. It does not depend on delegate access.

## Routes

| Route | Listener | Who |
| --- | --- | --- |
| `/crisis`, `/crisis/[section]`, `GET/POST /api/eb/crisis` | private | Board |
| `/delegate/crisis`, `GET /api/delegate/crisis`, `POST /api/delegate/crisis/notices` | public and private | Delegate session |
| `/display/situation`, `GET /api/display/crisis` | private | Paired display or Board |

## Decisions from Phase 12

Confirmed by the project owner:

- Crisis access for delegates is its own switch, independent of the Delegate Portal switch.
- After conclusion delegates and the projector see only a conclusion screen.
- The wall's emergency blank also blanks the Situation Room.
- "Delayed" disclosure is a release time on any level.
- A delegation sees its own national records automatically unless withheld.
- The crisis screens open only when the Board has switched to a crisis.

Not yet confirmed:

- Delegates may read released matter while the crisis is suspended, but not submit.
- The Board may commit changes while the crisis is suspended.

## Limits

- The development fixture needs the demonstration committee.
- `event` world objects, such as a scenario's, never fire. The Event Scheduler lists them to be planned as scheduled events.
- The portal's link to the War Cabinet appears on the next page load, not live.
- The Situation Room is listed among connected displays without a "showing" version in Production.
- No attachments, rich text or AI yet.
