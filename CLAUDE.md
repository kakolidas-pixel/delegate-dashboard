# CLAUDE.md — The Secretariat: Permanent Project Specification

**THE SECRETARIAT**
**CISMUN XIII — DISEC**
**Master Project Specification v2.0 (Section 5 revised)**

---

## 1. Project identity

Build The Secretariat, a bespoke committee administration and parliamentary proceedings application exclusively for the Disarmament and International Security Committee of CISMUN XIII.

This is not a generic MUN platform or conference-wide administration system.

The application digitises committee administration while preserving conventional parliamentary debate. Delegates are not ordinarily required to interact with the application.

The two committee agendas concern commercial space satellites and dual-use governance, and the regulation of artificial intelligence in modern conflict.

Support independent records for each agenda and multiple committee sessions.

---

## 2. Hardware and deployment architecture

The application and local AI inference run on one dedicated Ubuntu server.

(Revised 2026-12-29: Ollama moved from the personal laptop to the server.)

**HAL — Ubuntu server** (Intel Core i5-8265U, 4 cores / 8 threads, 14 GiB usable RAM, no GPU, Node.js 24):

- Hosts the production web application.
- Hosts the authoritative SQLite database.
- Manages real-time synchronisation.
- Processes uploaded PDFs.
- Maintains document storage and backups.
- Manages asynchronous AI analysis jobs.
- Runs Ollama for local AI inference on the CPU, reached at `http://127.0.0.1:11434`.
- Hosts the public internet tunnel.

**Personal laptop:**

- Runs the Executive Board console through a browser.
- Handles independent marking activities outside this application.
- Does not host the database or inference.

The public display may operate through a Mac, iPad or another compatible browser connected to Apple TV through AirPlay, or through HDMI.

Support additional private EB clients.

Both EB members have equal operational authority.

---

## 3. Technical architecture

Use:

- Next.js App Router.
- React.
- TypeScript strict mode.
- Tailwind CSS.
- Customised accessible interface primitives.
- SQLite with Drizzle ORM.
- Zod for runtime validation.
- WebSocket-based synchronisation.
- PDF.js for PDF rendering and extraction.
- Tiptap for structured document editing.
- Tesseract for OCR fallback.
- jsdiff for text comparisons.
- Ollama for optional local inference.
- Vitest for unit and integration tests.
- Playwright for end-to-end tests.

Use compatible stable dependency versions.

Bundle fonts, icons and necessary runtime assets locally.

Do not introduce paid services or external runtime dependencies without justification.

Use a persistent Ubuntu-compatible Node.js deployment rather than a serverless architecture.

Choose and document a WebSocket implementation compatible with the production deployment.

---

## 4. Interface boundaries

Maintain three strictly separated interfaces:

1. Private Executive Board console.
2. Public Chamber Display.
3. Restricted Delegate Portal.

Public clients must receive only authorised public data.

Never include private ballots, confidential correspondence, unapproved submissions, internal AI recommendations or administrative credentials in public payloads.

Enforce permissions on the server, not merely through interface visibility.

---

## 5. Visual identity and creative direction

You have creative autonomy over the application's visual identity, typography, colour palette, spatial composition, component design and interaction patterns.

The Secretariat should feel like a bespoke digital parliamentary institution, purpose-built for CISMUN XIII DISEC.

Do not simply reproduce conventional MUN software, administrative dashboards or generic SaaS interfaces.

Draw inspiration from parliamentary institutions, legislative document systems, diplomatic publications, contemporary editorial design, broadcast production consoles and professional operational software.

Develop an original and coherent visual language rather than directly copying any existing product.

### Design objectives

- Distinctive and institutionally credible.
- Refined without unnecessary ornamentation.
- Operationally efficient under live committee conditions.
- Information-dense where appropriate.
- Immediately comprehensible to unfamiliar users.
- Visually sophisticated without compromising performance.
- Consistent across the EB console, delegate portal and Chamber Display.

### Executive Board console

Prioritise operational speed, information hierarchy, keyboard accessibility and efficient use of screen space.

Design around the actual responsibilities of an Executive Board rather than conventional dashboard conventions.

Consider contextual navigation, progressive disclosure, command palettes, split-view workspaces and stage-specific interfaces where appropriate.

### Chamber Display

Treat the Chamber Display as a designed broadcast experience rather than an enlarged application interface.

Develop bespoke compositions for each procedural stage.

Roll call, opening speeches, lobbying, resolution presentation, amendment deliberations and voting should have recognisably distinct visual compositions while sharing a common institutional identity.

Use typography, motion, spatial hierarchy and transitions deliberately.

