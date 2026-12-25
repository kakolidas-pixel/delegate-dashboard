# Architecture

## Process

One persistent Node.js process (`server.ts`, run with `tsx`) hosts Next.js (App Router), a WebSocket server and one SQLite connection. It is not serverless.

```
Board, display ── private network ──▶ :3000 private listener ─┐
                                                              ├─▶ Next.js + SQLite
Delegates ── Cloudflare Tunnel ─────▶ :3001 public listener ──┘
                                      (allowlist, deny by default)
```

## Ingress separation

- The public listener passes only `/delegate`, the delegate endpoints (sign-in, sign-out, state, one resolution, submissions, amendments, ballot, crisis; one method each) and `/delegate/crisis`, the icon and `/_next/static/`. Everything else is 404. Matching is on the raw request target (`src/server/ingress.ts`).
- It refuses WebSocket upgrades and any `next-action` header. The application defines no Server Actions; writes are route handlers, so each one has an address that can be allowed or denied.
- The server overwrites `x-secretariat-ingress` on every request. Board and display sessions are honoured only when it reads `private`; if absent it counts as public.
- Static JavaScript is readable on the public listener, including code for Board screens. It contains no data or secrets. Keep it that way.

## Authorisation

Three separate principals: `eb`, `delegate`, `display`, each with its own cookie and session kind. Every page, including each one under the Board layout, checks on the server (`requireEB`, `currentPrincipal`). The subject is re-read on each request, so disabling or revoking takes effect at once. `eb_user` has no role column: both members are equal.

- Board passwords: scrypt. Access codes and display keys: random, stored as SHA-256. Session tokens: 256-bit, stored hashed.
- Cookies: HttpOnly, SameSite=Strict, Secure by default on the public listener.
- CSRF: every write requires an `Origin` matching `Host`, in addition to SameSite.
- Failed sign-ins are rate limited in memory. Forms are capped at 4 KB.
- On the public listener `cf-connecting-ip` identifies the client. This is only trustworthy if nothing but the tunnel can reach that port.

## Real-time

`ws` on `/ws`, private listener, Board sessions only (displays use `/ws/display`), Origin checked. It sends a ready message, a five-second heartbeat that drives the connection bar, and the new revision number after each command. It never carries the record: clients fetch that from `GET /api/eb/state`. Sockets whose session has ended are closed. `ws` was chosen because it attaches to the same HTTP server, needs no external broker and runs unchanged on Ubuntu.

## Delegate Portal

```
phone ─ GET state / resolutions/:id (every 8 s) ─▶ session → switches → Zod-shaped payload
      ─ POST submissions / amendments ──────────▶ Origin · session · switches · stage or deadline ─▶ one transaction
```

- The delegation always comes from the session, never from the request. Switches are re-read on every request.
- `src/lib/portal.ts` defines what a delegate can receive; parsing strips the rest. Unverified, withdrawn and missing documents all answer 404. No original PDF is served on the public listener.
- Polling, not sockets: the public listener refuses upgrades. Views are chosen by the URL fragment, so one page serves them all.
- Switches are one `system_settings` row with its own revision. Closing is never refused as stale. An unreadable row closes everything.
- `amendment_window` has one row per resolution. A request is late if `now >= deadline` when the server processes it, after the whole body has arrived.
- `amendment` rows cannot be deleted or reworded (triggers). A request key makes retries idempotent; a retry of an accepted request gets the same answer even after the deadline.
- A proposal is **stale** when the words it quoted no longer match the latest version. It is flagged, cannot be admitted or voted on and is never re-aimed.
- A document has exactly one submitter, `uploaded_by` (Board) or `submitted_by` (delegation), checked by the database.

## Amendments and versions

```
Board ─ POST /api/eb/amendments ─▶ one immediate transaction: revision checks → rules
          adoption: tally → applyChange() (pure) → document_version "amended" → amendment row → integrity → audit
```

