# Design system in the application

The system and its rationale are in [design-system/DESIGN.md](../design-system/DESIGN.md) (printed gazette). This page records how the application uses it.

## Source of truth

`src/app/globals.css` imports `design-system/tokens.css` and `components.css` directly; nothing is copied. Tailwind utilities sit in a later layer and read the same CSS variables. Fonts (Archivo Black, Source Serif 4, JetBrains Mono, STIX Two Text, and Anybody on the wall; SIL OFL) are bundled by the build from `design-system/fonts/`.

The Phase 01 brief named Source Serif 4, Inter and IBM Plex Mono. The project owner chose the design system's faces instead. 0.22.0 replaced them: see DESIGN.md.

## Components

| Need | Component | Note |
| --- | --- | --- |
| Masthead | `board/Masthead` | Identity, agenda, session, status, member |
| Horizontal navigation | `board/OrderBar` | Wraps when narrow; holds the Committee or Crisis switch |
| Contextual side panel | `board/Monitor` | What the wall is showing |
| Chamber cards and tabs | `.card`, `.tabs` in `globals.css` | One job to a card |
| Editorial headings | `ui/Heading` | |
| Procedural register | `ui/ProceduralRegister` | |
| Data table | `ui/DataTable` | |
| Timer typography | `TimeField`, `TimerDigits` | Draws a given state; keeps no time |
| Buttons, fields | `ui/Button`, `ui/Field` | |
| Dialog | `Dialog` | Native `<dialog>` |
| Two-press control | `Gavel` | A double-click or held key counts once |
| Front bench, roll call, queue | `proceedings/RollCall`, `proceedings/Queue` | |
| Command palette | `CommandPalette` | "The Chair ...", Ctrl or Cmd K |
| Status | `ConnectionStatus`, `ui/Notice`, `Placard` | Shape and words, never a coloured dot |
| Empty and unbuilt | `ui/EmptyState`, `ui/Placeholder` | Dashed edge means not built |
| Public display frame | `DisplayFrame`, `display/SceneView`, `HoldingScene` | 16:9, sized in `cqw` |
| Wall compositions | `display/scenes`, `app/wall.css` | One per scene |
| Production | `production/Production`, `production/Monitor` | Preview, programme, library |
| Delegation | `Placard` | Posture is status; name fitted by width axis |
| Document | `ui/Paper` | Stock colour states the version |

## Decisions

- **Cards follow attendance.** Pending and absent both lie flat and are told apart in words.
- **Unavailable actions stay visible** with the reason, as the command line rules require.
- **Dialogs are not confirmations.** Consequential actions use the two-knock Gavel.
- **The holding scene** follows "Committee opening": large committee title, both agendas, flat cards. The fourteen cards are ornament, not a count. On 4:3 and portrait screens it letterboxes rather than reflowing.
- **Tablet:** below 1200px the wall preview moves under the order paper.

## The wall (Phase 03)

- **Grounds.** Black (with the draining time field) for recognition, timed business and major transitions. Parchment for dense procedural information: motion, voting, result, resolution, amendment, announcement. The brief asked for parchment and brass, which the treaty table did not have; they are new tokens used on the wall only.
- **Parchment is not a document state.** White, blue, yellow and pink keep their meanings; the amendment scenes put pink and yellow paper on parchment.
- **Brass** appears once a scene, as a short rule, and as the strip that marks sample content.
- **Large hero cards stay on their foot** when they have the floor; signal fill marks them. Small cards lift a little.
- **Safe margins** are 56px and 48px at 1280 wide. Long wording is fitted to its box, never below 28px; long names condense along the width axis. Very large rosters fall back to three-letter codes. The roll call is the one place cards go below 28px, as the design system allows, with a large count beside them.
- **Motion:** the wall turns when the scene changes. Nothing else animates, and blanking is immediate.

## Delegate portal (Phase 05)

Paper theme, one column, the delegation's placard at the top and Now, Write and Library tabs at the bottom. Blue is read, yellow is written, pink is the working text. Word ranges are chosen by touching the first and last word, which works by touch and keyboard where phone text selection is awkward. Sending takes two presses. Controls are at least 40px tall and are tested at 360px wide.

## Not yet built

Ballot marks on the voting scene and the amendment cord come with the voting and amendment engines.