Ensure readability from the back of a committee room.

### Delegate Portal

Prioritise clarity, accessibility and submission efficiency.

Delegates should be able to complete their authorised tasks with minimal instruction.

The portal may use a simpler interpretation of the institutional identity.

### Creative freedom

You may independently determine:

- Colour palette.
- Typography.
- Navigation architecture.
- Layout proportions.
- Component styling.
- Iconography.
- Motion language.
- Light and dark appearances.
- Scene compositions.
- Document presentation aesthetics.
- Interaction patterns.

Previously discussed mockups and visual references are inspirational, not binding.

You may depart from them where a better design solution exists.

### Design constraints

- Preserve all procedural and functional requirements.
- Maintain strict separation between public and private information.
- Bundle essential visual assets locally.
- Do not introduce paid design dependencies.
- Maintain accessibility and sufficient contrast.
- Avoid unnecessary computational overhead.
- Do not invent official conference branding.
- Do not prioritise decorative effects over operational usability.

Establish and document a coherent design system before expanding the application.

Explain the rationale behind significant design decisions.

The design system is established in `design-system/DESIGN.md`. Treat it as the visual source of truth: read it before building or changing any interface, and take values from `design-system/tokens.css`. If it conflicts with this specification on procedure, security or function, this specification wins.

---

## 6. Navigation

Use hybrid navigation with persistent horizontal navigation and contextual side panels.

**Primary sections:**

- The Chamber
- Delegation Register
- Document Registry
- Amendment Ledger
- Correspondence
- Record of Proceedings

**Secondary sections:**

- Production
- Settings

**Required routes:**

- `/chamber`
- `/register`
- `/documents`
- `/documents/[id]`
- `/amendments`
- `/correspondence`
- `/records`
- `/production`
- `/settings`
- `/display`
- `/delegate`

The public display and delegate portal must not inherit the private EB layout.

---

## 7. Committee lifecycle

Support:

- Committee opening.
- Agenda selection.
- Session management.
- Roll call.
- Opening speeches.
- Parliamentary motions.
- Moderated consultation of the whole.
- Unmoderated consultation of the whole.
- Round robins.
- Lobbying.
- Resolution submission.
- Document verification.
- Formal debate.
- Amendment deliberations.
- Voting.
- Session suspension.
- Adjournment.

Use an explicit procedural state machine.

Allow EB-directed transitions and interventions where procedurally appropriate.

Do not make the application an irreversible wizard.

---

## 8. Procedural rules

Opening speeches follow roll call order.

Exclude absent delegations from the initial opening speech queue.

Support late arrivals and EB-directed queue adjustments.

Formal debate follows:

> Main submitter speech → Co-submitter speeches → Speeches for and against → Amendments → Final voting.

Support contextual questions and answers, POIs, yields, substantive points of order and procedural interventions.

Substantive points of order occur after speeches.

POI follow-ups and contention exchanges are at EB discretion.

Round robins are permitted.

Procedural appeals are permitted.

Division of the question is not permitted.

Adoption by consensus is permitted.

Only first-degree amendments are permitted.

Signatories must satisfy the one-third requirement, calculated on the delegations present.

Main submitters cannot count as signatories.

---

## 9. Majority calculations

Implement shared, tested functions.

For a valid non-negative integer denominator N:

- Simple majority: `floor(N / 2) + 1`.
- Simple majority returns zero when N is zero.
- Special majority: `ceil(2N / 3)`.
- One-third threshold: `ceil(N / 3)`.

Quorum requires a strict majority of registered voting delegations.

Procedural motions require a simple majority.

Amendments require a simple majority of eligible voting delegations present.

Draft resolutions require a special majority.

Capture the applicable eligibility snapshot when voting opens.

Reject invalid denominators.

Prevent a vote from passing with zero eligible voters or absent required quorum.

Do not silently change the denominator during an active vote.

---

## 10. Speaking engine

Implement a shared server-authoritative timer engine.

Support:

- Opening speeches.
- Main submitter speeches.
- Co-submitter speeches.
- Speeches for and against.
- Consultation speeches.
- Amendment justification.
- Amendment contention.
- Questions and answers.
- POIs.
- Yields.
- Extensions.
- Pausing and resuming.
- Custom speaking durations.

Maintain independent contextual speaking queues.

Persist timer state across refreshes and reconnections.

Opening speech scenes must display upcoming speakers alongside the active speaker and timer.

---

## 11. Resolution ingestion

Accept PDF submissions.

Preserve original uploaded PDFs as immutable source documents.

Extract:

- Resolution title.
- Committee and agenda.
- Main submitter.
- Co-submitters.
- Signatories.
- Preambulatory clauses.
- Operative clauses.
- Nested subclauses.
- Original page and text coordinates where available.

Use deterministic extraction first.

Use OCR when required.

Use optional AI assistance for ambiguous structures.

Never silently rewrite substantive language.

Require human verification against the original PDF.

Either EB member may approve a resolution.

Assign permanent internal clause identifiers independent of displayed numbering.

---

## 12. Document representations

Maintain three distinct representations:

1. Original submitted PDF.
2. Verified structured resolution.
3. Current amended working resolution.

Support original PDF presentation during formal debate before amendment deliberations.

Provide:

- Page navigation.
- Fit-page and fit-width modes.
- Zoom and pan.
- Synchronised scrolling.
- Temporary highlighting.
- Clause navigation.
- Optional speaker and timer overlay.
- Full-screen document presentation.

Do not reconstruct the original PDF for presentation. Render the actual source document.

Maintain immutable version snapshots for structured and amended documents.

---

## 13. Amendment submissions

Provide one dedicated amendment submission window per resolution.

Use a fixed deadline extendable by the EB.

Internet access is permitted throughout the amendment process, including after submissions close.

Internet permission, portal access, submission permission and ballot availability are independent controls.

Allow delegates to select a clause, subclause or text range and propose an insertion, deletion or replacement.

Capture:

- Authenticated delegation.
- Resolution identifier.
- Base version.
- Permanent target identifier.
- Original text.
- Proposed text.
- Justification.
- Submission timestamp.

Preserve original submissions.

Do not provide delegates with AI-generated amendment wording.

---

## 14. Amendment intelligence

Identify:

- Exact duplicates.
- Potentially equivalent proposals.
- Conflicting proposals.
- Complementary proposals.
- Overlapping target ranges.
- Structural dependencies.
- Stale amendments.
- Potentially inadmissible second-degree amendments.

Use deterministic structural analysis, lexical comparison, semantic embeddings and optional local language-model analysis.

Pay particular attention to legal modifiers, negation, obligation, discretion, scope, conditions and exceptions.

Explain the basis for suggested relationships.

Do not automatically consolidate, rewrite, reject or adopt amendments.

Identical amendments are handled at EB discretion.

The EB determines the order of consideration.

Preserve the provenance of every consolidated proposal.

---

## 15. Amendment deliberations

Support amendment presentation, justification, contention, questions and answers, and speeches for and against at EB discretion.

Display the original and proposed wording together.

Adopted amendments immediately update the working resolution.

Publish the final version after final disposition.

Revalidate pending amendments whenever the working document changes.

Never silently retarget an amendment to a different clause or modified text range.

---

## 16. Resolution integrity

The immutable registered resolution establishes the baseline.

Track unique original operative clauses substantively changed.

Exclude:

- Technical amendments.
- Preambulatory clauses.
- Newly inserted operative clauses.

Multiple substantive amendments to the same original operative clause count as one affected clause.

A deleted original operative clause counts as substantively changed.

When the number of affected original operative clauses reaches `ceil(original operative clause count / 3)`, block ordinary final voting and initiate the resolution-scrapping workflow.

Classification as technical or substantive requires EB confirmation.

AI recommendations are advisory.

Do not silently decide unresolved rules concerning reversal of previously adopted amendments. Document the issue and require an explicit policy before implementing reversal-related threshold behaviour.

---

## 17. Voting

Support physical and digital voting through a shared voting engine.

Physical voting supports aggregate tallies and individual delegation recording.

Digital voting requires authenticated delegation identity.

Prevent duplicate ballots.

Respect Present and Voting restrictions.

Do not permit abstentions in procedural voting.

Allow the EB to select ballot visibility for each vote.

Do not publish running results by default.

Distinguish abstentions, missing ballots and invalid ballots.

Require EB confirmation before publishing the outcome.

Support adoption by consensus as a separately recorded procedural outcome.

---

## 18. Delegate Portal

Use unique revocable delegation access credentials.

Do not require email registration.

Delegate functionality is available only during authorised stages.

Support:

- PDF uploads.
- Approved resolution viewing.
- Amendment submissions.
- Approved amendment ledger.
- Current working resolution.
- Digital voting.
- Confidential chits to the EB when enabled.

Delegates must not access private EB data or other delegations' confidential correspondence.

---

## 19. Correspondence

Support confidential delegate-to-EB chits.

Allow private EB replies.

Only chits addressed to the EB are collected by the system.

Do not implement delegate-to-delegate messaging or surveillance of private delegate communications.

---

## 20. Chamber Display

