# Changelog

## 0.28.0 — Second pass on the HAL benchmark

- Resolution summaries are built by rule, one line per operative clause. A model paraphrase is used only where it traces to the clause; long resolutions quote clause openings and need no synthesis request.
- Equivalence differences must be shown in actors, obligations, scope, conditions or timing, else the answer is unsure. New "potentially equivalent" answer.
- Explanations cut at a length limit are marked, and the limits are higher.
- Benchmark: corrected the amendment summary check; one equivalence expectation relaxed (report/declare). **Not yet run on HAL.** No migration.

## 0.27.0 — Fixes from the HAL benchmark

- Technical or substantive is screened by rule first; a model is asked only about apparent spelling slips.
- Every answer schema asks for the reason before the verdict. Inconsistent answers show as unsure or possible.
- Equivalence and conflict compare the two proposals with each other, not each with the words it replaces.
- Contradiction findings state what differs and quote both clauses; uncertain ones show as possible inconsistencies.
- Findings that cite no sent clause are kept and shown, not silently reduced to a clean result.
- Page marks and headings are read by rule. Text addressed to a model is marked (a heuristic).
- Amendment analyses are queued before resolution analyses. Rule-only answers no longer mark Ollama reachable.
- Benchmark widened and checks that reasoning is off. **Not yet run on HAL.** Not checked in a browser. No migration.

## 0.26.0 — Local AI on the server

- Ollama now runs on the server itself. Only loopback addresses are accepted, and cloud models are refused. `CLAUDE.md` sections 2, 21 and 22 and `crisis.md` section 19 are revised.
- Two models with task routing: `qwen3:1.7b` for routine work, `qwen3:4b` for harder questions.
- New: resolution summary, extraction, gap and clarity checks, contradictions, redundancy, ambiguity and cross-document comparison; amendment summary, implications and related-clause check; crisis extraction. Rule checks of numbering, hierarchy and punctuation.
- Long documents are read in clause-aware parts. One priority queue, with out-of-date requests dropped and unchanged parts reused.
- **Removed:** drafting a simulated reply to a communiqué, and suggesting crisis consequences.
- Optional escalation: a doubtful routine check of a resolution queues the deeper analysis for the complex model. Off by default.
- Waiting requests show their place in the queue and a rough time.
- Migration 0026. New file `deploy/ollama.override.conf`.
- Not tried with a real model or on HAL. Not checked in a browser; the AI browser spec was updated but not run.

## 0.25.0 — Real setup and Windows

- `npm run db:setup` creates the real committee: both agendas, your chairs and one display, with no invented delegations.
- `npm start` now works on Windows. `npm run db:trial` seeds the trial data and reads `.env`; an existing trial credentials file is kept under a new name.
- Setup guide for test and real use on Ubuntu and Windows: `docs/DEPLOY.md`. Not yet run on either system.

## 0.24.0 — Clearer War Cabinet (delegate crisis side)

- Tabs are now Home, Write, Diplomacy, Map and Nation. A delegation lands on Home instead of the map.
- Home lists what waits on the delegation (questions, signatures, signed documents not yet sent, unsent drafts), what it can start, and the news.
- Write shows each kind of document with one line on what it is for and whether its channel is open. A document opens on its own, in three steps, and says what happens next.
- Notifications are only under the Notifications button. The duplicate list of external actors on Diplomacy is gone.
- On narrow screens the map is built when its tab is first opened.
- No migration and no change to what the server sends or accepts. Not checked in a browser; browser specs were updated but not run.

## 0.23.0 — Clearer delegate portal (committee side)

- Tabs are now Home, Draft, Amend and Read. Home asks what the delegate wants to do and shows where their drafts and amendments stand.
- Draft: prepare, choose, send, with the expected PDF layout, a clear confirmation and a Received, With the Board, Verified progress line.
- Amend: its own tab. Choose a clause, then numbered steps ending in a before-and-after check. With one resolution open it goes straight to the clauses. Your amendments are listed there.
- Read no longer carries per-clause amendment links.
- The portal state now carries the document and progress step for each of the delegation's receipts, and for each resolution whether it takes amendments and how many the delegation has sent. No migration.
- Crisis side unchanged. Not checked in a browser; the portal browser spec was updated but not run.