- `src/lib/legislation/` is pure: `apply.ts` (one change to a structured text), `analysis.ts` (comparison, markers, order), `integrity.ts` (the count). `src/server/legislation/` holds the commands (`board.ts`) and the amendment before the committee with its public projection (`floor.ts`).
- Three representations stay apart: the original PDF, the latest `verified` version (the baseline for counting) and the latest version of any kind (the working text). Versions are immutable.
- Clause identifiers are never reassigned. Displayed numbers are rewritten only in lists that follow one plain numbering style.
- Staleness is exact: the quoted words must sit at the quoted place. An earlier edit that shifts a chosen range makes it stale, even if the words survive elsewhere. A change to other words of the clause that leaves the range in place needs the Board's acknowledgement.
- Decided amendments, dissolved groupings and scrapped resolutions cannot be reopened or deleted (triggers).
- Each command checks the revision the member saw; adoption also checks the text version. A failure part way rolls everything back.
- The wall receives the amendment presented, recorded tallies, windows and scrapped counts. Justifications, classifications, groups and findings are not read into the projection.

## Formal debate and voting

```
Board ─ POST /api/eb/votes ──────┐
Motion and amendment commands ───┼─▶ one immediate transaction ─▶ vote + vote_ballot ─▶ audit
Phone ─ POST /api/delegate/ballot┘            (server/voting/record.ts; rules in lib/voting/rules.ts)
```

- The debate (resolution and step) is part of `agenda_proceedings`. Steps are a guide, not a sequence the server enforces; the guards are on the actions.
- A `vote` row stores its electorate when opened. Status goes open → closed → confirmed, or cancelled. A partial unique index allows one open or closed vote.
- Triggers forbid deleting a vote, changing its electorate, altering a settled vote, writing ballots unless the vote is open, and changing a resolution's disposition.
- Confirming applies the effect in the same transaction: motion carried or lost, amendment applied, or resolution disposed of.
- While a digital or secret ballot is open, the Board sees who has voted, not how. Secret choices are never written to the audit history, but `vote_ballot` still links delegation to choice: secrecy is from the screens, not from someone with the database file.
- The public projection gets the question, eligible count and threshold of an open vote, and confirmed **resolution** results. Delegation names appear only for public ballots.

## Local AI

```
Board asks ─▶ /api/eb/ai ─▶ input built from the record ─▶ ai_job (pending)
                                                            │ one at a time, never awaited by a request
                                                            ▼
                                     AiProvider (Ollama) ── SSH tunnel ──▶ laptop
                                                            │ Zod, strict
                                                            ▼
                                     ai_job.result ─▶ shown in pencil while the input is unchanged
```

- `src/server/ai/`: `provider.ts` (interface), `ollama.ts`, `tasks.ts` (prompts and answer shapes), `queue.ts`, `service.ts` (commands and views), `settings.ts`.
- Nothing in `src/server/ai/` writes to documents, amendments or proceedings. Requests go only into `ai_job` and the audit history.
- A job's key hashes the task, prompt version, models and input. A unique index allows one live job per key.
- Delegate text is sent as JSON inside a data block, with angle brackets escaped. The real protection is that a reply can only fill fixed fields, which nothing acts on.
- The endpoint is checked at each call: every address it resolves to must be private. The check and the connection look the name up separately, so a hostile DNS server could differ between them; prefer the tunnel or a literal address.
- Routes are under `/api/eb/`, which the public listener refuses. Settings are one `system_settings` row; unreadable means suspended.
- Set-up: [AI.md](AI.md).

## Chamber Display

```
committee record ─┐
display state ────┼─▶ project()  ─▶ PublicScene (strict schema) ─▶ GET /api/display/state
server clock ─────┘   src/lib/display                               private listener, display or Board session
```

