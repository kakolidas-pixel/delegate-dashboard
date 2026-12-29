# The Secretariat

Committee administration and parliamentary proceedings for CISMUN XIII, Disarmament and International Security Committee. The specification is [CLAUDE.md](CLAUDE.md); the visual source of truth is [design-system/DESIGN.md](design-system/DESIGN.md).

**Status: Phase 08 (formal debate and voting).** The procedural engine, Delegation Register, Chamber Display, Production console, Document Registry, Delegate Portal, Amendment Ledger, formal debate on a resolution and voting (physical, digital and consensus) work, with optional analysis by local models on the server (not yet tried with a real model). Not built: chits. Unbuilt screens say so.

## Requirements

Node.js 24 LTS and npm. On the development Mac, Node was unpacked into `~/.local/node`:

```bash
export PATH="$HOME/.local/node/bin:$PATH"
```

## Start

```bash
npm ci
```

```bash
cp .env.example .env
```

```bash
npm run db:seed
```

```bash
npm run build
```

```bash
npm run start
```

`db:seed` creates **demonstration** records (42 invented delegations, two Board accounts, one display key) and writes freshly generated credentials to `.secrets/demo-credentials.json`. It refuses to run in production or on a database that already has a committee. Never use these at the conference.

For plain-http testing on your own machine set `PUBLIC_COOKIE_SECURE=false` in `.env`.

## Addresses

| Who | Address (ports from `.env`) | Signs in with |
| --- | --- | --- |
| Executive Board | `http://127.0.0.1:3000/login` | Username and password |
| Chamber Display | `http://127.0.0.1:3000/display` | Display key, once |
| Delegates | `http://127.0.0.1:3001/delegate` | Delegation access code |

Port 3000 is the private listener; 3001 is the public one and serves the delegate portal only. To reach the private listener from another device, set `PRIVATE_HOST` to the server's private-network address. The preview environment on the development Mac uses 3200 and 3201 because another program holds 3000.

### Chair accounts

**Settings → Executive Board** adds any number of chairs, all with the same authority. A generated password is shown once. **New password** and **Disable** take two presses and sign that chair out. Accounts are never deleted, and you cannot disable your own.

On a real server, `npm run db:setup` creates the committee and the first chairs. `db:seed` and `db:trial` are invented data only.

## Running a sitting

1. **The Chamber:** open the committee, take the roll call, then move to opening speeches. After that the console has four tabs: Floor, Motions, Points and Delegations.
   - **Motions:** pick the kind, the proposer and its times. Waiting motions are listed most disruptive first; "More" on a motion moves it earlier or later. Vote from the top. When one carries, the rest are recorded as not voted.
   - **Times** can also be changed beside the clock or speakers list in use.
2. **Settings:** standing default times, agenda titles, scheduling further sessions, and chair accounts.
3. **Delegation Register:** add, edit, import (CSV) and remove delegations.

CSV columns: `code,name,full_name,voting,position` (only `code` and `name` required).

### Keyboard

Keys are ignored while typing, in the command line, with Ctrl/Cmd/Alt, and on key repeat.

| Where | Key | Does |
| --- | --- | --- |
| Anywhere | Ctrl or Cmd K | Command line ("The Chair ...") |
| Roll call | P, V, A, U | Present, present and voting, absent, pending |
| Roll call | Arrows | Move through the roll |
| Floor | Space | Start, pause or resume the active clock |
| Floor | N | Next speaker |
| Floor | E, X | Extend 30 seconds, end |
| Floor | C | Close the question and return to the speech |
| Floor | R | Arm the reset control; press again to act |
| Production | B | Blank the display |
| Display | F | Full screen |

Adjourning, resetting a clock, removing a delegation and importing a roster take two presses.

## Draft resolutions

1. **Document Registry:** choose the PDF and agenda, then **Register the draft**. Reading it takes seconds; a scanned file takes longer.
2. Open it. Check the text against the original, correct it, match any unmatched delegation under **Details**, and **Save corrections**.
3. Tick the confirmation and **Approve as verified** (two presses). A roll call must have been taken.
4. **Show the original on the wall**. The wall follows your page, zoom and scrolling.

