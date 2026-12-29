# THE SECRETARIAT
**Crisis Directorate — Master Development Specification**
**Version 1.0**

## 1. Project scope

Extend The Secretariat with a comprehensive, configurable geopolitical crisis simulation platform for CISMUN XIII DISEC.

The existing parliamentary system must remain operational and independent of crisis activation.

The crisis system shall comprise three principal interfaces:

* Crisis Directorate: confidential Executive Board administration.
* National War Cabinet: delegation-specific information and document submission.
* Live Situation Room: public projector presentation.

The platform is a directive-driven crisis simulation, not a conventional strategy game.

Do not hardcode a particular storyline, country allocation, military inventory, initiating event or predetermined conclusion.

## 2. Existing architecture

Preserve the technical architecture established in CLAUDE.md.

* Ubuntu laptop hosts the application, SQLite database, local assets and authoritative world state.
* Ollama runs on the server itself (HAL), on 127.0.0.1. The personal laptop operates the EB interface in a browser.
* Delegates access the platform through authenticated browser sessions.
* Public access uses the existing secure tunnelling architecture.
* The projector uses an independent browser client.
* All essential functionality must operate without external AI services.
* No additional paid infrastructure or mandatory commercial API dependencies.

Reuse existing authentication, delegation identities, permissions, document infrastructure and broadcast systems wherever appropriate.

## 3. Creative direction

Retain substantial creative autonomy over visual design.

Develop a distinctive geopolitical situation-room aesthetic informed by professional cartography, intelligence publications, institutional archives, diplomatic systems and broadcast production.

Avoid generic SaaS dashboards, excessive card grids and superficial military-game aesthetics.

The interactive map must be the central visual element of the crisis experience.

Prioritise usability, information hierarchy, projector legibility, responsiveness and accessibility.

## 4. Crisis procedure

The Executive Board controls the crisis lifecycle manually.

The ordinary operational sequence is:

1. Publish crisis update.
2. Open submission channels.
3. Allow delegate negotiation and document preparation.
4. Close relevant submission channels.
5. Collate submitted documents.
6. Adjudicate outcomes.
7. Prepare world-state revisions.
8. Publish the next crisis update.

The EB may interrupt, extend, suspend, reorder or repeat these stages.

Support Presidential Speakers Lists and other EB-controlled parliamentary interventions.

Maintain independent controls for directives, communiqués, press releases, agreement signatures, intelligence sharing, delegate portal access and internet policy.

Do not implement compulsory turns, automatic action points or fixed submission limits.

## 5. Authoritative world state

Maintain a persistent, versioned and server-authoritative fictional world state.

Distinguish between:

* Objective fictional reality.
* Publicly disclosed information.
* Delegation-specific knowledge.
* Unverified or contradictory information.
* Unpublished EB preparations.

Every consequential modification must be attributable to an EB-approved event, adjudication or corrective revision.

Draft changes must not affect live state.

Published changes must preserve historical records.

## 6. Geographical system

Implement a high-performance interactive geographical engine using MapLibre GL JS or an appropriately justified equivalent.

Support four geographical levels:

* Global geography and sovereign boundaries.
* National administrative subdivisions.
* Custom simulation regions.
* Local geographical features and settlements.

Use appropriately licensed, locally hosted geographical assets wherever feasible.

Support political, terrain, administrative, maritime, situation-room and optional satellite imagery styles.

Keep underlying geographical boundaries separate from fictional effective territorial control.

Support independent layers for military, territorial, diplomatic, intelligence, humanitarian, economic, infrastructure, space and historical information.

Provide globe and flat-map modes where technically practical.

## 7. Map editing and visual effects

Provide the EB with tools for creating and editing points, polygons, lines, regions, labels, fictional formations, installations and event markers.

Support symbolic visualisations of fictional strikes, movements, territorial changes, disruption, smoke, emergency pulses and other scenario developments.

These effects are presentation elements, not real-world operational planning tools.

Perform visual rendering, animations, clustering, camera movement and effects on client devices.

The server remains responsible for authorised state, permissions, event definitions and publication.

Provide configurable visual quality, reduced-motion support and static fallbacks.

## 8. Map-linked documents

Allow crisis updates, news articles, intelligence reports, press releases, agreements and other documents to be associated with one or more geographical locations.

Selecting a map pin should open an in-map document viewer without navigating away from the map.

Support multiple documents per location, chronological browsing, full-screen expansion and related-event references.

Preserve camera position, zoom and active layers when closing a document.

## 9. Information visibility

Support per-object and per-document disclosure rules.

Possible recipients include:

* EB only.
* All delegations.
* Public and projector.
* Selected delegations.
* All except selected delegations.

Support full, approximate, redacted, delayed and headline-only disclosure.