## 0.22.0 — New visual style and frames

- The interface is restyled as a printed gazette: paper grey, black, one red, heavy rules, square flat buttons. Fonts are Archivo Black, Source Serif 4 and JetBrains Mono, bundled locally. The wall is black and keeps Anybody.
- Board: one header with a Committee or Crisis switch and short section names (Now, Delegations, Documents, Amendments, Correspondence, Record, Screen, Settings), a status strip that never scrolls, the current stage as the page title, and a "Waiting on you" bar.
- Delegates: one header, a status strip and Now, Write and Library tabs; the War Cabinet's sections sit along the bottom on phones.
- Crisis workspaces are grouped under Situation, Inbox, Publish, Records and Setup. Keyboard shortcuts are unchanged.
- No functions removed, no migration, no new runtime dependencies.
- Delegate screens adapt to the device: safe areas on notched phones, no zoom on focusing a field on iOS, no stuck hover after a tap, equal War Cabinet tabs, a landscape layout, tabs hidden while typing on touch screens, and two-column lists on wide screens.
- Not checked in a browser. Contrast has not been re-measured.

## 0.21.0 — Chair accounts

- Settings now manages Executive Board accounts: add any number of chairs, give a new password, disable and restore. Passwords are generated and shown once. Disabling or resetting signs that chair out.
- New private endpoint `GET/POST /api/eb/accounts`. No migration.
- `scripts/seed-trial.ts` loads a full set of invented data into a separate trial database.
- Not checked in a browser.

## 0.20.0 — Phase 24, Scenario Builder

- New Board-only workspace `/crisis/scenarios`: create, duplicate, edit, import, export and validate scenarios, with records, media, narrative planning and an event timeline.
- Rehearsals with a faster simulation clock, reset, and test access as a delegation on the chair's device.
- Activation validates the scenario (errors block a live crisis), keeps an immutable snapshot and turns events with releases into unapproved scheduled packages.
- Migration `0025_crisis_scenario_builder`. Back up before upgrading. No new dependencies. No CISMUN XIII scenario is configured.
- Not checked in a browser.

## 0.19.0 — Phase 23, Live Situation Room

- The Situation Room is a 16:9 map-centred broadcast with seven scenes: world map, article spotlight, crisis briefing, orbital view, Presidential Speakers List, submission countdown, intermission. Banner and marquee run over any of them.
- Broadcast Control has preview and live monitors, take, freeze, blank, camera presets, article and event selection, banner and marquee editing, event replay, the speakers list and automatic sequences (only when a chair starts one).
- The wall no longer lists every public record beside the map. Articles appear when chosen, or when marked for the spotlight at publication; other matter is on the map.
- `GET /api/display/crisis` now returns the Situation Room feed. New private route `GET/POST /api/eb/crisis/broadcast`. `?projector` on the archive route is removed.
- A screen rebuilds a lost map by itself and reconnects after a silent link. `?quality=low` limits one screen's drawing.
- No migration and no new dependencies: the state is two rows in `system_settings`.
- Not checked in a browser. Browser specs updated but not run.

## 0.18.0 — Phase 22, National War Cabinet

- War Cabinet rebuilt around the map: Strategic Map, National Register, Documents, Foreign Affairs, Situation Briefing. The map stays in place while the others are read; below 1000 px one is shown at a time.
- Records and documents open in cards on the map without moving it.
- Notifications with unread marks kept on the server; a strip of submission deadlines.
- Outcomes: the Board releases a recorded outcome, with an optional message, to authors and joint signatories (`outcome.release` in Collation and Adjudication). Nothing is released automatically.
- Drafts not yet on the server survive a reload in that tab; a save repeated after a lost reply is no longer a false conflict.
- The cabinet poll answers "unchanged" when nothing shown has changed. Small touch devices with 4 GB or 4 cores or fewer start in low drawing quality.
- New endpoint `POST /api/delegate/crisis/notices` (public). `GET /api/delegate/crisis` now returns view, desk and notifications.
- Migrations `0023_crisis_war_cabinet`, `0024_crisis_war_cabinet_integrity`. Back up before upgrading. No new dependencies.
- Not checked in a browser. Browser specs updated for the new layout but not run.