Originals are kept in `data/documents` (or `DOCUMENTS_PATH`). Back up that folder together with the database; either is useless alone. If OCR or reading fails, keep the paper copy and type the clauses in after submitting a readable PDF.

## The Delegate Portal

Delegates have four tabs: **Home** (what can be done now), **Draft** (send a whole resolution as a PDF), **Amend** (choose a clause and follow the numbered steps) and **Read** (verified resolutions and admitted amendments).

Before the conference:

1. Set `DELEGATE_PORTAL_URL` in `.env` to the public address, ending in `/delegate`, keep `PUBLIC_COOKIE_SECURE=true`, and restart. **Delegation Register** then shows its QR code.
2. **Delegation Register:** **Issue codes to all without one**, then download the CSV or copy the codes. They are shown once. Hand each delegation only its own, and delete the file afterwards.

In committee, the switches are on **Delegation Register**. All start closed.

| Switch | What it allows |
| --- | --- |
| Delegate Portal | Anything at all beyond signing in |
| PDF submissions | Uploading a draft, and only while the committee is lobbying |
| Amendment submissions | Proposing changes, and only inside that resolution's window |
| Ballots | Casting a ballot in the digital vote the Board has opened |
| Chits | Nothing yet. It only changes what the portal says |
| Internet permission | A notice to delegates and the wall. It controls no access |

- **Code lost or shared:** **Regenerate** beside the delegation. The old code and every open sign-in stop working. **Revoke** removes access.
- **Drafts** appear in the Document Registry marked with the submitting delegation, and are verified as the Board's own are.
- **Amendments:** see below. Delegates see only admitted proposals and their own. The server's clock decides what is late.
- **If the portal or the internet fails,** take drafts and amendments on paper and register drafts in the Document Registry yourself. Paper amendments cannot yet be typed into the ledger.

A delegation holds at most 5 registered drafts per agenda and 30 amendments per resolution.

## Amendments

**Amendment Ledger** holds one resolution at a time: the queue on the left, the amendment in hand in the middle, the integrity count and inspector on the right. **J** and **K** move through the queue.

1. Open the resolution's one submission window. Extend or close it as needed.
2. **Admit** or **Decline** what arrives. Set the order with the arrows, or take the suggested order.
3. Group related proposals, or consolidate proposals on the same clause and place. Submissions are kept as sent; **Separate** undoes it.
4. From formal debate, **Open amendment deliberations**, then **Present to the committee**. The wall follows. Start justification, contention, or speeches for and against as you see fit.
5. **Classify** it as technical or substantive. Then **Open the vote** and enter the count, or **Adopt by consensus**.
6. An adopted amendment changes the working text at once, as a new version. Proposals whose quoted words have changed are marked stale and are never moved to other words.
7. When substantively changed original operative clauses reach one third (rounded up), no further amendment is adopted and no final vote is allowed. **Declare the resolution scrapped** is a separate act and cannot be undone.
8. Once everything is disposed of, **Publish the final text**.

If the count depends on whether a restored clause still counts, final voting is held: the Board has to settle that rule first (see [architecture](docs/ARCHITECTURE.md)).

## Formal debate and voting

Approve the draft first. With the committee in formal debate, **The Chamber** shows a **Formal debate** panel. Choose the resolution and **Put it on the floor**.

The panel lists eleven steps: introduction, original document, main submitter, co-submitters, for and against, submission window, amendment review, deliberations, integrity check, final voting and disposition. **Next** follows that order; you may go to any step, and back. The wall follows each step.

- **Speakers:** submitters are listed from the verified resolution. Add others **For** or **Against**, then **Next for**, **Next against** or **Next speaker** (which alternates). Questions, points, yields and contention work as elsewhere.
- **Amendments** are run in the Amendment Ledger, as above.

### Taking a vote