Implement a dedicated hardware-independent public display route.

Use responsive 16:9 compositions.

Support Mac, iPad, Apple TV through AirPlay, and HDMI presentation.

Do not implement the AirPlay protocol itself.

Provide automatic scene transitions, private preview, manual publication, manual override, automatic restoration and emergency blanking.

Maintain purpose-specific scenes for:

- Committee opening.
- Roll call.
- Opening speeches.
- Motion consideration.
- Moderated consultation.
- Unmoderated consultation.
- Round robin.
- Lobbying.
- Resolution introduction.
- Original resolution presentation.
- Main submitter speech.
- Co-submitter speeches.
- Speeches for and against.
- Questions and answers.
- Amendment submission window.
- Amendment consideration.
- Amendment justification and contention.
- Voting.
- Voting results.
- Resolution scrapped.
- Announcements.
- Intermission.
- Adjournment.

Do not mirror the EB console.

---

## 21. Local AI infrastructure

(Revised 2026-12-29.)

Ollama runs on the server itself. Use its native API on the loopback address only. No other computer, external API, paid service or cloud model.

Default models, configurable:

- Qwen3 1.7B for routine work: summaries, categorisation, extraction, missing information, basic clarity and formatting.
- Qwen3 4B for harder work: contradictions, cross-document consistency, amendment implications, conflicting clauses, redundancy, complex ambiguity.
- nomic-embed-text for semantic embeddings.

Use deterministic logic, not a model, for numbering and hierarchy, mandatory fields, formatting rules, exact differences, thresholds, permissions and crisis state.

Send `think: false`; temperature 0.1; context 4096; 4 CPU threads; keep-alive 30 minutes; one application inference job at a time; task-specific output limits; configurable timeouts.

Use asynchronous prioritised jobs, caching, cancellation and bounded retries. Segment long documents by clause; never truncate silently. Validate structured outputs through Zod.

Treat all uploaded documents and delegate text as untrusted data, never as model instructions.

The AI must not draft crisis updates or news articles, generate resolutions or amendments, adjudicate crisis directives, modify committee or crisis state, reject documents on semantic grounds, determine legality or make procedural rulings. Model outputs never execute procedural actions and are shown only in authorised EB interfaces.

Do not expose Ollama through the public tunnel.

The committee application must remain fully operational when Ollama is unavailable. See `docs/AI.md`.

---

## 22. Networking and security

The Ubuntu server is the authoritative host.

Use a private network for EB access and display clients. AI inference stays on the server.

Use Cloudflare Tunnel provisionally for public delegate access.

Separate private administrative ingress from public delegate ingress.

The public ingress must deny administrative routes and private API endpoints by default.

Protect HTTP routes, WebSocket upgrades and uploaded files.

Use authenticated sessions, secure cookies where appropriate, CSRF protection, rate limiting and upload validation.

Do not expose SQLite, Ollama, administrative development tools or arbitrary filesystem paths.

Use least-privilege service accounts.

Keep credentials outside source control.

Do not require public internet connectivity for ordinary local committee proceedings.

---

## 23. Data integrity

Use transactional updates for consequential actions.

Maintain immutable original PDFs and document versions.

Maintain append-only audit history.

Record actor, action, timestamp and relevant state changes.

Implement corrections through recorded corrective events rather than silent deletion.

Handle concurrent EB actions through authoritative state revisions, validation and transactional updates.

Provide backups, restoration and session recovery.

---

## 24. Operational priorities

Priority order:

1. Procedural integrity.
2. Application availability.
3. Timer and display responsiveness.
4. Submission and voting reliability.
5. AI-assisted intelligence.

AI processing must never block critical procedural operations.

Provide a manual AI suspension control.

Provide physical fallbacks for submissions and voting.

---

## 25. Explicit exclusions

Do not implement:

- Marksheet integration.
- Delegate-to-delegate messaging.
- Conference-wide administration.
- Crisis functionality until separately instructed. The crisis extension is specified in `crisis.md`; read it before any crisis work.
- Mandatory external AI services.
- Automatic AI-generated delegate documentation.

---

## 26. Development discipline

Implement features incrementally.

Read this specification before each development phase.

Do not silently reinterpret procedural requirements.

Document assumptions and unresolved questions.

Run relevant tests, lint checks and type checks.

Skip all in-browser verification during development: no Browser pane or Chrome checks, no screenshots and no Playwright runs. The project owner will ask for one full check of everything at the end. Until then, report browser behaviour as unverified.

Maintain README, architecture documentation and CHANGELOG.

Stop after completing the requested phase.

Do not automatically begin subsequent phases.