## 0.17.0 — Phase 21, Crisis Directorate

- One Directorate workspace: a central map with the chosen workspace beside it. Layouts: both, map only, workspace only.
- National and record inspector opened from the map, search or another record, following the links between them.
- Controls kept in every workspace: stage marker, submission channels and deadlines, clocks, suspension, wall blank and screens, assistance, health, perspective.
- Search (`/`), crisis sentences in the command line (Ctrl K), `g` shortcuts. Each chair's layout is remembered on the server.
- Health of application, database, connection, AI and backup. Checked database backup on demand.
- Overview at `/crisis`; activation and lifecycle moved to `/crisis/administration`.
- Broadcast Control and Historical Archive (with corrective revisions) replace their placeholders.
- New private endpoints under `/api/eb/crisis/directorate`. No migration, no new dependencies.
- Not checked in a browser. Browser specs updated for the new addresses but not run.

## 0.16.0 — Phase 20, Publication, News and Event Scheduling

- Publication Desk (`/crisis/publications`): packages of bulletins, news, national claims, confidential briefings, developments, corrections, drafts from the map, registry and adjudication, and replies to communiqués. Checks, per-audience preview, all-or-nothing publication.
- Event Scheduler (`/crisis/events`): manual, conference-time, simulation-time and conditional events; pre-approved automatic publication; review queue; reschedule, disable and cancel. Survives restarts without repeating.
- War Cabinet and Situation Room: chronological news and briefing feed that names each sort of item. Situation Room: marquee and spotlight.
- Articles gain sort, marquee, spotlight, breaking and correction fields. Published press releases are marked as national claims.
- A draft held by a publication package can no longer be published or discarded from other screens.
- New endpoint `/api/eb/crisis/publications` (private).
- Migrations `0021_crisis_publication`, `0022_crisis_publication_integrity`. Back up before upgrading. No new dependencies.
- Not checked in a browser.

## 0.15.0 — Phase 19, Unified Directive Adjudication and AI Assistance

- Collation and Adjudication (`/crisis/adjudication`): filtering, files of related submissions, assignment, conflicts and dependencies, internal notes, clarification requests, presence of the other chair, stale-edit refusal.
- Eight outcomes, with authorisation, initiation and completion recorded apart and kept in history. Recording a decision changes nothing in the world.
- One change set per decision covering geographical, military, intelligence, space, cyber, economic, domestic and diplomatic consequences, plus publications and held events. Preview by audience; publication is a separate act.
- Developments may be immediate, continuing, delayed or conditional. Held ones are not disclosed and do not fire by themselves.
- Delegations answer the Board's questions in the War Cabinet, once each.
- Local AI, six new features, all off: summaries, grouping, contradictions, continuity, draft replies to communiqués, high-level consequences. Advisory only.
- New endpoint `/api/eb/crisis/adjudication` (private).
- Migrations `0019_crisis_adjudication`, `0020_crisis_adjudication_integrity`. `0019` rebuilds the AI queue table. Back up before upgrading. No new dependencies.
- Not checked in a browser, and not tried against a real model.

## 0.14.0 — Phase 18, Crisis Documentation and Diplomacy

- War Cabinet: free-form directives, communiqués, press releases and agreements in a rich-text editor with autosave, attachments, map places, joint signatories, submission confirmation and revisions. Intelligence sharing.
- Submitted and signed versions are fixed; signatures are bound to the exact text.
- Submissions (`/crisis/submissions`): confidential authorship, publication of press releases (attributed, anonymous or pseudonymous), replies to communiqués.
- Diplomatic Registry (`/crisis/diplomacy`): agreements, termination records, relationships and commitments, external-actor directory, shared intelligence.
- New endpoints: `/api/delegate/crisis/documents`, `/api/delegate/crisis/files` (public), `/api/eb/crisis/documents` (private).
- Migrations `0017_crisis_documents`, `0018_crisis_documents_integrity`. Back up before upgrading. No new dependencies.
- Browser checks not run. The new screens are unverified in a browser.

## 0.13.0 — Phase 17, Economy and Domestic Governance

