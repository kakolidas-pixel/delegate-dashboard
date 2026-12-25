# The Secretariat

The Secretariat runs one committee: DISEC at CISMUN XIII. Its interface is set like a **printed gazette**: paper grey, black ink, heavy rules, and one red for what is live. It is not a dashboard, so there are no metric tiles, rounded cards, charts or sidebars.

The style was redrawn in 0.22.0 at the project owner's request, taking an external website as the visual reference. Only the manner is borrowed (palette, type pairing, rules); no name, logo, text or image was copied.

## Five rules that make it look like itself

1. **Posture is status.** A placard is dashed when a delegation is absent, ruled when present, carries a bar when present and voting, and is red when it holds the floor. Status is read from line and shape, with the word spoken to screen readers.
2. **A paper's edge is document state.** A plain sheet is the original PDF; a blue, yellow or pink stripe marks verified text, a proposed amendment and the working text. The stock is always named in words too.
3. **One red.** `signal` means live now or needs the Chair now, and nothing else.
4. **White for, black against.** Votes are ballots, for on the right and against on the left. There is no red and green.
5. **The machine writes in pencil, the Board writes in ink.** AI suggestions are dashed. Rulings are printed.

## Content fundamentals

- Say what the Chair would say. "Recognize Japan", "Open the vote", "Rule substantive". Not "Submit", "Process" or "Execute".
- Sentence case everywhere. Only placards are in capitals, because real placards are.
- Give numbers with their meaning: "One short. 13 are needed."
- Errors state what happened, what it blocks and what to do: "Quorum lost. 21 delegations are present and 22 are needed. Voting is blocked."
- An action keeps its verb from start to finish: "Publish result", "Press again to publish", "Result published".
- No exclamation marks, no emoji, no apologies, no slogans.

## Visual foundations

**Color.** Two themes. **Paper** (`data-theme="paper"`) is the console and the delegate pages: grey `table`, white `table-high`, near-black ink. **Wall** (`data-theme="wall"`, also set by the wall scenes themselves) is the public screen and its console previews: black with white type.

- `signal` is a fill with `on-signal` text. For red words on the ground use `signal-text`. One signal area per screen.
- `lit` is time and nothing else.
- Paper colors are never decoration.

**Type.**

- **Archivo Black** (`--font-placard`) for headings, delegation names and the clock. The wall keeps **Anybody**, whose width axis lets long names fit the scene.
- **Source Serif 4** (`--font-ui`) for reading.
- **JetBrains Mono** (`--font-mono`), uppercase and tracked, for labels, navigation and buttons.
- **STIX Two Text** (`--font-text`) for clauses only.

All are SIL OFL and bundled in `fonts/`. Nothing loads from the internet.

**Shape.** Square corners everywhere. The circle (`radius-ballot`) is reserved for votes.

**Rules and depth.** A 6px rule (`stroke-rule`) opens a page, 2px to 3px black borders frame what can be acted on. No blur, gradients or textures. A solid offset shadow is allowed on one thing only: the card being acted on.

**Buttons.** Flat, square, 2px ink border, mono capitals. `btn live` is filled and there is at most one per screen. `btn quiet` has no border. `disabled` is dashed.

**Layout.** One frame for the chair: header with the sections and the Committee or Crisis switch, then a black status strip that never scrolls, then the page. One frame for delegates: their name, the same strip, and tabs along the bottom edge.

**Focus.** A solid 3px ring with a 3px gap.

**Motion.** Five movements: raise, lay, knock, drain, turn. Nothing moves on load for effect.

## Iconography

Fifteen marks drawn from the table's own objects, in the Glyphs component. Each sits beside a word. There is no gavel, globe, dove, laurel or flag.

## Logo

There is no logo. The name is set in Archivo Black. No CISMUN emblem has been invented; if the conference supplies one, place it on white paper and do not recolor it.

## Accessibility

- Every text pair named in the token notes measures at least 4.5:1 in both themes (not re-measured since 0.22.0), and every control border at least 3:1.
- No meaning depends on hue. Postures and ballots differ by shape or by black and white, and each paper is also named in words.
- Everything in the console works from the keyboard.
- With reduced motion on, all changes are immediate. The clock still updates, because it is information.

## Screens

### Every scene on the wall

Seven compositions are drawn in the ChamberDisplay component. The remaining scenes in the specification build on them.