- **Projection** (`src/lib/display/project.ts`) builds each scene field by field; the Zod schema in `scenes.ts` drops anything it does not name. Point notes, rulings, appeal text, attendance notes, custom-time labels, access status and member names are never included.
- **Preview** runs the same function in the Board's browser from its own snapshot. Nothing about it is sent to the server until the scene is taken.
- **Display state** (blank, held scene and its wording, internet notice) is one `system_settings` row with its own revision, so production work never makes a procedural command stale. Each change is audited. Blanking needs no revision. A stored state that cannot be read blanks the wall.
- **Sync:** `/ws/display` carries only `ready`, `changed` and `beat`; the client then fetches. It reconnects with back-off and refetches on every `ready`, so reloads and server restarts restore the scene. Screens that miss two heartbeats are dropped. Each reports the version it is showing, which Production compares with the current one. The list of connected screens is held in memory.
- **Timers:** the scene carries the stored timer facts and the server's time. Each screen measures its offset from that time (less half the round trip), so a wrong device clock does not matter.
- **Blank** replaces the payload itself; no content is sent while blanked.

### Automatic triggers, first match wins

| Condition | Scene |
| --- | --- |
| Session suspended / adjourned / not sitting | Intermission / Adjournment / Opening |
| A motion is being voted on | Voting |
| A question, answer or point of information is open, or a speech was yielded to questions | Questions and answers |
| A motion is proposed and no speech is running or paused | Motion consideration |
| Roll call, opening speeches, each consultation, lobbying | The matching scene |
| Formal debate or amendments | Main submitter, co-submitter, or for and against, by who has the floor |
| Open floor with a clock | Speech composition |
| Otherwise | Opening (holding) |

A vote's result is **never** automatic: the Board takes it in Production, which is the confirmation before publication (§17). Announcements and sample scenes are never automatic. No trigger reads documents under review, correspondence or analysis.

## Data

SQLite (WAL, `synchronous=FULL`, foreign keys on) through Drizzle. Migrations in `drizzle/`.

Tables: `committee`, `agenda`, `session`, `delegation`, `eb_user`, `audit_event`, `system_settings`, the document tables, `amendment`, `amendment_window`, `amendment_group` and `resolution_state`, `ai_job`, plus `auth_session` and `display_device`.

- `audit_event` is append-only, enforced by triggers. Phase 01 records sign-ins, refusals, sign-outs and seeding.
- `attendance` holds one row per delegation per session (no row is pending). `agenda_proceedings` holds each agenda's procedural record (stage, queues, timers, motions, points, appeals) as one JSON document.
- `committee.revision` is the single concurrency counter for committee state.
- Public data is read by `getPublicScene()`, which selects public columns by name.

## Procedural engine

```
Board screen ─ POST /api/eb/command {expectedRevision, command}
                 │ private listener · Origin · session · Zod
                 ▼
             execute()  one immediate SQLite transaction
                 │ revision matches, else 409 and nothing changes
                 │ apply() (pure rules) → store → audit entry → revision + 1
                 ▼
             snapshot returned; revision announced on /ws
```

- `src/lib/procedure/engine.ts` is pure: record + command + facts (time, attendance, durations) → new record, or a `ProceduralError`. The stage table is in `machine.ts`.
- **Concurrency:** of two actions taken on the same screen state, one is applied and the other is refused (409) and returned the current record. The client sends its own rapid actions in order and drops the queued ones if any is refused.
- **Timers** store the duration, extension, time used and the server start time; nothing ticks on the server. Refreshes, reconnections and restarts cannot lose time. A clock left running during an outage keeps running. Pausing is explicit; suspension pauses every clock.
- **Interruptions:** a consultation sets the previous stage and clocks aside and closing it restores them. The roll call returns to the stage it was called from.
- **Agendas and sessions:** queues and records belong to the agenda and carry into its next session; attendance belongs to the session. One session sits at a time.
- **Motion order:** waiting motions are kept in the order of voting (`DISRUPTION_ORDER` in `types.ts`, then the longer total, then the shorter per-speaker time, then the earlier raised). The Board may move any of them. A carried motion marks the others `superseded`, except when it is of kind "other".
- **Times:** `Proceedings.times` holds what was set in committee for the agenda; anything absent uses the standing default from Settings.
- A single JSON document per agenda suits one committee and keeps every rule testable. Queries across motions would want tables; the audit history already lists each disposition.