- Economy and Governance (`/crisis/governance`): one economy record and one domestic record per delegation; developments (leadership, domestic, humanitarian) with map references.
- Economy: GDP, treasury, inflation, debt, economic stability, industrial capacity, energy security, food security, supply-chain integrity, advisory. Money is in US dollars. Debt to GDP is worked out when shown.
- Domestic: public confidence, political stability, internal security, civilian resilience, government continuity, essential services, emergency policy register.
- National institutions gain status, successor and a leadership mark, in the National Registry.
- Bulk adjustment of one indicator for several delegations (set, add, change by percent), previewed, all or nothing, into a draft. Inspection of one country with its published history.
- A delegation sees its own figures, advisories and past published states. Figures withheld from it at the time stay out of its history.
- The unused `indicators` field of a national profile is retired; a non-empty value is now refused.
- Migration `0016_crisis_one_nation_record`. Back up before upgrading. No new dependencies.
- Browser checks not run. The new screens are unverified in a browser.

## 0.12.0 — Phase 16, Intelligence, Unmanned Systems, Space and Cyber

- Intelligence Directorate (`/crisis/intelligence`): reports with standing (fictional reality, national assessment, public information), source, time, confidence, verification, completeness, outdated, contradiction, replacement, links to records of any domain, map references, attachments and Board-only notes; national intelligence capabilities.
- Redacted variants of a report may state their own source, time, confidence and verification, per audience.
- Unmanned systems as a kind of equipment inventory, edited in the National Registry.
- Space and Cyber (`/crisis/systems`): satellites and constellations with orbital class, owner, operator, condition, services and access; digital systems with availability, integrity, resilience, disruption and recovery.
- Schematic orbital view on every crisis map, inset on the projector when public assets exist.
- War Cabinet: permission-filtered intelligence, capability, unmanned, space and cyber sections.
- Attachments: PDF, PNG or JPEG, 10 MB, under `DOCUMENTS_PATH/crisis`. `GET/POST /api/eb/crisis/attachments` (private); `GET /api/delegate/crisis/attachments/[id]` (public).
- Fixed: the World Editor no longer drops report fields it does not show when saving a report.
- Migrations `0014_crisis_attachments`, `0015_crisis_attachment_integrity`. Back up before upgrading. No new dependencies.
- Browser checks not run. The new screens are unverified in a browser and drawing speed has not been measured on real devices.

## 0.11.0 — Phase 15, National Profiles and Military Registry

- National Registry on `/crisis/nations`: profiles with identity, institutions, a country's own force structure, fictional capability parameters and national records; formation hierarchies; equipment with assignments, condition and readiness; installations.
- Refused before anything is kept: cycles, upside-down hierarchies, another delegation's parent, installation or formation, more assigned than held, the same formation allocated twice, the same inventory or formation recorded twice.
- Subtree duplication (never copies equipment), profile copy, all-or-nothing JSON import, retirement that returns equipment to stock.
- War Cabinet: read-only National Register with stable references (`FMN-…`, `EQP-…`, `INS-…`, `NAT-…`). Installations naming a delegation are now that delegation's records. Formation and installation facts on the map.
- `POST /api/eb/crisis/registry` (private). No migration, no new dependencies.
- Two synthetic national packages in `docs/examples/`. No real allocations.
- Browser checks: the new registry spec passed once; the full browser suite has not been run since this phase.

## 0.10.0 — Phase 14, World Editor, map effects and information visibility

- World Editor on `/crisis/world`: points, lines, areas, custom regions, labels, annotations, installations, formations, territorial control, effects and map documents, in shared drafts with undo, history, preview per audience and explicit publication.
- Server geometry validation. Disclosure rules editable per object, with a stand-in shape for approximate release.
- Symbolic effects (strike, movement, smoke, disruption, emergency pulse, territorial transition); Low, Standard and Cinematic profiles; reduced motion and still fallbacks.
- Documents read on the map, several per place, full screen, related events, camera kept.
- `GET/POST /api/eb/crisis/world` (private). Migration `0013_crisis_draft_steps`. Back up before upgrading. No new dependencies.
- The map itself (Phase 13) has no separate entry here.

## 0.9.0 — Phase 12, crisis architecture and database foundation