| Scene | Composition | What changes |
| --- | --- | --- |
| Committee opening | Roll call | All cards flat, committee and agenda title large |
| Roll call | Roll call | Cards stand one by one as each is called |
| Opening speeches | Opening speech | One card, the clock, the next three |
| Motion consideration | Voting | Motion text in the center, simple majority, no abstentions |
| Moderated consultation | Opening speech | Topic replaces "Next to speak" until the last speaker |
| Unmoderated consultation | Lobbying | No sheets along the bottom |
| Round robin | Roll call | Cards lie down again after each has spoken |
| Lobbying | Lobbying | A sheet rises for each draft received |
| Resolution introduction | Resolution | Title and submitter first, page second |
| Original resolution presentation | Resolution | The page fills the wall; clock strip optional |
| Main submitter speech | Opening speech | Title on white paper under the card |
| Co-submitter speeches | Opening speech | Co-submitters as the waiting cards |
| Speeches for and against | Voting | Speaker's card on the right for "for", on the left for "against" |
| Questions and answers | Opening speech | Two cards facing, asker smaller |
| Amendment submission window | Lobbying | Yellow slips instead of white sheets |
| Amendment consideration | Amendment | No clock strip |
| Amendment justification and contention | Amendment | Clock strip along the bottom |
| Voting | Voting | Ballots received, never direction |
| Voting results | Result | Black and white in proportion, threshold line |
| Resolution scrapped | Resolution | The page turns face down: blank white paper, reason beneath |
| Announcements | One sheet of white paper | One sentence, 64px or larger |
| Intermission | Lobbying | Time of return, no countdown pressure in the last fifteen seconds |
| Adjournment | Roll call | All cards lie down in order |
| Emergency blank | None | `table-low`, nothing else, no transition |

### The Situation Room

The crisis wall is black with the map as its ground. Sheets laid on it are white, because what they carry is published. `signal` is used once: the breaking banner, or the marker on a chosen event. The speakers' time lights the ground behind the list. Everything is sized in `cqw`, so the console's preview is the wall at a smaller size.

| Scene | Composition |
| --- | --- |
| World map | Map to the edges; up to three sheets down the right |
| Article spotlight | One sheet on the left, the map moved to keep its subject on the right |
| Crisis briefing | Heading, the chair's words, up to three sheets side by side |
| Orbital view | The schematic large, its legend beside it |
| Presidential Speakers List | Name and time large, the list to follow at the right |
| Submission countdown | Each open channel with its time |
| Intermission | Heading and time of return |

Scenes change by a single fade. The map stays in place beneath them.

### The console by section

| Section | Main surface | Built from |
| --- | --- | --- |
| The Chamber | The floor and its clock | TimeField, Placard, Queue, Paper |
| Delegation Register | The front bench at full size | Placard, Field |
| Document Registry | White, blue and pink versions side by side | Paper, Pencil |
| Amendment Ledger | Pink text on the left, tied yellow slips on the right | Amendment, Pencil, Gavel |
| Correspondence | Slips in order of arrival | Notice, Field |
| Record of Proceedings | One long sheet of white paper | Paper |
| Production | The wall now, the scene next | ChamberDisplay, Gavel |

### Open questions

- **Amendment reversal.** The specification leaves the effect of reversing an adopted amendment undecided. No screen shows a reversed clause until the Board sets the policy.
- **Projector color.** Check pink against yellow on the actual committee room projector before the first session. Both are also named in words.
- **Official country names.** Sample names here are short forms. Use the conference's own list.

## Components

`index.html`, `previews/` and `secretariat.js` show the earlier green style and are kept only as a record of each component's behavior. `tokens.css` and `components.css` are current.

### ChamberDisplay

The wall: seven of the public scenes at 1280 by 720, each with its own composition. Press a name under the display to turn to it.

- **One idea per scene.** Roll call is a field of cards standing up. A speech is one card and the clock. Lobbying is time alone, with received drafts rising at the bottom edge. A resolution is the page itself. An amendment is two papers tied by a cord. Voting is two empty sides. A result is those sides filled in proportion.
- **For is always on the right, against always on the left**, as in a parliamentary division.
- **Smallest text is 28px at 1280 wide** (roll call cards and the abstain label are the exceptions, and both are backed by a large count). Scale everything with the viewport, never reflow it.
- The Voting scene shows only how many ballots are in. It never hints at a direction.
- Scenes change with `turn()`. Changes inside a scene (next speaker, new ballot) never turn the whole wall.
- The other scenes in the spec take the nearest composition; the mapping is in the Screens section.

Every name, clause and count here is sample content.

### Console

The Executive Board's working screen, built round what the Chair is doing now rather than round a dashboard.