## Documents

```
upload ─▶ checks ─▶ data/documents/<uuid>.pdf (0400, SHA-256)
                    │ queued row
                    ▼
        worker.ts (child process: PDF.js, Tesseract) ─▶ lines with positions
                    │
                    ▼
        extractResolution() (pure) ─▶ draft + warnings ─▶ Board verifies ─▶ document_version (immutable)
```

- The original is never rewritten. Its row cannot be deleted or its file columns changed (triggers), and every read re-checks the checksum.
- `document.draft` is the only mutable text. `document_extraction` and `document_version` are immutable. Version 1 is the registered baseline; corrections add versions.
- Documents carry their own revision, so document work never makes a procedural command stale.
- The child process receives no environment secrets and is killed after `EXTRACTION_TIMEOUT_MS` (5 min); heap `EXTRACTION_MEMORY_MB` (1024). The heap limit does not bound native image memory; page count (60), OCR pages (30) and render size (8 megapixels) do.
- A clause's source boxes must be places the file was actually read from; the server drops any other.
- The wall gets only verified drafts. A paired display can fetch a PDF only while the Board has that document on the wall. Nothing under `/documents` exists on the public listener.
- Scroll following (`view`) is not revision checked or audited; taking, highlighting and taking down are.

## Crisis extension

Separate `crisis_*` tables, its own revisions and routes, and a map drawn by each client from local files. Nothing in committee proceedings reads it. See [CRISIS-ARCHITECTURE.md](CRISIS-ARCHITECTURE.md).

## Source layout

| Path | Contents |
| --- | --- |
| `server.ts` | Listeners, startup, shutdown |
| `src/server/` | Database, auth, ingress, realtime, queries, `proceedings.ts` (the authoritative record). No React |
| `src/app/(board)/` | Private Board routes and shell |
| `src/app/delegate/`, `src/app/display/` | Separate layouts that do not inherit the Board shell |
| `src/components/proceedings/` | Live provider, Chamber, roll call, floor, queue, business, register |
| `src/lib/procedure/`, `src/lib/majority.ts` | Rules, thresholds, command schemas |
| `src/components/`, `src/lib/` | Other interface and pure functions |

## Assumptions

- A session row exists before the committee opens (`scheduled`).
- The display needs pairing even on the private network.
- Attendance, delegation names, motion wording and recorded motion counts are public: they are spoken in committee.
- The internet-use line on the lobbying scene is a notice set by the Board. It controls no access.
- Zoom, pan, synchronised scrolling and highlighting for documents belong to the document phase. The display offers whole page and full width (top, middle, foot).
- The wall and its projection never read anything from the local AI.

## Interpretations made in Phase 02

The specification does not settle these. Please confirm or correct them.

- **Quorum** is needed to leave the roll call, to move between stages, to open a vote and to adopt by consensus. Losing it does not stop a speech in progress.
- **Appeals** have no stated threshold, so the Board declares the outcome.
- **Point types** are substantive, procedural, parliamentary inquiry and personal privilege. Only substantive points are held until the speech ends.
- **Yields** are to the Chair, to questions, or to another delegation. Nothing forbids yielding yielded time.
- **A carried motion to suspend or adjourn** is recorded; the Board then suspends or adjourns with its own control.
- **Observers** can be registered. They may speak and be called in the roll but are not counted for quorum or votes.
- **Removing a delegation** hides it and keeps its history.

## Not yet enforced

- Chits are not built; their switch changes only wording on the portal.

## Decisions