Motions, amendments and draft resolutions use the same vote. Only one can be in hand. Before the first ballot you may change how it is taken.

| How it is taken | What you do | Ballot visibility |
| --- | --- | --- |
| Count entered by the Board | Enter the totals | Secret, or Board |
| Recorded delegation by delegation | Mark each delegation, then **Close the ballot** | Board, or public |
| Digital ballot | Delegates vote on their phones (open **Delegate Portal** and **Ballots**), then **Close the ballot** | Secret, Board, or public |

Then **Confirm the result**. Nothing takes effect before that. **Cancel the vote** keeps the record and changes nothing. **Adopt by consensus** records no numbers.

- Who may vote, and the number needed, are fixed when the vote opens. A delegation marked absent afterwards keeps its vote.
- A passing result cannot be confirmed if quorum was lost before the ballot closed.
- A count entered as totals cannot show that no "present and voting" delegation abstained. The screen says so; use a recorded or digital ballot if it matters.
- The wall never shows a running tally. To publish a resolution result, take the **result** scene in Production.
- A resolution ends **adopted**, **rejected**, **withdrawn** (with a reason) or **scrapped**. None of these can be undone.
- **If phones or the network fail,** cancel the digital vote and open it again as a physical one.

**Record of Proceedings** lists every settled vote: kind, denominator, majority, count or ballots, outcome and who confirmed it.

## Local AI (optional)

Ollama on the same server summarises resolutions, amendments and crisis files and points out possible gaps, contradictions and redundancy. Rules (numbering, thresholds, differences) are decided without a model. Everything is off until switched on in **Settings → Local AI**, all answers are advisory and Board-only, and nothing depends on it. **Suspend AI now** stops it at once. Set-up, routing, queue and benchmark: [docs/AI.md](docs/AI.md).

## The Chamber Display

1. On the screen: open `/display` on the private listener, enter the display key once, then press **Full screen** (or F). Send it to the room by AirPlay or HDMI from the operating system.
2. A device other than the server needs `PRIVATE_HOST` set to the server's private-network address.
3. **Production** (`/production`): choose a scene to preview it, then **Take live**. Taking a scene is a manual override until **Return to automatic**. **B** or **Blank the display** empties the wall at once.
4. To show a QR code for amendment submissions, set `DELEGATE_PORTAL_URL` in `.env` to the address delegates use, and restart.

A scene with nothing on the committee record shows sample content, under a "Sample content" strip and after a second press. Do not use one during a real sitting.

If a display loses the network it keeps its last scene and says it may be out of date. **A blank cannot reach a disconnected screen:** check the Displays list in Production, and use the projector's own mute if needed.

## Crisis

### The Directorate (`/crisis`)

The map stays in the middle and the chosen workspace opens beside it. Click a country or a record on the map to inspect it, or press `/` to search. `?` lists the shortcuts; Ctrl K takes commands such as "blanks the wall". Activation and lifecycle are under Administration.

"Stage" is a marker for the two chairs and opens or closes nothing. "Viewing as" changes the central map and inspector only.

"Back up the database now", under Health, writes a checked copy to `data/backups`. It does **not** include submitted files, attachments or map files; copy `data/documents` separately. There is no automatic backup, and restoring is manual: stop the server, replace `data/secretariat.db` (removing the `-wal` and `-shm` files beside it) and start again.

Separate from committee proceedings, and inactive until a Board member activates a scenario. To try it on demonstration data:

```bash
npm run crisis:seed
```

Then activate on `/crisis`, open **Delegate crisis access** (its own switch, separate from the Delegate Portal), and open `/display/situation` on a paired screen. Delegates reach `/delegate/crisis`. The map needs `npm run geo:fetch` and then `npm run geo:build` once.

### Scenario Builder (`/crisis/scenarios`)

For the Board only. The actual CISMUN XIII scenario has not been written.