Implement visibility filtering on the server before data reaches a client.

Never transmit confidential information to unauthorised clients and rely on CSS or interface restrictions to conceal it.

Provide an EB perspective selector for inspecting the world as any delegation or public viewer.

## 10. National profiles

Provide individually configurable national profiles.

Each profile may contain:

* National identity and government structure.
* Fictional military capabilities.
* Formation hierarchy.
* Equipment inventories.
* Simulated installations.
* Intelligence capabilities.
* Unmanned systems.
* Space assets.
* Cyber infrastructure.
* Economic indicators.
* Domestic conditions.
* Diplomatic relationships.
* Initial national briefings.

Allow manual balancing of smaller countries through plausible fictional capability adjustments and additional scenario-created assets.

Do not implement automatic national power rankings or assigned national objectives.

## 11. Military registry

Support country-specific organisational hierarchies, including commands, corps, divisions, brigades, regiments, battalions, fleets, wings, squadrons and reserves.

Permit authentic organisational terminology and publicly documented historical formation identities.

Operational inventories, deployments, installation details, readiness and crisis-specific capabilities must be fictional scenario data.

Maintain persistent identifiers, parent-child relationships, equipment allocations, simulated condition, availability, associated installations and historical records.

Delegates may inspect their authorised records and reference them in directives.

They must not directly execute military actions through the interface.

## 12. Intelligence and unmanned systems

Support configurable fictional capabilities for reconnaissance, surveillance, intelligence collection, information assessment and counterintelligence.

Provide simulated drone inventories and intelligence assets.

Intelligence reports must support source identity, timestamp, confidence, verification status, attachments, geographical references and recipient-specific disclosure.

Allow conflicting, incomplete, outdated and misleading reports within the fictional narrative.

Intelligence requests shall use the ordinary free-form directive system.

## 13. Space and cyber

Provide a fictional satellite registry supporting individual assets and grouped constellations.

Track ownership, operator, orbital class, simulated condition, service availability and access permissions.

Provide a schematic client-rendered orbital visualisation.

Do not require live satellite tracking or physically accurate orbital prediction.

Represent cyber developments through fictional digital-system availability, integrity, resilience, disruption and recovery indicators.

Do not implement actual intrusion, exploitation or surveillance functionality.

## 14. Economy

Implement a predominantly passive national economic dashboard.

Support GDP, treasury, inflation, debt, economic stability, industrial capacity, energy security, food security and supply-chain integrity.

Use USD for monetary presentation.

Economic changes arise from EB-approved crisis developments and directive outcomes.

Do not implement compulsory budgeting, commodity markets, procurement shops, automatic taxation or detailed economic micromanagement.

## 15. Domestic governance

Support national leadership, government continuity, emergency policies, public confidence, political stability, internal security, civilian resilience and essential services.

Allow country-specific constitutional and institutional structures.

Maintain a register of fictional emergency policies and leadership developments.

All consequential changes require EB approval.

Domestic conditions are informational and event-driven rather than compulsory gameplay mechanics.

## 16. Crisis documentation

Support three principal free-form document types:

* Directives.
* Communiqués.
* Press releases.

Directives may propose any action within the fictional simulation, subject to EB adjudication.

Communiqués are addressed to simulated entities outside the delegate allocations, including international organisations, media organisations, individuals and non-participating governments.

Never send actual external communications.

Press releases may be attributed, anonymous or pseudonymous, subject to EB publication controls.

The EB must retain confidential knowledge of the actual submitting delegation.

Public anonymity must be preserved across document metadata, map pins, notifications, feeds, exports and projector presentation.

Support rich-text editing, attachments, map references, autosave, submission history, revisions and optional joint signatories.

Do not provide delegate-facing AI document drafting.

## 17. Diplomacy

Support free-form international agreements, digital signatures, joint directives, diplomatic relationships and authorised intelligence sharing.

Require explicit authenticated consent from each participating delegation before recording its signature or joint submission.

Maintain immutable signed document versions.

Distinguish diplomatic commitments from their implementation in the authoritative world state.

Do not implement private messaging, diplomatic chat rooms, negotiation channels or group chats.

Delegates negotiate physically.

## 18. Adjudication

Provide a central collation and adjudication workspace.

Support grouping related submissions, identifying conflicts, recording dependencies, assigning EB reviewers, requesting clarification and preparing outcomes.

Submission timestamps must not automatically determine fictional chronology.

Support executed, partially executed, unsuccessful, deferred, interrupted, infeasible, withdrawn and clarification-required outcomes.

Distinguish authorisation, initiation and successful completion.

Allow the EB to attach changes across all national and geographical systems to an adjudication.