- **Procedural motions** carry on a simple majority of voting delegations present, not of votes cast (confirmed by the project owner). "Present" covers both "present" and "present and voting".
- **One-third signatories** is calculated on the delegations present: `ceil(present / 3)`. Main submitters do not count as signatories.
- **Amendments are first degree only.** No amendment to an amendment.

## Decisions made in Phase 04

- **Signatories** are checked against the latest roll call taken (confirmed by the project owner), and listed delegations marked absent do not count (confirmed). Observers do not count.
- A correction that leaves submitters and signatories unchanged does not repeat the threshold check.
- No AI assistance is used in extraction.

## Interpretations made in Phase 05

Please confirm or correct them.

- **Lobbying period** for uploads means the stage is lobbying, including while a consultation interrupts it. The lobbying clock running out does not close uploads; moving stage does.
- **Who may submit:** any registered delegation with a code, including observers (marked in the Board's ledger) and delegations recorded absent.
- **Whose name is on a draft:** the upload need not come from the main submitter named in the PDF. The registry shows who sent it.
- **Admission.** Proposals reach other delegations only once the Board admits them. Justifications are shown to the author and the Board only.
- **Extending** a closed or lapsed window reopens the same window.

## Interpretations made in Phase 06

Please confirm or correct them.

- **Nothing is analysed by itself.** Delegates' submissions go to the laptop only when a member asks.
- **Technical or substantive** from the model is a suggestion only. The Board's own ruling is recorded separately.
- **Identical** proposals (same target, operation and wording) are marked without using the model.
- An absent laptop is waited for up to 2 hours.

## Interpretations made in Phase 07

Please confirm or correct them.

- **Operative clauses** counted are the top-level ones. A substantive change to a subclause counts against its parent, including a new subclause inside an original clause.
- **Baseline** is the latest verified version. Once an amendment is adopted, the text can no longer be corrected.
- **At the threshold** no further amendment is adopted. Declaring the resolution scrapped is a separate, irreversible act. Until then, a reasoned correction of a classification can lift the trigger.
- **The final-vote block** applies to the resolution under deliberation.
- **Amendment votes** need a simple majority of voting delegations present, fixed when the vote opens, with quorum. Abstention is open only to those not "present and voting". How they are taken is described under Formal debate and voting.
- **Consolidation** is limited to proposals on the same clause and place. The Board may set the wording, which clears the classification.
- **Replacing a whole clause** replaces its subclauses too, because the proposal quoted them.
- **The suggested order** is a heuristic: clause by clause, the most far-reaching first.

## Interpretations made in Phase 08

Please confirm or correct them.

- **Denominator.** Every majority, including two thirds for a draft resolution, is of the eligible voting delegations present when the vote opens. Abstentions, missing and invalid ballots therefore count against.
- **Quorum** is required to open a vote, and again at close for a result that would pass.
- **Attendance changes** do not alter the electorate of an open vote.
- **Abstention** is refused in procedural votes and to delegations "present and voting".
- **Disposition is final.** There is no corrective event to reopen a resolution. §23 expects corrections to be recorded events; this needs a policy.
- **Publishing the final text** is still a separate act that can precede the final vote; disposition also fixes the final version. §15 says to publish after final disposition. To be decided.
- The vote record publishes results for resolutions only. Motion and amendment results reach the wall as they did before.

## Open questions

- **Order of disruption.** The specification does not define one. The default is adjourn, suspend, close debate, lobbying, unmoderated, round robin, moderated, formal debate, other. To be confirmed by the Board.
- **Co-submitters who are also signatories** are counted, with a note. The specification excludes only main submitters.
- **Reversal and the scrapping threshold.** If a later amendment restores an original operative clause, does that clause still count as substantively changed? Undecided, and no policy is implemented. Restored clauses are flagged. Where the threshold is reached only if they count, final voting is held and there is no override in the application.
- **Private network encryption.** Not yet chosen. Over plain http, Board passwords and session cookies can be read by others on the same network.