1. **Create** a scenario, or duplicate or import one. Set the opening simulation time and clock speed.
2. **Records** adds national profiles, formations, inventories, map conditions, diplomacy, external actors, intelligence and events. A national package (`docs/examples/`) can be imported. Fields without a form are edited with **Edit as data**.
3. **Files** holds media. They can be attached to intelligence reports.
4. **Narrative** keeps the underlying reality, the public account, what each nation knows, what is undisclosed, and branching threads. Only the Board reads it. There are no national objectives and no fixed endings.
5. **Timeline** shows events: manual, timed or conditional. An event may release records held back from the opening world. An activated scenario waits for a chair to approve any automatic publication.
6. **Check and preview** lists errors and warnings, and shows the opening world as any audience. Errors block live activation.
7. **Rehearse and activate.** A rehearsal is a separate instance which no delegate or projector sees. It can run faster than real time, be reset to how it opened or from the edited scenario, and be entered as any delegation from the same device. Activation copies the scenario into a live crisis; later edits do not reach it.

A scenario package (`.json`) carries records, narrative and files, with delegations named by code. It contains no passwords, access codes or sessions, but it **does** contain the Board's secrets: store it accordingly. Importing always creates a new scenario.

After upgrading run `npm run db:migrate` (back up first).

### World Editor (`/crisis/world`)

1. **Start a draft.** Nothing in it reaches anyone until you publish.
2. **Add** a feature, formation, effect or document. Click the map to place points, drag to adjust, or type positions.
3. **Set disclosure.** With no rule, only the Board sees it (a delegation also sees its own formations). Anything short of full sends only the title, text and shape you write in the rule.
4. **Show the world as** any delegation or the public to preview the draft.
5. **Publish draft** (press twice). **Undo** steps the draft back; **History** restores an earlier published state into a new draft.

Effects are symbols for the story. They carry no range, yield or flight path. Each viewer chooses Low, Standard or Cinematic drawing and may reduce motion; a device that asks for reduced motion gets still pictures.

### National Registry (`/crisis/nations`)

Choose a country, start a draft, then add or import its profile, formations, equipment and installations, and publish. All operational matter is fictional. To try it, import `docs/examples/synthetic-continental.json` or `synthetic-maritime.json`. Delegations read their own records, with citable references, in the National War Cabinet; they cannot change them or order anything.

### Intelligence, space and cyber (`/crisis/intelligence`, `/crisis/systems`)

Fictional records only: nothing here surveils, intrudes, targets or tracks anything real. Start or choose a draft, add reports, capabilities, satellites or digital systems, set who is told what, preview with **Show the world as**, then publish. Unmanned systems are added as equipment on `/crisis/nations`. Delegations read what is released to them in the War Cabinet.

Attachments are kept under `documents/crisis` beside the originals, so the same backup covers them. After upgrading run `npm run db:migrate` (back up first).

### Economy and governance (`/crisis/governance`)

Start a draft, then either adjust one indicator for several delegations at once or edit one record. Nothing reaches a delegation until the draft is published.

- Each delegation has at most one economy and one domestic record. A figure left empty reads "Not stated".
- A delegation sees its own records unless withheld, with their published history. Add a disclosure rule to release a record to others or to the Situation Room. A full release sends the whole record.
- Money is in US dollars. Nothing is calculated over time: figures change only when the Board changes them.
- Leadership and institutions are kept in the National Registry (`/crisis/nations`).

### Documents and diplomacy (`/crisis/submissions`, `/crisis/diplomacy`)

Open **Delegate crisis access**, then the channel for each kind: directives, communiqués, press releases, agreement signatures, intelligence sharing. Delegations write in the War Cabinet; drafts save themselves and can be prepared while a channel is closed.

- **Submissions** shows who wrote everything. To publish a press release, read its text for anything that identifies the author, tick any places to pin, and publish. Files are not published.
- **Replies** to communiqués are read only by the delegations that signed them. Nothing is ever sent outside the application.
- **Diplomatic Registry** holds agreements, terminations, relationship records and the external-actor directory. A signature changes nothing in the world until you do.

After upgrading run `npm run db:migrate` (back up first).