- **The floor** (left) is the clock and the speaker. It is the largest thing because it is the thing most often acted on.
- **The front bench** (bottom) shows all 42 delegations at once, in roll call order. Posture tells you who is absent, present, present and voting, or speaking, without a legend. Each card is a button.
- **On the wall** (right) is always visible, so the Chair never has to turn round to check what the room sees.
- **The Chamber** is laid out as cards, one job to a card, with a tab for each kind of business. The Board asked for this in place of the earlier three-column layout, because the console read as crowded.
- Elsewhere on the Board, regions meet at seams.
- Try Space to pause, N for the next speaker, and Ctrl or Cmd K for the command line.

Sample delegations and counts.

### DelegatePortal

What a delegate sees on a phone, with Home, Draft, Amend and Read as tabs along the bottom.

- **One tab, one task.** Home asks what the delegate wants to do. Draft sends a whole resolution. Amend changes one clause. Read is only for reading.
- **A task is numbered steps, top to bottom,** ending in one button, with what is still missing said beside it.
- **Say what happens next.** After sending, the page confirms it and shows where the thing has got to.
- **The War Cabinet works the same way.** It lands on Home, which lists what waits on the delegation before anything else. Lists give way to the one document being worked on.

- The delegation's own placard is at the top of every page, so nobody submits for the wrong country.
- **Paper color carries the meaning over from the console.** The delegate reads blue and writes on yellow. The Board later sees that same yellow slip.
- **The ballot is the whole width of the screen.** Against is black and left, for is white and right, as on the wall.
- A choice that the rules forbid is explained in a sentence, not shown grayed out.
- Casting a ballot takes two knocks, because it cannot be withdrawn.

Sample content.

### Placard

A delegation, as a folded card on the table. Its posture is its status, so the register reads at a glance and needs no color key.

- **Five postures:** `absent`, `present`, `voting` (present and voting), `raised`, `floor`. Press a card in the preview to step through them.
- **One state, one placard.** Every card is the same size. The name stretches or condenses along the typeface's width axis until it fills the card, so Chad and the Democratic Republic of the Congo take up equal room. Call `fit()` after rendering or resizing.
- Width is `--w`. Below about 110px use three-letter codes, as the console's front bench does.
- Give the full official name in `full`; it becomes the accessible label with the posture spoken after it.
- Only one card at a time may be `floor`, because only one delegation can have it.
- Never use a flag in place of a name.

### Button

Flat and square. See Buttons under Visual foundations.

- Labels are what the Chair would say: "Open the vote", never "Submit".
- Say nearby why a disabled button is unavailable.
- Put the shortcut in a `kbd` for anything used while someone is speaking.
- For an action that enters the record, use Gavel instead.

### Gavel

Two knocks for anything the record cannot take back: publishing a result, adopting an amendment, scrapping a resolution, adjourning, casting a ballot.

- The first press fills the left half and says what the second will do. The second acts.
- It disarms after four seconds or when focus leaves.
- It replaces the "Are you sure?" dialog. It keeps the Chair's eyes in one place and works the same by mouse, touch and keyboard.
- Set `data-again` and `data-done` with the same verb as the label: publish, publish, published.
- The second press is a convenience against slips, not a security control. The server still checks permission and state.

### TimeField

The ground is the clock. The lit part of the surface is the time left, and it drains from the right.

- At fifteen seconds the whole field turns to `signal`, refills, and drains once more. A speaker sees that from the lectern without reading digits.
- Over time, the field is solid signal and the digits count up with a plus sign.
- Paused, the light goes out but the level stays where it was.
- Put it behind whatever the time governs: a wall scene, the console's floor, a strip under an amendment. Never draw a separate progress bar or a ring.
- `paintTime(el, left, total, paused)` draws one state. The server owns the time; `runTime` is for previews only.

### Ballot

A white ball for, a black ball against. This is where the word "ballot" comes from, and it needs no red or green.

- Works for every kind of color vision, and in print.
- Five marks, five meanings: for, against, abstained, not cast, invalid. The rules treat these differently, so the marks never merge.
- **The division** puts against on the left and for on the right, in proportion. The `signal` line is the threshold, measured from the right edge: `right: needed / eligible`.
- Show the division only after the Board publishes the result.
- `radius-ballot` is used for nothing else. If something is round, it is a vote.

Sample figures.

### Paper

Paper color says which version of a document you are reading, everywhere in the product.