- Crisis extension, activated separately from committee proceedings: scenario templates, isolated live and rehearsal instances, fixed initial snapshot.
- World objects with persistent identifiers, draft changesets committed in one transaction, append-only history and audit, server-side disclosure by audience.
- Activation, suspension, resumption and conclusion; simulation clock; per-channel switches and deadlines.
- Routes `/crisis`, `/delegate/crisis`, `/display/situation`. New endpoints: `GET /api/delegate/crisis` (public), `/api/eb/crisis` and `GET /api/display/crisis` (private).
- Synthetic development fixture: `npm run crisis:seed` (demonstration data only).
- Migrations `0011_crisis_foundation`, `0012_crisis_integrity`. Back up before upgrading. No new dependencies.
- Foundation only: no map, Scenario Builder, submissions or adjudication screens. See [docs/CRISIS-ARCHITECTURE.md](docs/CRISIS-ARCHITECTURE.md).

## 0.8.0 — Phase 08, formal debate and voting

- Formal debate on one resolution in eleven EB-directed steps, each with its own wall scene. Submitter queues come from the verified resolution; separate for and against lists.
- One voting engine for procedural motions, amendments and draft resolutions: fixed eligibility snapshot, quorum check, one vote at a time, close then confirm, cancellation.
- Physical counts, delegation-by-delegation recording and authenticated digital ballots on the Delegate Portal, with selectable ballot visibility.
- Consensus recorded without numbers. Resolutions end adopted, rejected, withdrawn or scrapped, with the working text fixed.
- Record of Proceedings lists votes taken. Results reach the wall only when the Board takes them.
- New endpoints: `POST /api/delegate/ballot` (public), `/api/eb/votes` (private).
- Migrations `0009_voting`, `0010_voting_immutability`. Back up before upgrading; a vote left open by 0.7.0 must be cancelled and reopened. No new dependencies.
- Not tried on Ubuntu, the tunnel or real devices.

## 0.7.0 — Phase 07, Amendment Ledger and legislative version control

- Amendment operations desk: consideration queue, amendment in hand with word-level comparison, integrity monitor and intelligence inspector.
- Deterministic analysis: duplicates, shared and overlapping targets, conflicting operations, dependencies, mootness, stale targets, and words of negation, obligation, discretion, scope, exception and condition. Suggested order.
- Optional retrieval of related proposals by local embeddings; language-model comparison limited to plausible pairs.
- Grouping, consolidation and separation with provenance. No automatic merging.
- Presentation, speeches and voting in amendment deliberations. Adoption writes a new immutable working version in one transaction, keeping clause identifiers and renumbering.
- Integrity count, scrapping workflow, final-vote block and publication of the final text. No reversal policy is assumed.
- Chamber Display: amendment, amendment speech, voting, result, submission window and scrapped scenes now come from the record.
- Migrations `0007_amendment_ledger`, `0008_amendment_immutability`. No new dependencies.
- Not tried against a real model, tunnel or Ubuntu host.

## 0.6.0 — Phase 06, optional local AI

- AI provider interface and an Ollama provider: connection test, model discovery, schema-validated analysis, embeddings, cancellation. Private addresses only; no redirects; no other provider.
- Persistent job queue with one request at a time, retries, time limit, reuse of answers, deduplication, cancellation, suspension and recovery after restart. An absent laptop costs no attempt.
- Four suggestions, each off by default and asked by the Board: doubtful lines in a draft, equivalence, conflict, technical or substantive. Shown in pencil; nothing acts on them.
- Settings: Local AI panel with address, models, switches, health, latency, queue and diagnostics.
- Benchmark script and set-up guide (`docs/AI.md`), including an SSH reverse tunnel.
- Migration `0006_ai_jobs`. No new dependencies.
- Not tried against a real model, tunnel or Ubuntu host.

## 0.5.0 — Phase 05, Delegate Portal

- Delegation codes: issue, regenerate (ends every session), revoke, bulk issue with one-time CSV.
- Separate server-enforced switches for the portal, PDF submissions, amendment submissions, ballots and chits; internet permission shown to delegates.
- PDF upload during lobbying with progress, receipts and status, into the Document Registry.
- Amendment editor for clauses, subclauses and word ranges; original wording captured by the server; base version and permanent clause identifier recorded; submissions immutable.
- One submission window per resolution with a server deadline, extension and early close.
- Amendment Ledger for the Board: admit, decline, order, publish "not adopted" or "withdrawn". Delegate ledger with verified and working text.
- Public listener allows four new delegate endpoints, each with one method.
- QR code for the portal address, which is now validated.
- Fixed: a delegation removed from the roster could still sign in.
- Migration `0005_delegate_portal` (rebuilds the `document` table). Migrations now run with foreign keys off and verify them afterwards.