### National War Cabinet (`/delegate/crisis`)

A delegation signs in to the portal and follows the War Cabinet link. There are five tabs. **Home** lists what waits on the delegation, what it can start and the news. **Write** starts and lists documents, one open at a time in three steps. **Diplomacy** holds joint documents and shared intelligence. **Map** and **Nation** hold the released world and the delegation's records. On wide screens the map stays beside the other tabs. Notifications show what is new, and deadlines count down at the top; the server refuses at the deadline whatever a device shows. Drafts not yet saved survive a reload in the same tab. Older devices can set **Drawing quality** to Low under **Layers and view**; records are still readable where the map cannot be drawn.

After upgrading run `npm run db:migrate` (back up first).

### Collation and adjudication (`/crisis/adjudication`)

1. Tick submissions that belong together and open a file. Filter by type, delegation, stage, chair or title.
2. In each submission, record conflicts and dependencies, or ask its author a question. They reply once, in the War Cabinet.
3. Record the outcome and, separately, how far the action got. Open conflicts, unmet dependencies and unanswered questions must be acknowledged first. A newer version must be read and marked read.
4. Start a change set, add consequences, check **Show the world as**, then publish. Until then nothing changes.
5. To tell the authors and joint signatories what was decided, use **Release the outcome**. They get the outcome, progress and your message, never the account or notes. It cannot be taken back.

Both chairs may work at once. The page shows who else is in a file; a change saved over the other's newer one is refused. AI buttons appear only for features switched on in **Settings → Local AI**. Everything works with Ollama stopped.

After upgrading run `npm run db:migrate` (back up first).

### Publishing and scheduling (`/crisis/publications`, `/crisis/events`)

Start a package, compose articles or developments, and take in any open drafts (map, registry, adjudication consequences). **Preview** shows what each delegation or the public would newly receive. **Publish package** releases everything at once or nothing.

To time a package, schedule it on the Event Scheduler. It publishes by itself only if a chair presses **Approve automatic publication** and nothing in it changes afterwards; otherwise it waits under **Awaiting review**. The server must be running for events to fire. After upgrading run `npm run db:migrate` (back up first).

## The Situation Room

`/display/situation` on a paired screen, driven from **Broadcast Control** (`/crisis/broadcast`).

- Change the **preview**, then **Take live**. Only published matter can be chosen; words you type there are public once taken.
- **Freeze** holds the picture while you publish. **Blank** clears both walls at once.
- Drag the preview map to frame a shot and save it as a camera position.
- The **Presidential Speakers List** acts at once; take the speakers scene to show it.
- To rotate scenes, set up each in preview, add it as a step, then start the sequence. Nothing rotates unless started. **Take live** stops it.
- A weak projector computer can use `/display/situation?quality=low`.

## Commands

| Command | Does |
| --- | --- |
| `npm run dev` | Development server with reload. Use the private port; the public listener does not allow the reload socket, so the portal there is only fully interactive in a production build. |
| `npm run check` | Type check, lint, unit and integration tests |
| `npm run test:e2e` | Builds, seeds a throwaway database and runs Playwright (first time: `npx playwright install chromium`) |
| `npm run db:generate` | New migration after editing `src/server/db/schema.ts` |
| `npm run ai:benchmark` | Time and check the real model. See [docs/AI.md](docs/AI.md) |
| `npm run db:migrate` | Apply migrations (the server also does this at start). Back up the database first |

## Ubuntu

Step-by-step test and real setups for Ubuntu and Windows are in [docs/DEPLOY.md](docs/DEPLOY.md).

A sample systemd unit is in [deploy/secretariat.service](deploy/secretariat.service). It has not yet been tried on an Ubuntu host. Point Cloudflare Tunnel at the public port **only**.

See also [architecture](docs/ARCHITECTURE.md), [crisis architecture](docs/CRISIS-ARCHITECTURE.md), [design system](docs/DESIGN-SYSTEM.md) and [changelog](CHANGELOG.md).