| Stock | Token | What it is | Can it change? |
| --- | --- | --- | --- |
| White | `paper-white` | The original PDF | Never |
| Blue | `paper-blue` | The verified structured text | Only by a new verified version |
| Yellow | `paper-yellow` | An amendment not yet decided | Until submissions close |
| Pink | `paper-pink` | The working text as amended | Each time an amendment is adopted |

- The practice is borrowed from legislatures and script departments, which print each revision on a new color.
- Always name the stock in words in the `stock` header. Color confirms it.
- `data-versions="2"` or `"3"` shows earlier versions as edges behind the sheet. Three edges means three or more.
- Clause text is always STIX Two Text. Nothing else in the product uses it, so a serif means "this is the instrument".
- Added words are underlined on white, removed words are struck through. Both survive a black and white print.

Sample clauses.

### Amendment

A yellow slip tied to the exact clause it would change. The cord is a treasury tag, the green string used to hold parliamentary papers together.

- A cord always runs from a slip to one clause. It is a relationship, not decoration.
- **If the working text has moved on, the cord is cut:** leave out the line, keep both metal ends, and write "Based on version 2. The text is now version 3." The slip is never re-tied automatically.
- Two slips on the same words both run to the same point on the clause.
- Show the original wording and the proposal together, always.

Sample content.

### Pencil

A model writes in pencil. The Executive Board writes in ink.

- Anything suggested by local AI is dashed, italic and muted, and states its basis in one sentence.
- A ruling is a separate act by a person. Once made it is printed in ink, with who ruled and when, and the pencil note goes to the record.
- Pencil never appears on the Chamber Display or in the delegate portal.
- With the AI laptop offline, pencil notes are simply absent. Nothing else on the screen moves.
- Never add sparkles, a robot, or a separate color for AI.

### Field

On the table a field is a well cut into the cloth. On paper it is a ruled line to write on.

- Labels sit above and stay visible. Placeholders are examples, never labels.
- Errors say what is wrong and what would fix it, with the number: "One short. 13 are needed."
- Use `choice` for two to four options. The chosen one becomes a white card.
- Minimum height is 48px.

### OrderBar

The sections, in the header. The current one carries a 3px red underline.

- An unread count is a plain number after the name.
- When space runs out the bar wraps; it does not collapse into a menu during a session.
- Not used on the wall or in the delegate portal.

### CommandLine

A command palette that finishes the Chair's sentence. It opens with "The Chair", and you type the verb.

- Verbs match what is said aloud: recognizes, extends, opens, closes, rules, suspends, puts to the vote.
- Three letters of a country are enough. The time defaults to the current stage's setting.
- An action not allowed now is still listed, with the reason or the moment it will be.
- Commands that enter the record hand over to a Gavel. Enter alone never publishes.

### Queue

A speakers list as a line of cards waiting on the table.

- Order is top to bottom. The first is always labeled "Next".
- Someone who has gone absent stays in place, lying flat, until the Board removes or restores them. Late arrivals stand up where they are.
- Each stage has its own queue. Switching stage never clears one.

### Notice

A slip passed to the Chair. It says what happened, what it means, and offers one thing to do.

- `notice live` only when proceedings cannot continue. Everything else is plain.
- Notices stack above the command line. They never cover the clock or the front bench.
- They stay until dealt with. Nothing important disappears on a timer.
- Never shown on the wall, which has its own announcement scene.

### Glyphs

Fifteen marks, all drawn from objects on the table: cards, papers, slips, cords.

- 24px grid, 2px stroke, square ends, one color (`currentColor`).
- Always beside a word, except in the front bench and the transport controls, where the label is spoken to screen readers.
- No gavels as decoration, scales of justice, globes, laurels, doves or flags. No emblem has been drawn for CISMUN; use the conference's own if it supplies one.

### Motion

Five movements, each one something card or cloth would do. Press a name to play it.

| Movement | When | Token |
| --- | --- | --- |
| Raise | A delegation arrives, speaks, or a control is pointed at | `dur-raise`, `ease-card` |
| Lay | A delegation leaves, or a control is pressed | `dur-raise`, `ease-lay` |
| Knock | Something has entered the record | `dur-knock` |
| Drain | Time passing. Nothing else drains | linear |
| Turn | The wall changes scene | `dur-turn` |

- Nothing fades in, slides up or pulses on load. If it moved, something happened.
- The wall itself is still for now: the Board asked for its movement to be removed and will return to it. Nothing there animates, the Turn included.
- Only `transform` is animated, so the wall stays smooth over AirPlay.
- With reduced motion on, every change is immediate and every resting state is the same.