## 0.4.1 — Chamber console and motions

- Raised motions wait in an order of voting, most disruptive first; the Board can move them. When one carries, the others are recorded as not voted.
- Times are set as a motion is raised (total and per speaker as the kind requires) and beside the clock or speakers list where they are used.
- The Chamber is laid out as cards, with tabs for Floor, Motions, Points and Delegations. The left order panel and the quick-action buttons are gone.
- Fixed: a blank column beside the document verification workspace.
- The Chamber Display shows the waiting motions in voting order. All movement on the wall is removed for now, including the turn between scenes.

## 0.4.0 — Phase 04, Document Registry and resolution processing

- PDF submission by the Board: type, signature, completeness and size checks; generated storage names; read-only originals with SHA-256.
- Extraction in a separate process with memory and time limits, one at a time, resumed after restarts. PDF.js for text and positions; Tesseract (bundled English data) for pages without text.
- Deterministic structuring into metadata, parties and nested clauses with permanent identifiers. Unplaced lines and doubts are listed as warnings.
- Verification workspace: original beside a Tiptap text editor, outline, metadata, clause inspector, warnings, versions and record of corrections.
- Approval by either member against the latest roll call; immutable versions; recorded correction workflow; withdrawal.
- Original PDF on the Chamber Display with page, fit, zoom, pan, scroll following and temporary highlights.
- Export of the original, and of verified text as JSON or plain text from a layout model that final PDF generation will use.
- Migrations `0003_documents`, `0004_document_immutability`. Dependencies added: `tesseract.js`, `@tesseract.js-data/eng`, `@napi-rs/canvas`, `diff`, `@tiptap/core`, `@tiptap/pm`, `@tiptap/react`.

## 0.3.0 — Phase 03, Chamber Display and Production

- Twenty-three purpose-built scenes and an emergency blank, sized for 16:9 projection.
- Separate public-data projection with a strict schema; `GET /api/display/state` on the private listener only.
- Automatic scene triggers from procedural state. Results and announcements are never automatic.
- Production console: private preview, live programme monitor, scene library, take live, override, return to automatic, blank and restore, connected displays.
- Display WebSocket (`/ws/display`) with heartbeat, reconnection, state restoration and server-clock timer synchronisation.
- Original PDF presentation with PDF.js (sample document), page navigation, full-width views and optional clock.
- QR code for the delegate portal (`DELEGATE_PORTAL_URL`).
- Wall tokens `parchment` and `brass`.
- Dependencies added: `pdfjs-dist`, `qrcode-generator`; `jsqr` for tests.

## 0.2.0 — Phase 02, procedural engine and Delegation Register

- Procedural state machine with validated transitions, interruption and resumption.
- Sessions for two independent agendas; configurable speaking times; roster editing and CSV import.
- Keyboard roll call, quorum, late arrivals and recorded corrections.
- Opening speeches in roll order with skip, restore, reorder and late recognition.
- Server-timestamped clocks: speeches, consultations, lobbying, points of information, questions, yields, overtime.
- Motions with captured eligibility, moderated and unmoderated consultation, round robin, points of order, appeals.
- Revision-checked commands, live synchronisation between Board members, audit entry for every change.
- Command line with procedural verbs, context keyboard shortcuts, two-press confirmation.
- Migration `0002_procedural_engine`.

## 0.1.0 — Phase 01, foundation

- Next.js App Router, strict TypeScript, Tailwind, SQLite with Drizzle, Zod, ESLint, Vitest, Playwright.
- Persistent Node server with separate private and public listeners and an authenticated WebSocket heartbeat.
- Sign-in for Board, delegates and display, with audit entries and append-only history.
- Schemas, migrations and demonstration seed.
- Design system integration, Board shell, all specified routes, delegate portal gate, display holding scene.