Rejected or withdrawn submissions must not automatically produce substantive world-state changes.

## 19. AI integration

Use the existing Ollama provider and queue, with Ollama on the server itself.

AI may assist with:

* Summarisation.
* Entity and information extraction, including what is left unspecified.
* Document grouping.
* Contradiction identification.
* Narrative continuity.

AI must not draft crisis updates, news articles or replies, suggest or adjudicate the outcome of a directive, or modify crisis state.

(Revised 2026-12-29. The earlier list also allowed fictional external-actor responses, intelligence report drafting, suggested consequences and publication preparation.)

AI must remain advisory.

Treat delegate submissions as untrusted data.

Validate structured AI outputs.

Do not grant AI direct database mutation, publication or administrative tools.

Provide deterministic and manual alternatives when Ollama is unavailable.

## 20. Publication

Provide a unified publication composer combining:

* EB-created narrative developments.
* Adjudicated delegate consequences.
* Continuing developments.
* Scheduled events.
* Public articles.
* Confidential briefings.
* Map revisions.
* National statistics.
* Communiqué responses.
* Projector presentation material.

Commit approved publication packages transactionally.

Ensure associated national and geographical changes remain consistent with the published information.

Support previewing the package from each recipient's perspective.

## 21. Scheduling

Maintain separate conference time, simulation time and submission deadlines.

Support manual, conference-time, simulation-time and conditional events.

Support midnight updates and overnight developments.

Only explicitly pre-approved scheduled packages may publish automatically.

Conditional developments should normally enter an EB review queue.

Allow events to be disabled, rescheduled, rewritten or replaced.

## 22. Crisis Directorate

Provide an EB-only operational workspace containing:

* World Situation.
* National Registry.
* Collation and Adjudication.
* Intelligence Directorate.
* Diplomatic Registry.
* Publication Desk.
* Event Scheduler.
* Broadcast Control.
* Historical Archive.
* Crisis Administration.

Keep essential crisis controls persistently accessible.

Support simultaneous chair operation, editing presence, conflict detection and shared drafts.

Either chair may perform authorised administrative actions.

## 23. National War Cabinet

Provide a map-first delegation-specific interface.

Principal sections should include:

* Strategic Map.
* National Register.
* Documents.
* Foreign Affairs.
* Situation Briefing.

Provide authorised national information, document creation, diplomatic signatures, intelligence sharing and notifications.

Do not allow direct modification of authoritative national or geographical state.

Support laptop, tablet and mobile browsers.

## 24. Live Situation Room

Extend the existing independent projector interface.

Provide:

* Full-screen public world map.
* Scrolling news marquee.
* Breaking-news banners.
* Geographical event pins.
* Article spotlights.
* Crisis briefings.
* Symbolic map animations.
* Orbital visualisation.
* Presidential Speakers List.
* Submission countdown.
* Intermission.
* Emergency blank screen.

Support preview/live separation, camera presets, scene transitions and independent projector rendering.

The projector must receive public information only.

## 25. Scenario Builder

Provide an EB-only preparation environment.

Support:

* Scenario creation and duplication.
* General configuration.
* Manual country customisation.
* Formation and inventory editing.
* Initial geographical state.
* Diplomatic starting conditions.
* External actors.
* Narrative planning.
* Initial intelligence distribution.
* Event scheduling.
* Media preparation.
* Scenario validation.
* Import and export.
* Isolated rehearsal instances.

Separate scenario templates from live instances.

Activation must create an immutable initial snapshot.

Changes to a master scenario must not silently alter an active crisis.

## 26. Data integrity and reliability

Extend the existing SQLite architecture with transactional state changes, persistent identifiers, foreign-key constraints, indexes, version histories and audit records.

Store large media and geographical assets outside the database, with validated references.

Maintain backups and recovery procedures.

Implement reconnect handling and state resynchronisation.

Ensure that scheduled events survive application restarts without duplicate publication.

## 27. Explicit exclusions

Do not implement:

* Delegate marking.
* Assigned national objectives.
* Leaderboards.
* Private diplomatic messaging.
* Automatic combat engines.
* Compulsory economic management.
* Delegate-facing AI drafting.
* Real-world operational military planning tools.
* Actual external communications.
* Hardcoded crisis storylines.
* Hardcoded final country allocations.

## 28. Development discipline

Follow the existing CLAUDE.md requirements.

Implement the crisis extension in discrete phases.

Before each phase, inspect the existing repository and identify reusable components.

Avoid unnecessary architectural rewrites.

Use strict TypeScript, validated schemas, migration-safe database changes and automated tests.

Document architectural decisions and unresolved limitations.

Do not fabricate successful test results.

Stop after completing the requested phase and report implementation status, tests, known limitations and recommended next steps.
