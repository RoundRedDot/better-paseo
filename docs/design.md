# Design notes

The design rules for everything the plugin draws: the chat timeline, block details, the Tasks board and the settings page. Numbers are points at the default text size and come from the code they name; when one changes, change it here in the same commit. What the board does and why lives in [tasks-board.md](tasks-board.md).

UI and interaction rules last reconciled with the code on 2026-10-26, through `589ead2b`.

## Foundations

The plugin draws two families of surface: the chat timeline with its block details and settings
(`client/components`, `client/ui`, `client/details`) and the Tasks board (`client/tasks`). They
share the host theme, the motion tokens and the input model; each keeps its own type ramp and size
constants. Moving a constant from one family to the other is a design change, not a cleanup.

### Type

| Family | Source | Steps (size/line) | Scaling |
| --- | --- | --- | --- |
| Chat chrome | `TYPE`, `UI_SCALE` (`client/ui/tokens/typography.ts`) | label 13/18; target 12/18 mono; meta 12/16 mono, tabular; caption 12/16; button 13/18; setting 15/22 touch, 14/20 desktop; settingNote 13/18; title 16/22 | fixed |
| Chat prose | `proseScale(b)` | body b / even(1.5b); h1 ⌊1.5b⌋ and h2 ⌊1.25b⌋ (line +6); h3 b+1; secondary b−1; small and code b−2 | b is the host content size, else 15 web, 16 native |
| Block rows | `blockMetrics` (`shared/preferences-settings.ts`) | the reader's block text size, 9–20, default 13 | row = label line +8 desktop, +10 touch (26/28 at 13) |
| Tasks | `HOST_FONT`, `HOST_LINE` (`client/tasks/type-ramp.ts`), `TaskText` (`client/tasks/typography.tsx`) | sm 12/16 (`smRead` 12/18 for wrapping text), base 14/20, lg 16/22, xl 18/26, 2xl 20/28, 3xl 22/30 | × host UI size / 14 (default 14 web, 15 native), rounded, no clamp |

- Draw board text through `TaskText` so it follows the host interface size. Grow a board control
  with `taskControlHeight(h, scale)`, `round(h × max(1, scale))`: controls grow with large text and
  never shrink below their authored size.
- Chat chrome is never drawn below 12. Only block text that the reader sets below 12 goes lower.
  The board's small count badges are a separate exception: see [Toolbars](#toolbars).
- The iPad floating sidebar is the one place the board scales type down (×0.9 through
  `TasksTypographyScale`); its targets still use `max(1, scale)`.
- Lane titles are base 14/20 on the web and sm 12/18 on native (`laneTitle`). Board monospace is
  `TASK_MONO`: Menlo on iOS, `monospace` on Android, a `ui-monospace` stack on the web.

### Short action tooltips

Simple hover labels use the command-copy hint as their visual reference
(`client/ui/toolbar-button.tsx`, `tooltipLook`): an opaque `surface0` background,
`foreground` UI text, the theme's `v2.border` hairline (1px on web), 4pt corners,
6pt horizontal and 4pt vertical padding, and fixed 12/18 type (`UI_SCALE.base`).
The shadow is black at `0 2 8`, with 12% opacity in light themes and 36% in dark
themes. The label is unselectable; it has no arrow or pill shape.

This is the design constraint for short action labels, including host-rendered
diagram and source toolbar hints. New simple hints reuse this look rather than
introducing another bubble style. Rich hover panels keep their own content layout.
Hover and keyboard focus retain the localized action label, disabled-state semantics,
and existing button visibility. Placement must keep the hint readable above code,
outside scrolling clips and within the viewport.

### Space, radius and lines

- Chat, details and settings space on `space` (4, 8, 12, 16; 24 only between settings sections)
  and round on `radiusV2`: chip 4, block 6, card 8, overlay 12, bubble 16 with a 2 tail, pill full
  (`client/components/theme-tokens.ts`).
- The board uses its own card and lane geometry: card 8
  (`CARD_RADIUS`), lane panel 5 (`PANEL_RADIUS`), detail card 12 (`DETAIL_CARD`), menu 12
  (`MENU.radius`), control rows 6, and circular icon-only toolbar buttons.
- Lines: borders, dividers and pills are a hairline (`HAIRLINE`); action buttons and a card's inner
  block dividers are 0.5 (`BUTTON_LINE`, see [Buttons](#look)); a dashed subagent card is 1.
  `devicePixel()` gives one device pixel on the web.

### Mobile bottom sheets

Every bottom sheet on a phone uses one geometry from `client/ui/tokens/sheet.ts`: the plugin's
own drawers (block details, the board sheet) and the bodies it puts in the host `Modal`. Measure
from the sheet's sides after safe area handling, to what the eye reads as the edge: the first
character of text or the stroke of an icon, not a button's box.

| What | Where it starts | Token |
| --- | --- | --- |
| Text, icons, chips, switches, footer buttons | 16 pt in from each side (the content line) | `SHEET_EDGE` |
| A row of icon buttons | the content line less the room a button leaves around its icon (36 / 18: 7 pt) | `sheetIconRowInset` |
| A surface that holds text: a card, a field, a menu row, a pressed highlight | its edge 8 pt in, its text padded back onto the line | `SHEET_SURFACE_INSET`, `SHEET_SURFACE_PADDING`, `SHEET_SURFACE_BLEED` |
| Dividers, row stripes, the pinned step background | side to side | |

- The host draws its `Modal` header (title at 24, × at 32); the plugin cannot move it, so only
  what lies under the header follows the content line.
- The plugin's own drawers take the host sheet's look: top corners 16 (`SHEET_CORNER`), no
  border, a 30 × 4 `zinc600` handle in a 16 strip (`SHEET_HANDLE`) and a 45% black scrim
  (`SHEET_SCRIM`). The board sheet keeps no scrim so the lanes above stay live.
- The block details drawer's header is 48 tall when stacked across two lines (38 when it carries
  only one line): the title at 14 / 500 over the status and place. Its icon and ‹ › × sit on the
  content line, as do the toolbar's first and last icons. Use the toolbar's real insets when
  calculating how many copy actions fit or when folding the size controls.
- In Work details, the filters, intent and step rows start on the content line.
- A footer (`sheetFooterStyle`) has 12 above its buttons, the content line at its sides and a
  1 pt `surface2` rule on top. Its buttons (`sheetButtonStyle`) are borderless 44 pills: the
  primary one filled with the accent, the others with `surface2`.
- Task detail cards are surfaces at 8 pt padded 8 on a phone sheet (`sheetEdge`), so their
  header, section rows and tabs start on the content line; the tablet sidebar and desktop keep
  12. Hidden task cards keep the board card's own padding. The native task scrollbar borrows the surface inset and restores it as
  content padding so cards keep symmetric margins. The phone sheet's action bar keeps the task
  action buttons (see [Buttons](#look)) and starts them on the content line.
- Anchored menus and desktop panels keep their own geometry.

### Surfaces and states

A Tasks resting, hover or selection state is a mix into the surface under it (`mix(from, to, t)`),
so it reads the same on any card. The transient lane/reply flash uses an animated accent overlay
(`useFlash`), and text-edge fades use bands of the underlying fill. The board's card surface is `surface0` on a light theme and
`surface2` on a dark one (`cardTokens`, `client/tasks/cards/tokens.ts`).

| Token | Mix | Light / dark | Used for |
| --- | --- | --- | --- |
| `hoverBackground` | card → foreground | 4% | kept; a card does not paint it on hover or with its menu open |
| `controlHover` | card → foreground | 7% / 10% | kept for card action contrast; subtask rows use the shared 5% / 8% fill |
| `current`, `currentBorder` | card → accent; border → accent | 7% / 10%; 45% | the card shown in the details |
| `highlight` | card → accent | 8% / 12% | a card the board just pointed at, for 1 s, with an accent border |
| `failed`, `failedHover`, `failedBorder` | card → danger; border → danger | 5% / 8%; 8% / 12%; 35% / 40% | a failed card stays `failed`; `failedHover` is kept |
| `pillFill`, `pillBorder`, `buttonBorder` | card → foreground; border → foreground | 3.5% / 6%; 5% / 8%; 5% / 20% | neutral pills, outlines |
| `rowHover`, `rowPress`, `sunk`, `track` (`detailColors`) | card → foreground | 5%, 8%, 2.5%, 9% | detail rows, hero blocks, bars; the detail back row shares `rowHover` |
| Lane panel (`boardPalette`) | `surface1` dark; halfway `surface1` → `surface2` light | `panelHover` is `surface2`, unused as a fill | lanes |

- When states stack on a card, the first applies: highlighted, current, failed, rest. Hover and an open menu do not change the fill.
- Card shadow: `0 1 2` at 6% (18% dark) at rest, `0 2 6` at 14% (38% dark) while a desktop card is hovered or its menu is open, and while a phone or iPad card is pressed. Buttons inside lane cards use that same deeper shadow (`buttonShadowHover`).

### Lift

Tasks has two hover treatments:

- Lane cards and their action buttons keep `surfaceLift` in `client/tasks/cards/surface-lift.ts`: a fine pointer deepens the shadow, and a phone or iPad press deepens the shadow and scales to 1.03. Reduced motion omits the scale. The subtask cell and error-dismiss button are exceptions and use the shared fill below.
- Other interactive Tasks controls, including toolbar controls on desktop, phone and iPad, details, filters, menus and subtask cells, mix their actual underlying or selected surface toward the theme foreground by 5% on hover and 8% on press (`hoverFill` in `client/tasks/hover-fill.ts`). They do not add a hover shadow or scale. Selection, semantic colours and disabled state remain visible; disabled controls do not receive the fill. Badge rings and slash cutouts follow the resulting background.
- A pointer on an iPad can show hover; touch shows the press state. The colour mix follows the active theme, including dark themes.
- Menu chrome (`menuChrome`): `surface0`, hairline border, hover foreground 5%,
  shadow `0 4 24` and `0 1 3` at 8% and 4% (45% and 30% dark). `panelChrome` reuses it.
- Chat disclosure rows have no fill of their own at rest. Hover, press, held long-press and an
  open row menu use `row.hover`: the theme foreground at 6% opacity in light themes and 8% in
  dark themes (`client/components/theme-tokens.ts`). This translucent overlay preserves the
  actual surface beneath it, including the alternating backgrounds in the work-details sidebar.
  The work file rows use the same highlight. The chat's separate `surface1` and `surface2` tokens
  remain foreground at 2.5% and 4.5% opacity (3% and 6% dark).

### Motion

Motion is short and decelerating; nothing bounces or overshoots. `motionDuration(ms, reduced)`
returns 0 when the system asks for reduced motion (`useReducedMotion`, which follows
`prefers-reduced-motion` on the web). Reduced motion removes movement, not change: nothing
slides, flies, drifts, scales or rolls, but a colour, shadow or opacity transition of 160 ms or less may
stay, as block details already trade their slide for a 120 ms fade. Under reduced motion each
animation snaps, holds still or keeps a short fade, as listed. A new animation follows the same
rule: put its movement behind `motionDuration` and keep at most a short fade.

| Motion | Duration (ms) | Easing | Reduced motion |
| --- | --- | --- | --- |
| Chat expand (`FadeIn`) | 120 fade; height never animates, collapse unmounts | out cubic | none |
| Preview entrance: hover previews, tips, a card's hover buttons (`PREVIEW_REVEAL`) | 140, 4 pt drift | `cubic-bezier(.33,1,.68,1)` | shown at once |
| Board lane motion (`MOTION`, `lane-motion.tsx`) | slide 240, fly 300, leave 160; a new card fades in 120 after 120 | `cubic-bezier(.2,0,0,1)` | settles in place |
| Count roll (`RollingCount`) | 300, 6 pt | | new value at once |
| Lane resize, strip swap | 220, 160 | | resize snaps; the swap's opacity fade stays |
| Lane flash | two pulses, 600 in and 800 out, accent 7% at peak | cosine | one still beat of 1 s |
| Latest reply changed (`useFlash`) | one pulse, 600 in and 800 out, accent 7% at peak | cosine | one still beat of 1 s |
| Inline Tasks sidebar | open 240, close 180; slot width, opacity and 8 pt slide together | `MOTION.ease` | snaps |
| Phone lane switch | in 200, out 120, 24 pt | | none |
| Phone search; card subtask panel | 180; open 180, close 140 | `MOTION.ease`; out cubic | snaps |
| Board sheet | open 280, detent 240, settle and close 200 | | 0 |
| Block details (`DETAILS_MOTION`) | open 280, scrim 200, detent 240, close 200; side 240 in, 160 out, 24 pt; swipe 220 | `cubic-bezier(.2,0,0,1)` | a 120 fade |
| Switch knob | 140 | | snaps |
| Running ring, spinner | 900 per turn on one shared clock (12 steps on native) | linear | still |
| Running dot | 1200 pulse, opacity 1 ↔ 0.3 (4 steps on native) | | |
| Breathing skeleton | 1200, opacity 1 → 0.5 → 1 | | held at 1 |
| Web hover transitions (`webTransition`) | 120 on background, border, shadow, colour, opacity | ease-out | stay: no movement |
| Phone and iPad press (`PRESS_SCALE`) | scale 1.03; action buttons 100 ms, other controls snap | | no scale; the deeper shadow stays |

### Focus, selection and scrollbars

- Keyboard focus is neutral and outside the element. A card draws a 1 px `foregroundMuted`
  outline 2 pt out on the web (a 1 px ring shadow on native), switched without a transition;
  selection keeps the accent fill and border. A search field hides its input's outline and turns
  its own hairline `foregroundMuted` while focused.
- A pointer press never leaves a focus ring: `installPointerFocusRing` hides the outline for focus
  that came from a press inside the plugin's root, keyboard focus keeps it, and text inputs are
  exempt.
- Reading content is selectable (`selectableSurface` overrides the host timeline's
  `user-select: none`); chrome is not: icons, control labels and row verbs use `unselectable`.
  Native has no inheritance, so each text there takes `selectableTextStyle`.
- On the web a lane or details column hides its scrollbar while idle and shows a 6 pt
  thumb (radius 3) while it scrolls and fades it out 800 ms after the last scroll (in 100, out
  400); its gutter stays reserved so nothing shifts. A horizontal track (`h-scroll.tsx`) is 2 pt
  and holds for 1 s. Native draws the platform indicator.

### Input and touch targets

- Hover comes from capability, not screen size: `useInputCapabilities` reports hover from
  `(hover: hover) and (pointer: fine)` on the web and from a real hover on native (an iPad
  pointer); touch is a coarse pointer or no hover. Every hover affordance has a touch equivalent:
  a persistent button, a long press or a tap. The [hover treatment](#lift) follows the pointer capability and the control context.
- The board picks its touch sizes by platform: any native client is touch (`TOUCH`,
  `Platform.OS !== "web"`), so an iPad draws desktop lanes with touch targets. The phone layout
  (`compact`) is a separate switch.
- Targets: chat rows reach 44 through hit slop; desktop board toolbar buttons are 28 on the web
  and 36 on native; tablet toolbar buttons and detail header menu/close buttons are 32 on touch,
  with 28 targets for the detail header on desktop. Detail rows, headings and buttons are 32,
  44 on touch; chips 22, 28;
  sidebar group rows 36, 44; card buttons 26 on desktop web, 28 on native tablets, at least 32 on a phone; copy buttons 24 with a 32
  hit area. A long press is 450 ms on a card and 500 ms on a chat row.

### Update reminder dots

Use one small red dot for an available plugin or agent update across the Tasks board and
settings. The dot is a solid 4 × 4 pt circle (radius 2) in `#da4738`, from
`UPDATE_INDICATOR_COLOR` in `client/ui/update-indicator.ts`. Keep its size and colour the
same on light and dark surfaces; do not substitute a theme's danger colour. This reminder
is distinct from task-status marks, notification counts and other semantic indicators.

- On an icon-only More button, place the dot close to the icon's bottom-right corner, not
  at the edge of its touch target. Keep any filter-count badge visible and separate. The
  phone More button uses `bottom: 10, right: 11` in its 44 pt target; desktop More uses
  `bottom: 2, right: 2` in its toolbar target.
- Beside text, vertically centre the dot against the label's text box, 4 pt after the label;
  only icon-only controls place it at the bottom right. Use `TextUpdateDot` for overlaid text
  reminders so the dot is centred by the label-height container rather than a percentage offset.
  Keep inline reminders centred on their text row. The filter sheet's Settings
  button and the settings Version segment centre the label independently of the dot, keeping
  the control's width and the label's position stable as the reminder appears. Agent-version
  rows and the version check button keep the same 4 pt separation; the desktop More menu places
  its Settings reminder immediately after the label, before the shortcut.
- Keep the dot decorative and non-interactive. The associated control or status must convey
  the available update to assistive technology; the dot must not intercept presses or obscure
  text, icons, counts or neighbouring controls.
- Check the shown and hidden states on desktop and phone, in English and Chinese, with larger
  interface text and narrow widths. Cover the phone More/filter-count combination and the
  filter sheet's Settings label spacing with `test/unit/tasks-board-render.test.ts`; verify
  the settings indicators in `test/unit/tasks-settings-page.test.ts`. Native visual acceptance
  remains separate from simulated layout tests.

## Icons

### Website favicons

Clip every website favicon to a circle in both themes. Use half the rendered diameter
as the radius (50% in CSS). Keep the icon box, text gap and hit area unchanged.

- Inline links, including table cells, use `linkFaviconSize` (87.5% of body text size,
  rounded to the nearest point, minimum 12 pt). In iOS native prose, set the diameter
  with `inlineImage.size` and the radius with `image.borderRadius`.
- Link preview headers and individual search results use 16 pt icons. Web tool
  headers and search source stacks use 14 pt icons.
- Show up to three distinct search sources in result order. Each successive
  icon sits on top of the previous one with 5 pt of overlap and a 1 pt
  surface-coloured separator. One, two and three sources occupy 14, 23 and
  32 pt respectively, followed by the same 6 pt gap to the label.
- Where a dark-theme backing is present, keep it circular and extend it 1 pt
  beyond the icon on every side. Keep the existing link and globe placeholders
  during loading and on failure. Project icons retain their own shape.

### Icon and label consistency

These rules apply to the named controls across desktop, tablet and phone, web and native, in light and dark themes. Other surfaces remain subject to their existing rules until audited. Touch targets and icon sizes may vary by platform. All values are logical points at the default text size; fixed gaps do not scale with larger text.

| Scope | Icon-to-label gap | State |
| --- | --- | --- |
| Three message section headings | 4 pt from the 14 pt `Icon` layout box to the text layout box | No icon backing; all three icons use `foregroundMuted`, including the last reply. The heading stays `foreground`, weight 600; keep the existing icon shapes. |
| Named card and detail action buttons, filter menu buttons, filter chips and the phone sort pill | 4 pt between the leading icon box and label | Keep each action's semantic colours and each chip's existing accent border, fill, text and brand marks. Tail arrows and hints retain their separate layout and require individual review. |
| Named phone card-menu, sort and filter-switch rows | 8 pt between leading icon box and label | Menu leading icons use `foregroundMuted`, danger actions keep danger, checked choices keep the `accent` check. Switch state stays on its track. |
| Named persistent Subtasks and Archived icon-only switches on desktop, tablet and phone, web and native | No label gap | Use `foreground` in both states, with no state-dependent control fill. Distinguish states by the icon shape or archive slash; keep the badge and accessibility semantics. |

A message heading positions the 14 pt icon 5 pt inside its wrapper, with 4 pt from the icon box to the text. Keep its existing left alignment and hit area; do not add a gap outside a centered 24 pt wrapper.

For these icon-only switches, the archive slash and hidden-subtask badge appear when off: match the slash cutout and badge ring to the control's actual background (`surface0` on these toolbars). Keep the shared `CornerBadge` default unchanged; a caller supplies its own ring colour when needed. Search, sidebar, filter/menu expansion, chips, lane-status icons, copy-success feedback, errors, warnings, brand marks and primary actions keep their own semantics and are not covered by this switch state. The message headings are not toggles and never gain a selection background or green reply icon. Distinguish hover, press, focus, selection, expansion and disabled states.

Audit the remaining chat, settings and detail controls separately rather than treating them as automatic changes. Reconcile each implemented control's description here in the same change. Measure the actual icon box and wrappers; update fitting calculations with visual gaps. Check `en` and `zh`, large system text, dark and light themes, and desktop, tablet and phone. Mockups are not native-client verification.

### Timeline icon family

Timeline cards use the code surface and a 6 pt corner radius. The compact header
holds the title, status and icon actions. The body uses the card's width.
Translate appears with the other header actions when translation is enabled and
the card has a translatable body. Icon actions keep their accessible names and
hover tips. Approval, submission and stop actions keep their visible labels.
Codex writing cards keep their framed document layout and use icons for header
actions.

Every icon in the timeline is one line family: the host's Lucide set, drawn at the host's stroke.
A tool row, a preview header, a hub or agent card all draw from it. Where a call belongs to a
service or a program with a mark of its own (Linear, Jenkins, Python, Docker), the row draws that
mark instead, redrawn in the same line style so it sits beside the Lucide icons at the same weight.

### What the host draws

- Paseo wraps the whole app in `<LucideProvider strokeWidth={ICON_STROKE_WIDTH}>`, and
  `ICON_STROKE_WIDTH` is **1.5** (`packages/app/src/app/_layout.tsx`; the same in 0.11.2, 0.12.0
  and main). A Lucide icon a plugin draws through the host `Icon` is therefore 1.5 on the 24-unit
  grid, not Lucide's default 2. Compare every icon against 1.5.
- The host `Icon` takes a Lucide name. An unknown name renders nothing, so use names that exist in
  `lucide-react-native` (the host pins 1.50). Upstream main also accepts `{ svg }` icons tinted
  through `currentColor` (getpaseo/paseo#7368); no release has it yet. Once one does, the marks
  below can move from rasters to host-drawn vectors.
- The offline showcase stands in for the host with `lucide-react` (`.showcase/shims`). The shim
  passes the same 1.5, so screenshots show the weight the user sees. Keep them in step.

### Which icon a row draws

`toolCallIconName` (`client/components/tool-callouts.tsx`) picks, in order:

1. An agent operation's own icon, or a provider mark for a created agent.
2. For an MCP call, the service's icon from `client/tools/mcp-service-icon.ts`.
3. For a shell or bash call, the program's icon from `client/tools/command-icon.ts`.
4. The kind's Lucide icon (`toolIconName`): `Plug` for MCP, `SquareTerminal` for shell, and so on.

MCP servers are matched on the server name with case and separators dropped, because Claude's
connectors prefix and keep the case (`claude_ai_Google_Calendar`) and local servers add their own
words (`linear-server`, `mcp-server-git`). The table is ordered and the first match wins, so put
the narrower pattern first (`github` and `gitlab` before the whole-name `git`, `confluence` before
`atlassian`). A server that carries several services names the service in its tool
(`mcp-atlassian`: `confluence_*` draws Confluence, the rest Jira); list those in `SHARED_SERVERS`.

A shell command's program is the first word of the first command that is not shell setup (`cd`,
`export`, `source`, env assignments, `sudo`, `env`, `time`), without its directory, `.exe`, or a
trailing version (`python3.12` is `python`, `pip3` is `pip`). A runner that fetches another program
(`npx`, `pnpx`, `bunx`, `uvx`, `pipx`) draws that program's icon when it is listed (`npx playwright
test` is Playwright, `npx tsc` is TypeScript) and its own otherwise (`npx some-tool` is npm). A
subcommand that is a different tool draws that tool (`xcrun simctl` is the simulator, other `xcrun`
commands are Apple).

A service or program with no usable line mark draws the Lucide icon for what it is (`FolderOpen`
for the filesystem server, `Coffee` for Java, `ShipWheel` for kubectl and Helm, `Dog` for
Datadog, `Smartphone` for the iOS simulator and device servers, `Atom` for Electron,
`FlaskConical` for Jest and Mocha, `Container` for Podman, `LibraryBig` for Context7). Everyday
utilities are drawn by what they do: `Server` for ssh, scp and rsync, `Archive` for tar and zip,
`Braces` for jq and yq, `FileDiff` for diff, `ExternalLink` for open, `Search` for rg, grep and
search servers. One that is not listed keeps the plug or the terminal: an unknown icon is never
guessed.

Coding agents run from a shell (`claude`, `codex`, `gemini`, `opencode`, `cursor-agent`,
`copilot`, `ollama`) draw the same `provider:*` mark as the agent rows that run them, so one
agent looks the same wherever it appears. Those marks are the vendors' solid silhouettes, the one
place a tool row is not a line icon.

### Mark format

| Property | Value |
| --- | --- |
| Grid | Lucide's 24 units; strokes round-capped and round-joined |
| Weight | 1.5, the host's stroke |
| Live area | Lucide's: a full-bleed vendor glyph is scaled by 22/24 (0.9167) about the centre |
| Colour | white; the row tints it (`tintColor`) with its icon colour, danger when the call failed |
| Raster | 96 x 96 RGBA PNG. React Native's `<Image>` cannot decode SVG and the plugin sandbox has no react-native-svg |
| Id | `brand:<file name>`, listed in `MARK_IDS` and `MONO_MARKS` (`client/components/marks.ts`) |
| Delivery | served by the daemon's `marks.bitmaps` RPC on first use, cached on `globalThis` across reconnects; the client bundle carries only the ids |

A row draws its mark with `BrandMark` directly, not through `Glyph`'s box, so a mark costs one
native view, the same as a Lucide icon.

### Choosing a source

Take the vendor's own shape and only adapt its weight. Do not redraw a logo that has an official
or established line version. In order of preference:

| Source | Treatment | In the source file | Examples |
| --- | --- | --- | --- |
| Tabler brand icon (same grid and style as Lucide) | stroke set to 1.5 | `stroke-width="1.5"` | Jira, Docker, Python, Vite, Next.js |
| Another line icon set, or the vendor's own (TDesign for WeCom, IconPark for Feishu, Lucide Lab, Arcticons, Remix `-line`, Teenyicons `-outline`, Proicons) | stroke rescaled to 1.5 on its own grid (3 on a 48 grid) | the rescaled `stroke-width` | Feishu, Confluence, ESLint, webpack |
| Vendor glyph that is already line-like but drawn as filled outlines | thinned by a quarter unit a side, only if its strokes are heavier than 1.5 | `data-erode="1"` | Sentry, Perplexity, Gitee, WeCom |
| Vendor glyph that is already line-like at 1.5 | used as is | nothing | SonarQube, Kafka, Prettier, Turborepo |
| Solid vendor glyph (a filled disc, a face) | drawn as its own contour, a band 1.5 wide just inside its edges, holes included | `data-outline="1"` | Jenkins, Grafana, Postman, Redis, Expo, Vitest, Bun, NGINX |
| No mark survives at 14 px, or its strokes stay thinner than 1.5 | the Lucide icon for what it is | nothing to add | Datadog (`Dog`), Electron (`Atom`), Jest (`FlaskConical`), Podman (`Container`); Argo, Hugging Face, Nx and Neovim are not listed |

Exceptions kept on purpose: the Paseo mark is Paseo's own line logo and is not redrawn; Notion keeps
its official N inside a 1.5 frame; npm and Go use Tabler's wordmarks as their marks.

Thinning is a judgement made by eye, not by default: Gitee, WeCom and Heroku are too heavy without
it, SonarQube and Kafka too faint with it. A mark that stays faint even unthinned (Electron's
hairline orbits) gives way to a Lucide icon. Decide it by the check below.

### Adding a mark

1. Pick the source with the table above and save it as `assets/tool-marks/<name>.svg`: white,
   24-unit `viewBox`, the treatment attribute if any, and a comment naming the source and what was
   done to it.
2. Add `brand:<name>` to `MARK_IDS` and `MONO_MARKS` in `client/components/marks.ts`.
3. Run `node scripts/build-tool-marks.mjs` (needs `resvg` and ImageMagick). It writes every mark into
   `server/mark-bitmaps.ts`, adding new entries; unchanged sources produce identical bytes.
4. Map the service or program in `mcp-service-icon.ts` or `command-icon.ts`, and add a case to
   `test/unit/mcp-service-icon.test.ts` or `test/unit/command-icon.test.ts`.
5. Check it at 14 px beside `Globe` and `Plug` in both themes (a temporary row in
   `.showcase/showcase.tsx`, `SHOT_ONLY=shot-tools-v2-light,shot-tools-v2-dark`). It must read as
   the vendor's mark and carry the same weight as its neighbours.
6. When the weight is in doubt, check on the real host. On the iOS simulator a raster at 1.5 carries
   about 13% more ink than the host's vector at 1.5 (antialiasing), and one at 2 about 46% more;
   the web showcase shows no gap. A mark that looks right in the showcase can still be heavy on a
   phone, never the other way round.

### Cost

- Each mark is 0.6 to 2.6 KB of PNG (median about 1.6 KB), in the daemon only. The client bundle
  grows by the id strings and the two lookup tables.
- Both lookups are cached by their key; a cached lookup is about 0.15 microseconds in Hermes.
- On the iOS simulator (A/A/B, five runs each, 2026-10-20) a 110-turn history rendered the same as
  before, and a turn of 134 calls with 61 different icons rendered its rows 17% faster, because a
  mark is one `Image` where the Lucide icon it replaces is an `Svg` with three or four shapes.
  Dropped and longest frames did not change.
- The first row that shows a new mark draws an empty slot of the same size until the RPC answers,
  once per app launch.

## Chat timeline

### Rows

Every tool call, notice and grouped call is one disclosure row (`DISCLOSURE_HEADER`,
`client/ui/disclosure-header.tsx`).

| Part | Rule |
| --- | --- |
| Height | 26 desktop, 28 touch; a 44 hit area on touch |
| Bleed | 8 into the gutter on each side, padded 8 back; radius 6 (`radiusV2.block`) |
| Icon slot | 16 wide plus a 2 trailing pad around a 14 icon; text starts at 24 (`textColumn`) |
| Verb | 13/18, weight 500 |
| Target | 12/18 mono, cut in the middle at 72 characters (40 compact) |
| Meta | 12/16 mono, tabular, at most 45% of the row, entries two spaces apart |
| Group count | a 22 circle on `surface2`, 11/14 |

- **Shell summaries** keep the full first line of the command, including setup and pipelines,
  with the existing target clipping and no chain-count meta. Their program icon still reads past
  setup such as `cd dir &&` and env prefixes. Git rows describe the first operation and add
  muted `+N` meta for remaining commands separated by `&&`, `||` or `;`; a pipeline (`|`,
  `|&`) counts as one command. Quoted and escaped operators do not split commands. Rows stay
  one line; opening shows the original command when the row clips it or hides chained commands.
  Multiline scripts keep their existing first-line summary with `…`.
- **Tone** (`rowPalette`): a finished row is quiet, its target muted and its meta and icon pulled
  toward the page; a running row's target sits halfway to `foreground`; a row waiting on the
  reader, and any hovered, pressed, open or current row, is full contrast.
- **Status in the slot**: a running row draws the accent running dot; a failed row draws its icon
  and its failure meta (`exit N`, `failed`, `timed out`) in `danger`, and while collapsed adds one
  selectable error line under the text. Exit 0 reads `✓`, any other exit `✗ N`.
- **States**: no frame or fill of its own at rest; hover, press and held states use the translucent
  `row.hover` overlay described in [Lift](#lift), including rows in work details. The highlight is
  a rounded rectangle with a fixed 6 pt radius on all four corners (`radiusV2.block`), covering
  the row rather than a pill with half-height corners. The work file header and file rows use the
  same 6 pt corners. With a pointer the chevron replaces the icon while the row is hovered; an open
  row keeps a down chevron unless its icon reports status. A row with nothing to open is inert: it does not light up and
  its text is selectable. `rowLabelStyle` may hide the verb or the icon; the slot stays, so the
  text column never moves. The current-row marker uses the same 6 pt radius.
- **Expanding**: tools start collapsed. A failure opens when the reader chose to expand failures,
  and a child agent that needs permission always opens. The body is a `surface1` slab, radius 6,
  padded 8 × 12, 2 above and 6 below, with no frame; a permission or warning body adds a 1 pt
  border mixed 45% toward warning (`permissionBorder`). The body fades in and the row keeps its
  place in the inverted native list (`useScrollAnchor`). A card taller than 60% of the viewport
  pins its header on `surface0`, with a hairline once the header moves.
- **Row actions**: with a pointer, copy buttons overlay the end of the target on the row's hover
  fill, so the meta never moves, and their tips open above. On touch the actions show at the row's
  end only while it is open; a collapsed row opens its menu on a long press (500 ms; a 10 pt move
  cancels), which the web's context menu also opens. Menu rows use a half-height radius for
  hover and press feedback. An address row's copy and open buttons have no extra gap between
  their target boxes; the query copy uses the `Copy` icon.

### Thoughts, todos and messages

- **Thought** (`ReasoningCard`): a row, collapsed by default, with `Lightbulb` (the accent dot
  while streaming). Streaming it reads `Thinking · <current section or last sentence>`, updated per
  sentence, not per chunk; done, `Thought · N steps · 12s`. The body sits in the text column with
  no box or rule; sections are 12 apart, titles 13/18 weight 500, and a paragraph over 600
  characters clamps to 4 lines with Show more. A one-sentence thought that fits the row is inert.
- **Todo list** (`client/components/task-list.tsx`): `ListChecks`, "Tasks", `n/m` mono and a 14
  progress ring (accent on `surface2`); when all are done the ring becomes a success
  `CircleCheck`. Items: the running dot in progress, a success `Check` when done, a warning
  `TriangleAlert` when blocked, a 10 pt `foregroundSubtle` ring when pending. A done item is
  muted, never struck through.
- **User message**: Paseo draws its native bubble with attachments and the rewind menu.
 - **Notice**: a row. Info is a muted `Info`, warning `TriangleAlert`, error `CircleX`, fatal
   `OctagonX` at weight 500; error and fatal add a 2 pt left rule. Long or technical text opens in
   a mono block on `surfaceCode`. The host's own background-job notice and error item both transform
   into this row; nothing about a notice is drawn as a tinted card.
- **Indicator rows**: compaction rows, task notifications, notices and system cards report a
  status rather than a tool to open. They paint no card surface and no hover state: no fill,
  chevron, preview or hover-revealed actions. A notice's Translate stays in its desktop context
  menu, and its button stays visible on touch and while translation is active.
- The **reply block translation** control (`InlineReplyBlock`) is an icon-only 24 × 24 pt button
  in a reserved 32 pt right gutter. The button's right edge is flush with the reply content
  column's right edge. Its centre follows the first visible line of the original or translated
  block, including the header of a code block. The gutter keeps the control clear of the text
  without adding a row or changing the gap between blocks. Show it on hover with a pointer,
  on touch, and while translation is active. Translate and Show original share the same button
  box and right alignment, with their own icons and action hints. Image-only reply blocks
  have no inline translation control or gutter.
- The **turn footer** fits on one line 24 high, with 8 above and 16 below. It holds Copy,
  Translate when available, the model with its provider logo, the clock and the duration.
  The footer's Translate opens a preview of the whole reply. On a phone the footer drops the
  clock, then the model, to stay on one line.
- Rows take back 12 of the host's 16 between timeline items (`ROW_GAP_COMPENSATION`).

### Markdown

| Variant (`variantMetrics`) | Block gap | List indent | Tables |
| --- | --- | --- | --- |
| Document | 12 desktop, 16 touch | 20 | body − 1 |
| Compact | 8 | 16 | body − 1 |
| Terminal | 8 | 16 | mono, body − 2 |

- For ordinary Markdown in conversations, sidebars, drawers, previews, translations
  and settings, blend 70% of the active theme’s `foreground` with
  30% of `foregroundMuted` in premultiplied sRGB. Apply this to prose and web inline
  code in all three variants. Native inline code keeps its configured colour.
  Use the theme’s `border` for horizontal rules, including message boundaries.
  Read the resolved colours for built-in, automatic and custom themes. Keep the
  existing colours for user prompts, links, warnings, reasoning, and tool rows.
- Headings use weight 600. Bullets use `•`, `◦`, `‣` by level. Quotes have a 2 pt left
  border and muted text, never italic.
- Markdown links use the `link` colour (light `#2F5FB3`, dark `#7AA7F5`) and weight 600.
  On desktop and web, hovering draws a dashed line under the label only (3 pt dash,
  2 pt gap, 0.5 pt thick). Leave the favicon and arrow clear of the line.
- On desktop and web, mark local `.html` and `.htm` links and HTTP(S) previews on
  `127.0.0.1`, `localhost` or `[::1]` with a 45° arrow at the label’s upper right.
  Use the link colour, rounded ends and a 1.35 stroke on an 8 × 8 grid. The arrow
  occupies 0.53 em with a 0.14 em gap. Its centre sits 0.07 em above the text centre.
  Keep it with the last character, inside the link target and out of copied text.
  Ordinary web links retain their existing favicon treatment.
- Use the same link rules in conversations, Tasks message details and Markdown file
  previews, including headings, lists, quotes and table cells. Keep the stylesheet
  in `link-hover.ts` versioned by ID so another host’s older plugin cannot erase it.
- Inline code is a `surface2` chip, radius 4, on the web. Native cannot pad inline text, so it
  draws the code colour at weight 600 instead.
- Code blocks: `surfaceCode`, radius 6, no border. A 30 header (32 native) carries the language,
  Wrap and Copy (24 buttons; Copy shows a check for 1.2 s). Blocks start wrapped and fold after 12
  lines; the document variant numbers blocks of 4 or more lines.
- Timeline block header actions whose icons already distinguish two states, including Wrap, use
  the same resting background in both states, without a persistent selected fill. Keep normal
  hover, press and keyboard focus feedback and the control's accessibility state. Copy retains
  its temporary success icon.
- Tables: a 1 pt frame, radius 6; the header row on `surface2` with weight-500 `foreground` text;
  all-numeric columns right-aligned; sideways scroll with the indicator shown only while
  scrolling. The copy control sits at the top left, a 30 pt square with the menu radius (10),
  closed or expanded. On the web it expands under the pointer (a long press on touch) to Copy
  as Markdown, Copy as image, Quote and Translate, lifted on the float shadow; native keeps the
  single outlined button.
- The table's copy control pins 8 pt under the top of its scroller (under a scroller's own pinned
  header) while the table passes beneath, and leaves with the table's end, never past it. The web
  pins it with `position: sticky` in any scroller, the host's timeline included; iOS and Android
  pin it in plugin-owned scrollers (block details, task details) on the native driver
  (`client/ui/scroll-sticky.ts`). The host's native timeline gives plugins no scroll offset, so
  there it stays at the table's corner.
- Selected table cells (a double click or tap, or a held range) expand the same corner into
  Copy selected, Add to chat and Translate. The entries follow the hover menu's: 1 pt in from the
  frame and centred in it, 2 pt apart, a 28 pt rounded fill (radius 9) on hover and press with a
  100 ms transition; on the web the open frame takes the float shadow and drops it as it closes.
- Paths (`PathText`): a pointer press reveals the file, and hovering shows the full path after
  400 ms with an underline; a tap copies the absolute path with a toast.
- Images: a `surfaceCode` card with a 28 header and a show/hide toggle, the canvas on `surface0`,
  at most 480 tall inline; chips give the dimensions and size. The viewer is a 90% black backdrop,
  zoom 0.25 to 8; a double tap resets, and a 96 pt drag, a flick, Escape or back closes it.
- Selected text on the web raises a floating Copy / Add to chat bar; native uses the platform
  menu.
- On iOS and Android a double tap selects one prose block, with a Copy selected / Translate menu
  at its top right; in plugin-owned scrollers the menu pins as a table's copy control does.
- A selected block or set of table cells, and its menu, stays through scrolling: a wheel, a
  swipe, a scrollbar press, a sideways table scroll or the host nudging its list never drops it.
  Only a press elsewhere does. On the web that is a mouse press outside the menu (not on a
  scrollbar) or a touch tap; Escape also closes. On iOS and Android it is a tap anywhere in the
  plugin's Markdown, or a finger resting there (where the platform's range selection begins);
  touches on the host's own controls do not reach the plugin. A press on the menu never drops
  it. The rules are shared in `client/components/markdown/render/selection-taps.ts`.
- The desktop web translation popup uses the same floating bar for timeline selections and Tasks
  message translations (`client/components/selection-actions.ts`). Its scrollable translation body
  has a 4 px vertical scrollbar with a 2 px radius, a transparent track and a thumb in
  `--bc-bar-subtle` at 40% opacity. The body extends 8 px into the panel's right padding
  (`margin-right: -8px`) and keeps 10 px of right content padding. This places the scrollbar at
  the frame's 2 px inner inset, close to the right edge, while leaving space after the text.
  Keep the scrollbar draggable above the right resize target, and preserve the popup's resize
  interaction. Native translation sheets use the platform scroll indicator.

### Block details and previews

| Form (`client/details/layout-model.ts`) | When | Width |
| --- | --- | --- |
| Drawer | narrower than 600 | full width, over a scrim |
| Floating | 600 to 960, or no room beside the timeline | min(W − 32, 760) |
| Side | 960 and wider, with room | clamp(0.36 W, 420, 640) |

- On desktop web, Side requires at least 420 pt of measured empty space to the right of the
  host timeline's content column. Its width, including resize and full screen, is capped to that
  space. Otherwise use Floating, which scrolls the selected row above the panel. Measure within
  the current pane and remeasure when the pane or content column resizes; native forms are unchanged.

- Each breakpoint keeps 16 pt of hysteresis. A pointer click expands a row in place; the panel
  opens from Open in panel or Open details. A tap opens the details, or the viewer for an image.
- Header 36 pointer, 40 touch (44 on tablet side, 36 on desktop side, 48 two-line / 38 single-line
  in the phone drawer): a 20 icon slot (16 icon), the title 14/20 weight 600 (500 in the drawer), a
  subtitle with `i / n`, then previous, next and close. Toolbar 34 pointer (36 desktop side), 36 on
  touch. The current row in the timeline takes an `accentSoft` fill and a 2 pt accent bar.
- Text size: on native a pinch sets an absolute size from 9 to 26 (default 14), and the Text size
  badge, with − / + and Reset, stays 2 s after the fingers lift. The web has no pinch. The toolbar
  carries − / size / + after line wrap, as on the desktop; pressing the size resets it. Where the
  three would leave the copies no room for one button, a phone folds them into one Text size button
  that raises the badge.
- An opened work step in the details panel pins its row under the toolbar while its output scrolls
  past, however short the output, and the step's end pushes it out. Closing the row while it is
  pinned brings the list back to the row; switching blocks or closing the panel leaves the scroll.
  On the web the browser pins it (`position: sticky`), so it holds at any scroll speed; with lines
  unwrapped the steps list scrolls sideways in the panel body itself, under the body's own
  scrollbar, rather than in a scroller with its own track.
- Hover preview: on the web it opens after the reader's hover delay (default 1 s) and closes
  150 ms after the pointer leaves; it spans the content column 6 below the row, above it when
  below has no room, at most 360 tall. Native opens it pinned on a long press. Its toolbar ends
  with Maximize and Open in panel.
- Icon-only buttons in timeline blocks, expanded content, previews and details use a circular
  hover and press fill with diameter `round(icon size × 1.7)`, centered within the unchanged
  target. This includes copy and toolbar actions; their labelled menu rows use pill-shaped feedback.
  The default copy button has a 14 icon in a 24 box and a 32 hit area, and shows a plain check
  for 1.2 s. Toolbar hints appear after 400 ms.

## Colour

The board draws in the host theme's colours (`surface0`, `surface1`, `surface2`, `border`,
`foreground`, `foregroundMuted`, `accent`), so it follows light, dark and custom themes. A data
colour (a status, a label, a project, a provider) is never invented: where Paseo has one, take
Paseo's exact value, from the shipped bundle
(`/Applications/Paseo.app/Contents/Resources/app-dist/_expo/static/js/web/index-*.js`), and
check it against a screenshot of the same thing in Paseo with a pixel read, not by eye.

Paseo keeps three sets per identity colour name (violet, sky, emerald, orange, pink, indigo,
teal, red, amber, blue). Each set has its own job; taking the wrong one is the mistake to avoid:

| Set | Paseo name | Red, for example | Used by Paseo for | Used by the board for |
| --- | --- | --- | --- | --- |
| Base | `identityColor` | `#b06260` | a project's generated icon (white initial on it); a label chip's 10% tint | `IDENTITY_COLORS` (`client/tasks/cards/project-icon.tsx`) |
| Light text | `identityForeground(_, "light")` | `#9c4243` | not what the label list or sidebar draws | nothing (the board used it by mistake until 2026-10-23) |
| Bright | `identityForeground(_, "dark")` | `#d88381` | label dots and label text, in both themes | `LABEL_COLORS` (`client/tasks/data/index.ts`), every tag |

### Data colours

| What | Source | Light | Dark |
| --- | --- | --- | --- |
| Status: running, needs input, done unread, failed | Paseo's `statusDot*` | `#268ae0`, `#b37824`, `#299f51`, `#f12e2f` | `#5caaf6`, `#db932e`, `#35c264`, `#f7796d` |
| Label | Paseo's bright identity set, by the label's colour name; the daemon's definitions come through `tasks.labels` | as listed in `LABEL_COLORS` | same |
| Label the daemon gives no colour | a Linear label colour, picked by name, distinct until the 10 run out (`client/tasks/label-colors.ts`) | | |
| Project icon | Paseo's base identity set, hashed from the project key as Paseo does | | |
| Subtask corner mark | grey at rest (`foregroundMuted` mixed 50% into the card); while the card is hovered, chosen in the sidebar or focused, the project icon's theme colour: an uploaded icon's most common lively colour (else its most common colour that is not white), read by the server in `tasks.project-icons` (`server/tasks/icon-color.ts`), or a generated square's identity colour, pulled to 3:1 against the card so a black logo shows on a dark card, and a grey hue on to 3.5:1 against the resting grey so turning active shows (a black logo is near white on a dark card). Geometry follows [Card](#card); provider subagent cards carry the dot as well as their dashed frame | full | full |
| Provider | the vendor's brand colour (`client/components/provider-logo.tsx`); a monochrome mark takes `foreground` | | |
| Branch | the plugin's own (GitHub's link blue); Paseo has none | `#0969da` | `#4493f8` |
| Archive | the plugin's own (Tailwind yellow), kept clear of the warning orange | `#eab308` | `#facc15` |

The theme's `statusSuccess`, `statusWarning` and `statusDanger` win over the table when a theme
sets them.

### Tints

A data colour reaches a surface only by mixing into it (`mix(surface, hue, amount)`), never as
a translucent overlay, so a tint reads the same over any card. Text on a tint is pulled toward
`foreground` until it reads at 4.5:1 (`readableOn`).

| Use | Fill | Border | Text and icon |
| --- | --- | --- | --- |
| Agent pill (coloured brand) | hue 12% (20% dark) | none | icon the hue, text the hue 30% toward `foreground` |
| Branch pill | hue 8% (14% dark) | none | icon the hue, text `foreground` |
| Status pill (subtasks) | hue 10% (16% dark) | hue 26% (34% dark) | muted |
| Neutral pill | `foreground` 3.5% (6% dark) | `pillBorder` | muted |
| Label pill | none | `pillBorder` | the tag in the label colour, text muted |
| Action buttons | none at rest; see [Buttons](#look) | | |

## Pills and chips

Every pill is fully rounded with a hairline border unless the table says otherwise; every
control row is rounded at 6. An icon in a pill or row is the size of the Lucide icons beside it.

| Component | Where | Height | Radius | Fill | Icon | Text |
| --- | --- | --- | --- | --- | --- | --- |
| Card pill | `Pill` in `task-card.tsx` | 20 (24 phone) | full | per the tints table | 11 (12 phone) | `sm` x 11/12, line x 1.25 |
| Details chip | `Chip` in `detail-charts.tsx` | 22 (28 touch) | full | none | 14 (16 touch) | `sm` |
| Filter bar chip, folded chip, menu button | `filter-bar.tsx` | 28 | 6 | none; `surface1` while open | 14 | `base` |
| Phone filter sheet chip | `filter-sheet.tsx` | 32 | 4 | none; `accentSoft` when on | 14 | `base` |
| Menu row | `menu.tsx`, `MENU` | 32 | 6 | none; `chrome.hover` hovered | 16 | `base` |
| Sidebar group row | `details-sidebar.tsx` | 36 (44 touch) | 6 | none; `surface2` when on | 16 in a 20 slot | `base`, count `sm` |
| Card button | `CardButton` in `action-buttons.tsx` | 26 desktop web, 28 native tablet (at least 32 phone) | 6 (7 phone) | none; shadow per [Lift](#lift) | 13 (14 phone) | `sm`, weight 500 |

All heights grow with the host's interface text size through `taskControlHeight`.

### Timeline level pill

The composer pill and its popover are registered in `client/timeline-level-control.ts`;
`client/timeline-level-menu.tsx` draws the popover contents. The host owns the pill,
the outer surface and its placement. Keep the popover's title and option labels at
14/18 pt, normal weight, matching the primary text in Paseo's subagent popover.
The title is Agent steps / 工作过程, with a 16 pt Settings icon on the right; a
hairline separates it from the three choices. The header and option rows are 28 pt
on wide layouts and 44 pt on compact layouts. On wide layouts the content pulls back
8 pt of the host's 12 pt popover padding, leaving a 4 pt inset. The settings target
is square and matches the row height.

Simple, Standard and Detailed use 16 pt `Minus`, `Equal` and `Menu` icons in
`foregroundMuted`, an 8 pt gap, and a trailing 16 pt `Check` in `foreground` for
the current level. Rows have 8 pt horizontal padding, radius 6, and use `surface2`
on hover or press. Selecting a level closes the popover, updates the shared preference
and shows the existing confirmation toast. Settings closes the popover and opens
Better Paseo on its Chat settings tab. Keep the labels and accessibility state in
sync with the selected preference in both languages.

### Thinking level labels

Use `formatThinkingLevel` in `client/tasks/cards/format.ts` for visible structured
thinking levels in shared subtask metadata only when the measured full metadata
row exceeds its available width. Show the supplied full level when it
fits, and restore it after widening or reducing the interface font size. This
uses actual content fit, not the `240 * scale` permission threshold. The card's
combined model pill, standalone thinking pill and details chip keep the supplied full level.
For subtask abbreviations, match case-insensitively after trimming:

| Full level | Visible label |
| --- | --- |
| None | `n` |
| Minimal | `min` |
| Low | `l` |
| Medium | `m` |
| High | `h` |
| Xhigh / Extra High | `xh` |
| Max | `max` |

Keep the `Brain` icon. Hover hints and accessibility labels retain the original
full level; do not abbreviate stored data, model copy values or provider-written
facts strings. Unknown/custom levels remain as supplied. Measure the original
full thinking label even while its abbreviation is visible, including rows with
no permission mode, so resizing cannot make the two representations oscillate.
These scope rules apply to both wide and compact layouts.

## Labels

A label looks the same wherever it appears: a solid tag in its colour, then its name.

- **A specific label** (a card pill, a details chip, a label menu row, the phone sheet's chips, a
  sidebar group row, an applied label filter, a row in a folded label chip's menu) leads with
  `TagMark` (`client/tasks/cards/tag-mark.tsx`) in the label's colour, or `foregroundMuted` for a
  label with none. Never a dot, never a tinted pill.
- **Labels as a kind** (the filter bar's Labels button, the sidebar's Labels tab, the count on a
  folded chip) draw Lucide's outline `Tag` in `foregroundMuted`, like the other filter kinds.
- The label's pill or chip keeps the neutral hairline and no fill, and the name stays muted
  (`foreground` in the details): the colour is the tag's alone.
- `TagMark` is Lucide's Tag outline, filled, built from Views (the host `Icon` only strokes and the
  sandbox has no react-native-svg). Its hole is drawn in the colour of the surface under it, so
  pass the surface as it is right now: the card's current fill (highlighted, current, failed), the
  menu row's fill (`leading` may be a function of it), the sidebar row's fill (on, otherwise the card), the
  board's `surface0` under a clear filter chip.

## Buttons

### Look

Every Tasks action button is an outline, on the card, in the details sidebar and in the phone
sheet's action bar alike: Stop (armed or not), Allow, Deny, "Answer", Mark read, Archive,
Unarchive, Open tab. None is ever filled with its hue.

- **At rest** only the border, the label and the icon carry the button's colour. The fill is
  the surface under it: transparent on the card, the card colour in the sidebar and the bar.
- **Hovered or pressed** follows [Lift](#lift): lane-card buttons keep their shadow treatment; sidebar and action-bar buttons use the shared 5% hover / 8% press fill.
- **Armed**, "Confirm stop" keeps Stop's colours exactly; its words change and its icon turns from
  Lucide's `Power` to `OctagonAlert` (`CONFIRM_STOP_ICON`), the stop sign asking for the second
  press. It keeps that icon when its label folds on a narrow row.
- **The outline is 0.5 pt** everywhere. Chrome, and so Paseo's Electron, rounds any border under
  1 CSS px up to a whole one (2 device px at 2x), so on the web `buttonOutline()`
  (`client/tasks/board/board-style.ts`) draws the line as an inset `box-shadow`, 1 device px at
  2x; on iOS and Android it is a plain 0.5 border. The split Stop pill gets per-side lines so its
  seam is drawn once, in the danger hue at 40%.
- **The label and icon** are the hue pulled toward `foreground` until they read at 4.5:1 on the
  card and on that hue's wash (`readableOn`). The wash is not a hover or press fill. The stop
  chevron paints the danger wash while its menu is open. A plain button's icon is `foregroundMuted`
  in the sidebar and the bar.

| Look | Used by | Border | Label and icon | Wash, not a hover fill |
| --- | --- | --- | --- | --- |
| `plain` | Open tab and Open parent everywhere (card, sidebar, bar), Unarchive, a permission answer that is neither | `buttonBorder`: the theme border 5% toward `foreground` (20% dark, where the border all but matches the card and a half-pixel line in it vanishes) | `foreground` | `controlHover`, `foreground` 7% (10% dark) |
| `primary` | Allow | accent 50% (55% dark) | accent at 4.5:1 | accent tint |
| `danger` | Stop, Confirm stop, Deny | the theme's `statusDanger` | the same | danger tint; the open stop chevron paints it |
| `answer` | "Answer", which opens the tab for a question | needs-input amber 40% (45% dark) | amber at 4.5:1 | amber tint |
| `archive` | Archive | Archive's yellow | the yellow at 4.5:1 | yellow tint |
| `read` | Mark read on an unread card (a failed card's stays `plain`) | unread green 40% (45% dark) | green at 4.5:1 | green tint |

`buttonHue(tokens, look)` (`client/tasks/cards/action-style.ts`) returns these three colours;
`CardButton`, `ReadControl`, `StopControl`, `OutlineButton`, `RequestButton` and `BarButton` all
take them from it, and `requestLook(button)` picks a permission button's look in every place.
A new action button takes a look from the table rather than its own colours.

Center the visible label and icon together inside a centered action button, not just their layout
boxes: account for empty space inside the icon, especially a trailing arrow. Preserve the intended
icon-to-label gap, button size and hit area; icon-only controls stay centered in their full box.
Check the result in each affected surface, language and icon-only state, including native layout.

### Dialog footers

A dialog footer's action is not a card action. It takes the rename dialog's shape
(`client/tasks/cards/rename-dialog.tsx`): 44 high with radius 22 and the theme hairline on
touch, 32 high with radius 12 filled `surface2` and no border on the web. Do not reuse the
card's outline look (`CardButton`) or hand-draw a pill: a dialog is not a card, and a footer
action that matches neither the card row nor the dialog reads as a different product. The
hidden task dialog's "Clear filters" is the first of these; its label is `status.warning`,
because the action changes which tasks the board shows. Keep one footer action per dialog
unless the dialog also has a primary; then the primary takes the accent.

### Same buttons on the card and in its details

The details sidebar's header and the phone sheet's bar offer the card's buttons, with its labels
and looks. A subtask whose parent's tab opens (`parentOpensInPaseo`) has "Open parent" right
before Open tab, and Open tab reads "Open". A provider subagent has no tab of its own (its Open
would open the parent's), so "Open parent" is its only open button, taking Open tab's room, in its
context menu too. Mark read takes Stop's place for a card in review, in the unread green
(plain on a failed card). "Answer" stands in for Open tab, which then is not drawn beside it.
The details may add only status hints such as "Already open".

Stop is available only when the host can perform it, including on phone cards. A parent task's
split Stop control offers Stop only this task (`Power`) and Stop with subtasks (the tree glyph
and child count); keep the selected scope in its confirmation. The phone's menu opens above the
button. Native mounts it in a transparent `Modal`, measures the button in that viewport and
clamps the menu 8 pt inside its edges, so later cards cannot cover it. Other native layouts
prefer below and flip above when needed; web anchors below outside the phone layout.

### Layout and narrow widths

The same rule applies to card actions (desktop hover, tablet and phone), the details sidebar,
and the mobile details sheet's action bar. Keep the existing action order and a single row.
Measure the available content width and the complete label at the current language, host type
size and system font scale. When the buttons do not fit, fold labels **from left to right**,
except the row's main answer (Allow, the `primary` look), which keeps its label until every
other button has folded: each affected button becomes an icon-only control before the next
button gives up its label.
Never truncate a label, wrap it, or reduce its font to squeeze it in. Restore complete labels
when the row has room again. A narrow default tablet lane is normally at least 260 pt; it may
show part of the next lane rather than force two complete lanes into the viewport. On the same
small tablet, Narrow adapts down to 220 pt, keeping its scroll width at least 40 pt below
Default. Wide stays at 300 pt when the board is below 632 pt; wider boards retain the
existing preset ranges.

An icon-only button keeps its outline, colour, height, action and full accessibility label.
Its width is its base target height (26 desktop web, 28 native tablet, 32 phone on cards; 48 pt in the sheet bar); its height
still grows with large type. A split Stop button additionally reserves its menu segment.
Keep confirmation (`OctagonAlert`), working spinner and disabled semantics in icon-only mode.
A spinner replaces the action icon, so a folded working button never draws a second arrow.
Optional status hints such as “Already open” leave with the label. “Open parent” uses
`CornerLeftUp`, including its context-menu entry and provider-subtask parent-tab shortcut;
ordinary “Open” keeps `ArrowUpRight`. The same `CornerLeftUp` marks the parent everywhere it
is named: the parent link in a subtask card's meta row (at the meta text size, muted,
`foreground` while hovered) and the details' parent row.

`ActionRow` and `useActionFit` (`client/tasks/cards/action-row.tsx`) own the measurement and
ordered folding. All action-button variants participate in that row rather than independently
shrinking their labels.

### Working state

A Tasks button whose action waits on the daemon (Stop, Mark read, Unarchive) never changes its
words while it works. This holds on the card, in the details sidebar and in the phone sheet's action
bar alike. While the action is out the button:

- keeps its label and its resting look (Stop goes back to "Stop" in its danger outline);
- shows a hollow spinner ring in the icon's slot, in the icon's box and colour so the button keeps
  its width (a button with no icon gains the spinner before its label). The ring is `SpinnerRing`
  (`client/tasks/cards/status-icon.tsx`): the running status ring without its centre dot, a 30%
  track with a turning 90% quarter, on the running rings' shared clock. Not the platform's
  `ActivityIndicator`, whose spokes differ between iOS, Android and web;
- dims to 0.6 opacity and drops its shadow;
- takes no second press: `disabled`, and `accessibilityState={{ disabled: true, busy: true }}`.

No "…ing" labels ("Stopping…", "Unarchiving…"). A confirm step is not a working state: Stop's
"Confirm stop" asks for a second press and may say so in words; once confirmed and working, the
button goes back to "Stop" with a spinner.

The device-only **Ask to archive empty workspaces** switch starts off. Never combine workspace
consent with an agent or tree confirmation. Show the workspace ID in a separate destructive
dialog (native alert, desktop dialog or browser confirm). Cancel or dismiss keeps the workspace,
not the already archived task. Warn about terminal closure, worktree and file loss, unseen private
helpers and agents added between the last check and the non-atomic archive.
Require the Paseo 0.23+ client warning behavior and a compatible host. Report a retained
directory separately from an unconfirmed archive, without displaying the path or reason.
Device runtime `2026123105` avoids a collision with the fork's shared preference store and
adapter. It is not a Paseo version or a change to the saved preference key.

`CardButton` (`client/tasks/cards/action-buttons.tsx`), `ReadControl` and `StopControl` (`client/tasks/cards/task-card.tsx`) and
`OutlineButton` and `BarButton` (`client/tasks/cards/detail-cards.tsx`) draw this state; pass
`busy` rather than a different label. The spinner's `testID` is the button's with `-spinner`
appended (`detail-stop-spinner`), and each button's test checks the label, the dimming, the busy
state and the spinner.

## Shared subtask lists

This section is the project design contract for child Agent rows across desktop,
iPad, phone, light and dark themes. Apply it to expanded cards, the details
sidebar and the details sheet through the shared components below. An iPad lane
can be narrow even when the device is wide; available row width governs folding.

The agreed visual rules are:

- Keep the combined identity/status mark on the left and the jump action on the right.
- Keep the title on one line and its secondary metadata on one line; neither
  metadata fields nor the time group may create another line.
- Show full thinking levels when the complete metadata row fits; use the agreed
  lowercase abbreviation only when it overflows, and restore the full level when it fits again.
- Reduce permission/mode text to its icon in narrow or overflowing columns,
  including custom modes. Keep its full accessibility name.
- Never show `待查看` / `To review` as secondary text, even in a wide row.
  Keep the unread status dot and accessible status. Keep waiting-input and failed text.

### Component ownership

All three expanded subtask lists use `SubtaskRow` from
`client/tasks/cards/subtask-row.tsx`, also exported by the cards barrel:

| Surface | Container |
| --- | --- |
| Expanded board card | `TaskCardView` in `task-card.tsx` |
| Details sidebar | `TaskDetailCards` in `detail-cards.tsx` |
| Mobile details sheet | The same `TaskDetailCards`, with touch targets |

`SubtaskRow` owns the row geometry, title, `ChildMark`, `SubtaskMetadata`, jump
button and hover rendering. Containers supply data, theme, interaction capability
and navigation callbacks; they own sorting, expansion and completed-row muting.
Do not add a surface-specific row renderer, style override or visibility rule.

### Row layout

The row has two columns: a combined identity/status mark and a flexible content
column. The jump target sits at the content column's top-right on the title's line;
only the title reserves its width plus 8 pt, and the metadata uses the full content
width. Do not give the jump target a full-height column of its own.

| Element | Shared rule |
| --- | --- |
| Identity slot | 18 pt wide, aligned with the title's first line; contains `ChildMark` |
| Content column | `flex: 1`, `minWidth: 0`; 2 pt between title and metadata |
| Title | `HOST_FONT.sm` / `HOST_LINE.smRead`; one line, tail ellipsis; leading tag or issue ID muted |
| Metadata | `HOST_FONT.sm` / `HOST_LINE.smRead`, 12 pt icons and context ring; one line below the title with 10 pt column gaps; remaining long text uses tail ellipsis |
| Row | 8 pt column gaps, 6 pt horizontal padding with −6 pt horizontal margins, radius 6; content aligns with its container while the hover fill extends 6 pt on each side |

Touch changes targets and vertical spacing, not the content or icon rules:

| Metric | Pointer | Touch |
| --- | --- | --- |
| Minimum row height | 32 pt | 44 pt |
| Vertical padding | 7 pt | 10 pt |
| Jump target | 22 pt wide, one title line high | 32 pt wide, one title line high |
| Jump glyph | 14 pt | 16 pt |

Typography follows the host interface size. Minimum row heights grow through
`taskControlHeight`; marks and metadata icons retain their shared authored sizes.

### Combined identity and status

`ChildMark` draws the identity at 14 pt with the status overlapping its bottom-right
corner. Keep both visible; a standalone status icon does not identify the child.

| Child kind | Identity |
| --- | --- |
| Ordinary Paseo agent | Agent brand through `BrandMark`; `Bot` when no provider is supplied |
| Provider-native subagent (`kind: "provider"`) | Agent brand through `BrandMark`, with the same status overlay; `Bot` when no provider is supplied |

The provider subagent's type icon leads its secondary facts, even with no subtitle.
Reuse the existing mapping in `client/tasks/subagent-type.ts`; do not copy it into
individual surfaces or infer a type from the task's description:

| Subagent type | Lucide icon |
| --- | --- |
| `Explore` | `Search` |
| `Plan` | `ListChecks` |
| `general-purpose` | `Shapes` |
| `workflow` | `Workflow` |
| `fork` | `Split` |
| `claude`, custom, missing or unknown type | `Bot` |

Type matching ignores case and surrounding spaces and works without a subtitle.
These secondary icons describe the subagent type, not the tools it is executing.
The same identity keeps its running or needs-input ring, unread or failed dot,
finished check, or archived box as its state changes.

| State | Identity corner |
| --- | --- |
| Running | Running ring |
| Needs input | Hollow warning ring |
| Unread | Success dot; no secondary unread text |
| Failed | Danger dot; keep the failed secondary text |
| Done | Success-coloured `CircleCheck` |
| Archived | Muted `Archive` |

Use the existing status/theme tokens for these marks. Keep the corner's knockout
the same colour as the row background, including on hover; never hide the corner
to make more room for metadata.

### Secondary information

`SubtaskMetadata` owns this order and uses the same fields in every surface:

| Information | Rendering |
| --- | --- |
| Provider subagent facts | `subagentTypeIcon` followed by `subagentFacts(...).text`; preserve the supplied facts and keep the type icon even when the text is absent |
| Model | Model label, including when siblings use the same model |
| Thinking level | `Brain` followed by the supplied full level when it fits, otherwise the lowercase [thinking level label](#thinking-level-labels); retain the supplied full accessibility label |
| Permission/mode | `modeIcon` followed by the mode label; `ShieldOff` uses the warning colour |
| Attention status | Waiting-input or failed text, with the appropriate tone; unread uses only the identity mark's status dot at every width |
| Context | `ContextRing`; amber from 75%, red from 90%; percentage in its accessibility label |
| Start time | `Clock` followed by the start time, when available |
| Duration | `Hourglass` followed by the timer; a waiting task uses `Clock` |

Chinese duration labels omit the `约` prefix in cards, shared child rows and timer
hints: use `8m` or `1h 30m`. Keep the existing minute rounding and one-minute
minimum; English duration estimates retain their existing `~` prefix.

Omit missing fields rather than inventing values. Do not merge shared model or
thinking information into a footnote. Only the metadata follows the live clock;
a timer tick must not rebuild the surrounding card or list.

### Narrow columns

Measure the metadata column, not the screen or the enclosing sheet: a wide tablet
can still have narrow lanes. `SubtaskMetadata` owns the measurement and considers
a positive width at most `240 * useTasksFontScale()` narrow. Also measure the
unfolded metadata row: when its natural width exceeds the available column,
fold the optional permission text even above that threshold. The invisible,
non-interactive measurement row contains text and icon-sized spacers only, is
excluded from assistive technology, and never duplicates live rings or controls.

| Information | When to reduce | Reduced rendering and restoration |
| --- | --- | --- |
| All permission/mode labels, including `Bypass`, `Full Access`, `Default Permissions`, `Allow All`, `Plan Mode` and custom modes | Positive column width at most `240 * scale`, or unfolded row wider than the column | Hide text, keep the mode icon and full accessibility name; restore text only when neither condition applies |
| Thinking level | The measured full metadata row is wider than the positive column width | Keep `Brain` and use the lowercase abbreviation; restore the full supplied level when the row fits, including at exact equality |
| Unread / To review text | Always omitted | Keep the identity status dot and row's accessible status; never restore secondary unread text |
| Running child's start time and duration | Positive column width at most `240 * scale` | Hide; restore outside that narrow band |
| Brand/type with status, model and context | Do not omit | Keep; long model text may truncate within the single line |
| Waiting-input and failed status, waiting and finished times | Do not omit | Keep; long text may truncate within the single line |

Do not use the permission threshold as a shortcut for thinking-level abbreviation.
A short metadata row can show `Medium` in a narrow column; a longer row may need
`m` above 240 pt. Measure the full metadata with original thinking and permission
labels, even while either is reduced. Width 0 or an unknown width is not evidence
of overflow. Rows with thinking but no mode still need this measurement.

Restore permission text when the unfolded row fits and the column is no longer
narrow; restore running times when the column is no longer narrow. Never restore
unread text. Re-evaluate the threshold and natural width when the interface font
or metadata changes, even if the column width stays the same. Keep
measuring a row whose only metadata was its now-hidden running time, so widening
can restore it. A child with only unread status has no metadata line. Layouts
must not shrink the mode icon, abbreviated thinking label or context ring.
Card, sidebar and sheet callers include the full status once in the row's
accessibility label; `SubtaskRow` does not append it again.

### Interaction and navigation

The jump button keeps the title's reserved width while hidden; hover never reflows the title
or metadata. Touch and native clients show it continuously. Web pointer layouts
show it on hover, except that a provider subagent's parent-tab shortcut stays visible.
If navigation is unavailable, omit the button.

Ordinary children use `ArrowUpRight` to open their own tab. Provider subagents use
`CornerLeftUp` to open their parent's tab. Row presses and optional long presses
run the callbacks supplied by the container; the component does not choose a
different navigation path. On web, the row is a group and its action is a leaf
button, avoiding nested button markup.

### Verification

- Compare rendered rows through the card, sidebar and mobile-sheet entry points,
  including sparse data, completed rows and provider subagents without subtitles.
- Seed real `MARK_BITMAPS` through `seedMarkBitmaps` in offline previews. Check
  decoded brand images with their status overlays and the secondary type icons;
  mounting an empty image slot is not visual proof.
- Check long titles, enlarged interface text, light/dark themes, hover stability,
  full-to-abbreviated-to-full thinking transitions, rows without a permission mode,
  exact-fit and zero-width measurements, icon-only permission accessibility,
  absence of unread text at every width and preserved waiting/failed information.
- Keep regression coverage in `test/unit/tasks-cards.test.ts`,
  `test/unit/tasks-cards-web.test.ts` and `test/unit/tasks-subagent-type.test.ts`.
  Browser fixtures and static/native-mock tests do not establish real-device
  acceptance; report device verification separately.

## Board surfaces

Three layouts share one card and one set of tokens. The desktop board is the web with a pointer.
A tablet is any native client wide enough for two lanes: desktop lanes with touch rules and no
hover. The phone layout (`compact`) shows one lane at a time. The colours, tints and buttons above
apply to all three.

### Card

| Metric (`DESKTOP`, `PHONE` in `task-card.tsx`) | Desktop and tablet | Phone |
| --- | --- | --- |
| Padding (sides / top / bottom) | 12 / 10 / 12 | 14 / 12 / 14 |
| Meta row to title; between rows | 5; 10 | 6; 12 |
| Status icon slot / box | 14 / 16 | 18 / 20 |
| Icons in the card | 12 | 14 |
| Title | `laneTitle()`, weight 500, at most 2 lines | base 14/20, weight 500, at most 2 lines |
| Meta and footer text | `sm` | `sm` |

- Radius 8, a hairline border, the card shadow; fill, border and shadow follow
  [Surfaces and states](#surfaces-and-states). Archiving changes only the status mark and the
  actions, not the fill or the border.
- The project icon, the status mark and the footer's start clock share one column: each is
  centred in the status icon slot, so the meta text and the title start at the same x.
- The meta row is one muted line, segments joined by a spaced `›`; the context ring ends it, or
  ends the title row when there is no meta row. On a phone the ring shows only above 80%.
  The ring's centre is equally inset from the top and right edges (`ringNudge`), on the corner's
  diagonal. When the meta row shares a ring, overflowing text clips under a 20 pt fade in 10
  bands of the current card fill (`META_FADE`), rather than ending in an ellipsis. Show the fade
  only when text no longer fits; keep the archived tag outside it with a 6 pt gap. Without a
  meta-row ring, keep tail ellipsis. The parent link gives up width before project/workspace text.
- Every card with a parent, provider subagents included, carries a decorative top-right dot:
  diameter 3.5, centre 8.75 from the top and right, leaving 7 clear to each straight border
  (`CornerMark`, `MARK_DOT`). Its colour follows [Data colours](#data-colours); it takes no
  pointer events and is hidden from assistive technology. A provider subagent's card also has
  a dashed 1 pt frame and keeps the resting shadow. All cards retain radius 8.
- A new card fades in (120 after 120); a highlighted one keeps its accent fill and border for 1 s.
- Actions by layout: on the desktop board they fade in on hover with the preview entrance, as an
  overlay on the footer backed by the card's fill, and the footer keeps the buttons' height, so
  nothing moves; on a tablet they always show, in their own right-aligned row under the timer; on
  a phone they fill a row at the card's bottom with Open tab last. A desktop permission card puts
  its answer buttons and footer on one row.

### Request section

A card that waits on a request names the request, then gives its answers.

- The request's text starts at the card's edge, at most 2 lines: its kind in weight 600, a muted
  ` · `, then its summary, in the card's block text. A tool shows its command or file; a plan
  shows its title.
- A plan's title is the first line of its Markdown, without a heading's `#`, a list marker or
  emphasis (`planTitle` in `client/tasks/data/index.ts`). Claude's ExitPlanMode and Codex's plan
  approval both carry the plan in `input.plan`, with `metadata.planText` as the fallback. Never show
  the request's fixed description ("Review the proposed plan…") in place of the plan's title.
- "View plan" (`查看计划`) ends the title's row: `FileText` 13 and the `sm` label in weight 500,
  muted, `foreground` on hover, with no outline. On cards it has no hover fill; in details it uses the shared fill. It is a link to read the plan, not an
  answer, so it never joins the answer row or takes an answer's look. It does not shrink; the
  title gives up width first. Touch layouts widen its target with `hitSlop`, so the row does not
  get taller.
- "View plan" opens the whole plan as Markdown in the host's `Modal`, titled "Plan". The plan's
  own first heading already repeats the title, so the dialog does not. On the card, the dialog
  mounts outside the card's pressable, and the button stops its press, so neither selects the card.
  The dialog belongs to the request it opened on: an answered plan or a newer one closes it.
- The details' request block uses the same row: the request's icon, its kind, then "View plan". A
  plan's title sits in the summary box as text in weight 500. Commands and files keep the code
  face.
- In phone and tablet details, a question keeps one `sunk` request card: the question text sits
  directly in it, followed by the elapsed time at the left and a single "View questions" action
  at the right. The action opens the existing question dialog; the details do not repeat the
  inline answer form. Desktop details also show question text directly inside the request card,
  while keeping their existing quick answers and question-dialog action. Board cards and other
  request kinds keep their existing actions and layout. On touch, if no question-dialog action is
  available, retain the existing request UI.
- Changes to this row must still pass the Yoga layout case in
  `test/unit/tasks-card-action-layout.test.ts`: "View plan" keeps its whole label inside the phone
  card, the desktop card and the details at 240 to 387 pt and text scale 1 to 1.8, in Chinese and
  English.

### Lanes

- Widths follow the lane width presets in [tasks-board.md](tasks-board.md) (`LANE_SIZES`), with 8 between lanes and 12 at
  the board's edges (`LANES`). On touch the gap between lanes is itself a target.
- A lane is a panel of radius 5 on the lane fill. Its header is 40 high, padded 14 left and 8
  right: the status icon (14), the name (`laneTitle`, weight 500), a muted rolling count, and a
  24 collapse button (radius 6, `FoldHorizontal`). A history lane names its time range at `sm`.
  While loading, the count is a 14 × 10 `surface2` bar.
- A collapsed lane is a 40 strip: the status icon, the name set vertically (Chinese stacked
  upright, Latin turned 90° with 1 of letter spacing) and the count. The strip and the header's
  collapse button keep their fill and follow [Lift](#lift).
- Cards are 12 apart. Loading draws three breathing skeleton cards (radius 6, `surface2` bars).
- An empty lane draws `BoardEmptyState`: a dashed hairline box, radius 8, padded 28 × 20 (16 when
  narrow), a 20 muted icon, the title at weight 600 and a centred `sm` hint; a phone adds a 36
  Clear filters pill. A filter-hidden count sits under the cards as a `ListFilter` note in `sm`.
- Load more is a 26 pill (36 on a phone) with a hairline border and the card's rest fill. Its shadow follows [Lift](#lift).

### Toolbars

| Toolbar | Height | Targets | Contents |
| --- | --- | --- | --- |
| Desktop (`DesktopToolbar`, `DesktopFilterBar`) | 48, then a wrapping filter bar of at least 44 | 28 | search 320 wide (radius 6, 13 icon), the centred total at base weight 600, round switches; filter menu buttons and chips of radius 6 |
| Tablet (`TabletToolbar`) | 40 | 32 | see [tasks-board.md](tasks-board.md); icon buttons are circular, with no selected fill for two-state icons and `surface1` for expanded menus |
| Phone header (`phone-board.tsx`) | at least 52 | round buttons | the total at lg weight 600, a 28 sort pill, then Search, Subtasks, Archived, Filters |

- Board toolbar actions and detail header menu/close buttons share `TASK_TOOLBAR_METRICS`
  (`client/tasks/toolbar-metrics.ts`). Desktop actions use 16 pt icons in 28 pt targets;
  both grow through `taskControlHeight` with the host interface size. Touch uses fixed 18 pt
  icons in 32 pt targets, with only targets growing through `taskControlHeight`. Keep adjacent
  detail header controls in one group with the tablet toolbar's 0 pt extra gap; target padding
  separates the glyphs. Do not assign larger, independent sizes to the detail header icons.
- The tablet toolbar's right-hand action group sits 6 pt closer to the board edge. All its
  buttons keep the same spacing and full touch targets. With a 32 pt target the sidebar's
  16 pt panel mark ends 14 pt from the board edge; targets grow with larger interface text.
- Search width is fixed at 320, independent of filter-label measurements, task counts and
  active filters. At board widths below `960 * max(1, scale)`, desktop and tablet show only
  the Search button; pressing it opens a separate row below the toolbar with autofocus,
  the search-mode switch and a Close button. The field shrinks only when that row cannot
  fit it, never grows beyond 320, and closing it preserves the query. The total and toolbar
  actions remain visible. Wider boards show the field inline; resizing preserves the query.
  Desktop `/` opens and focuses compact search; Escape closes its row without clearing it.
  Phones keep their existing Search button and expandable pill below the header.
- Wide desktop: the top row ends with Show groups with no tasks, then the sidebar
  switch. The filter bar's right side orders Collapse empty lanes, Subtasks, Archived, Lane
  width, Time range, then Sort. The filter buttons order Agent, Labels, Project, then Workspace,
  and the sidebar tabs, filter sheet and card filter menu use that same order. Agent, Project
  and Workspace menus also offer the empty-groups switch at their foot; Labels does not. When
  the filter bar folds into the header, keep
  Collapse empty lanes, Archived, Filters and the sidebar switch in that order; the filter
  panel owns the remaining choices. If the header's measured action slot cannot fit, fold its
  view actions into View while keeping Filters separately reachable.
- Tablet: keep at most three buttons on the right. From `680 * max(1, scale)` they are Filters,
  View and Sidebar; below that they are Subtasks, Filters and View. The View menu orders
  Collapse empty lanes, Subtasks, Archived and Sidebar after its layout choices; empty groups
  belongs only in the filter panel. The menu starts at 220 wide and follows the menu width
  calculation below, with 44 pt rows and in-panel
  drill-down. Search follows the fixed-width and separate-row rules above.
  From `1000 * max(1, scale)`, Filters and View show labels
  together. If the noncompact action slot cannot fit Filters beside View, View includes Filters.
- Tablet filter counts and the Subtasks switch's hidden-card count use `CornerBadge`: bottom
  right, `foregroundMuted` fill, `surface0` text and 1 pt ring, at least 12 high, 8/10 weight-600
  tabular text; nothing at zero and `99+` above 99. Subtasks counts only cards in Needs input,
  Running and Review excluded by hiding subtasks under the other current filters; Done and
  Archived do not contribute. This badge appears only while subtasks are hidden, including on
  the phone and desktop switches. The phone/desktop Filters badge retains its accent treatment.
- The numbered filter circle uses one count on the phone More button, the tablet Filters button
  (or View, when Filters is folded into it) and the desktop sheet's Filters button.
  `activeFilterCount` adds one for each selected workspace, agent and label, and one when the
  search is not empty. Switching the time range does not show the circle. The subtask switch,
  archived lane, empty groups, lane width and sort already show their own state and do not add
  to it. Zero draws nothing.
- Across phone, Pad, web and desktop, toolbar action icons that already distinguish two states
  by their glyph, slash or panel mark never add a persistent selected fill. This includes
  Subtasks, Archived, the details sidebar, empty-lane folding and search scope. Keep the
  same resting background in both states, accessibility selected/checked state, hidden-card
  badges and normal hover/press feedback. Badge rings and slash cutouts match the resting
  surface. Menu expansion, menu selections and segmented controls retain their own treatment.
- Round buttons (`RoundButton`) are a 36 circle in a 44 target with a hairline, an accent border
  when active, and a badge at least 20 high on the accent with a 2 pt `surface0` ring. The persistent Subtasks and Archived switches use the icon-only selection treatment above.
- Desktop toolbar icon buttons with `quietOutline` are circular with a transparent hairline at
  rest; hover and press use the shared fill while retaining the transparent outline.
- An on/off switch in a toolbar is a round button whose icon tells the state; Archived is struck
  through while the lane is hidden. Segmented controls (`Segments`) are 28 high on the desktop
  (radius 6, inner 4), 32 and fully round on a phone, the chosen cell on `surface2`.
- The phone's search is a 36 pill under the header; the lane switcher is a segmented bar on the
  lane fill whose chosen cell is raised as a card (card fill, border and shadow, weight 600), with
  the needs-input count in the warning colour.

### Menus and sheets

- Toolbar dropdown widths share `menuWidth(base, scale, available)` in
  `client/tasks/board/menu-model.ts`: `min(round(base * max(1, scale)), available)`.
  `scale` is the host interface font size divided by 14. Smaller text keeps the authored
  width and its breathing room; larger text grows the panel. Desktop dropdowns reserve
  8 pt at each window edge (`available = window.width - 16`); the tablet View panel reserves
  12 pt on each side of its board (`available = board.width - 24`). Do not estimate width
  from character counts or choose different widths for Chinese and English.

  | Dropdown | Base width (pt) | Content allowance |
  | --- | --- | --- |
  | More actions | 200 maximum, fitted to content on web | Action labels and shortcuts; fitted rows retain `round(32 * max(1, scale))` after the label |
  | Agent | 240 | Provider mark, name, count and selection check |
  | Label | 200 | Tag mark, name, count and check |
  | Project | 280 | Project name and folded path, count and check; `PROJECT_PATH_COLUMNS` uses this same base width |
  | Workspace | 260 | Project heading, workspace names, counts and checks |
  | Lane width | 180 | Width mark, translated name and check |
  | Sort fields | 220 | Field icon, translated name, active direction and submenu chevron |
  | Sort directions | 190 | Direction icon, translated direction and check |
  | Selected-filter group | 280 | Selected values, optional kind hints, checks and Clear filters |
  | Tablet View and its drill-down pages | 220 | Translated actions and layout choices in one touch panel |

  Keep the existing row gutters (6 pt), horizontal padding (8 pt) and column gaps (8 pt). Phone card-menu, sort and filter-switch rows also use an 8 pt icon-to-label gap.
  Ordinary dropdowns use the full calculated width instead of hugging short labels; long
  labels keep their existing one-line ellipsis and cannot displace counts, checks or
  chevrons. Project and workspace search fields share their panel width. Verify both
  supported languages (`en`, `zh`) at UI sizes 14 and 21, and narrow windows; switching
  language must not change padding, hide actions or break submenu placement.
- `CascadeMenu` (`board/menu.tsx`, `MENU`): menu chrome, radius 12, rows 32 (44 with a detail
  line) of radius 6 with 16 icons, at most 420 tall, 8 from the screen's edge. A submenu opens
  after 150 ms of hover or on a click, aligned to its row's top and overlapping the parent by 4,
  toward the side with room. Arrow keys, Enter and Escape work; a press outside closes it. Danger
  rows take the danger colour; a check is the accent.
- Menu shortcut hints share `MenuRow` in `client/tasks/board/menu.tsx`, including More actions,
  card context menus and their submenus. On web, use `TASK_MONO`, `F.sm`, `foregroundMuted`
  and `letterSpacing: 2` (2 pt) so modifier symbols and keys such as `⌥R` have breathing room.
  Display letters in uppercase and Enter as `↵`; keep shortcut values and key handling unchanged.
  Native menus omit shortcut hints.
- On touch every row is at least 44 and submenus become a drill-down in the same panel, with a
  `›` hint and a Back row (`touchSections`).
- A host `Modal`'s card sizes to its content only through `Modal.Content`'s own scroll, the
  default (`scrollable`). `scrollable={false}` tells the host to pin the desktop card at
  `height: 85%` (`packages/app/src/plugins/react-native/modal.tsx`), so a dialog with one row
  floats in a mostly empty panel. Keep the host scroll and put an action row after the content:
  the plugin `Modal` exposes no footer of its own.
- The card menu opens at the pointer on the web, flipping at the edges. A tablet long press opens
  a popover at the touch point with its submenus flattened and rows at least 44 high. Its width is
  `menuWidth(240, scale, window.width - 16)`, with 8 pt at each screen edge. A phone long press
  opens the host `Modal` titled with the card, with flattened submenus and 18 pt icons.
- The filter sheet opens in the host `Modal` on phones and narrow web boards. Tablets use a toolbar
  popover with width `menuWidth(320, scale, board.width - 24)` and height `max(0, board.height - 18)`,
  leaving room around the popover while using the available board height. Phone sections and the
  footer start on the sheet's 16 pt content line (`SHEET_EDGE`), as do the tablet popover and
  narrow desktop panel. Sections have muted `sm` titles. Chips are 32 high (radius 4,
  accent border and `accentSoft` when on), toggle rows 48, sort rows 44, and the footer pins Reset
  (a `surface2` pill) and an accent Show pill, both 44.
- Section titles, switch rows and sort rows light up on hover and press as a rounded rectangle:
  the fill bleeds 8 pt past the content edge on each side, padded 8 back, radius 6
  (`radiusV2.block`). A fold's clip widens by the same 8 so the rows inside keep their corners.
- On iOS and Android a section folds through a Fabric layout transaction configured in the press,
  before the state update (180 ms open, 140 ms close, ease-out), with the content's fade on the
  native driver; JS writes no height per frame. Web keeps the measured height animation.
- While the desktop/tablet filter panel is open, its controls update immediately and lane
  rendering waits 180 ms (`SWITCH_MS + 40`) so the switch's 140 ms slide can finish. Closing the
  panel releases the latest lane state immediately; preferences still save on the control change.

### Details

- Clicking or tapping a board card selects it and opens its details whenever the sidebar is
  hidden, including after the user explicitly hid it or when the same card is selected again.
  Keep an already-visible sidebar in its current form. A hidden sidebar opens temporarily as a
  floating panel, or as a bottom sheet in sheet mode, without changing the remembered open
  preference. The sidebar switch, Escape or a click/tap on the lanes' blank space dismisses the
  temporary panel; selecting a card opens it again (`DesktopBoard.showCard`, reconciled with
  `0ceb077a` on 2026-11-06).
- Space explicitly previews the focused or selected card and also opens a hidden sidebar;
  pressing Space again on that card clears the preview. Moving keyboard focus alone does not
  change the details. Open tab remains a separate action.
- The sidebar (`sidebar-model.ts`) is inline from 1020, floating below 996 down to 784 and a bottom
  sheet below 760; between those pairs it keeps its current form. Inline it is 380 wide (260 to
  520, a double click restores 380). Inline, the slot and surface open over
  240 and close over 180 with an 8 pt slide and opacity change. Cards keep a fixed width during
  the transition; reversing continues from the current progress. Closing disables input and
  hides the subtree from assistive technology immediately, then unmounts after the animation.
  Reduced motion snaps. On web, floating changes only the sidebar's positioning: keep the
  desktop surface, insets, shadow and resize handle, without a rounded outer frame or lane-fill
  background. Its surface aligns vertically with the inline sidebar. The iPad floating panel
  is 340 (320 to 480) with a 24 grab strip.
- The inline surface uses `surface0`, with a left shadow cast over the lanes:
  `-8px 0px 16px -8px`, black at 20% light / 50% dark. Floating uses the same shadow.
  It sits 12 from the right edge, padded 10 left and 4 right on web so the cards end 16 from the
  board edge, aligned with the toolbar; native uses 14 left and 2 right, making both card
  insets 14 when the outer margin is included. Top/bottom padding is 4/12.
- Web inline and floating sidebars share `SidebarColumn` and its resize handle, including the
  temporary floating panel opened by clicking a card while the sidebar is hidden. The resize
  target is 8 wide inside the surface's left edge, inset 4 at the top and 12 at the bottom.
  A muted 3 × 40 grabber (radius 2) shows at opacity 0.5 while the surface is hovered or dragged;
  the 1 px line shows after 100 ms of handle hover and follows the pointer. Drag changes the
  panel width, keeps lane widths stable and updates the lanes' visible area. Release remembers
  the width without changing the sidebar's remembered open preference; double click restores
  380. Keep this handle available after dismissing and reopening the same card's details.
- The board sheet has a 58% half detent; full height leaves 8 of the lanes showing; the host
  sheet's top corners (16) and handle (`SHEET_HANDLE`), no border. Its bottom pad is 4. On Android that pad is the window's system bottom
  inset (navigation or gesture bar) when the inset is larger, read from the safe-area module.
  iOS, including iPad, stays at 4.
- On a phone or tablet sheet, on iOS and Android, place the vertical scroll indicator outside the cards.
  Keep the cards' existing width and alignment; moving the indicator must not narrow the cards or
  add space between them and the sheet edge. Check the placement while scrolling.

| Metric (`DETAIL_CARD`, `TOUCH_CARD`) | Pointer | Touch |
| --- | --- | --- |
| Row, heading, button | 32 | 44 |
| List row | 30 | 44 |
| Icon | 16 | 18 |
| Chip | 22 | 28 |
| Header menu/close target (`TASK_TOOLBAR_METRICS`) | 28 | 32 |

- A detail card is the card fill with a hairline border, radius 12, the rest shadow, 8 between
  cards and 12 × 6 inside. The header is padded 12: the status row (icon 14, the status, card menu, close),
  the title at base weight 600, chips and labels, and the actions 12 below. Open tab leads on the
  desktop and comes last on touch.
- A title longer than five lines folds under the same fade and "Show all · N lines" row as the
  message bodies below it, and opens folded. The fold measures the laid-out title, so a title that
  fits stays whole and a narrow column folds sooner; the title's line height is the scaled base step.
- The detail menu and close icon buttons keep their circular targets; hover and press use a
  centered circle of diameter `round(icon size × 1.7)`. Web keeps the transparent hairline.
- Hero blocks (the running turn, a permission request, an error, the last turn's summary) are
  `sunk` boxes of radius 10 with a 1 pt border; an error box is the danger at 6% with a border at
  28%. Values are 2xl in the turn hero and lg in summary tiles.
- Sections are divided by a hairline inset 12; a heading is a radius-6 row whose chevron turns −90°
  when closed and whose muted text turns `foreground` on hover. A message heading ends with the
  message's own time, and its tip gives the full timestamp. Its Translate and Copy buttons share
  a 32 pt target, a 14 pt icon and a centered circular hover and press fill sized to
  `round(icon size × 1.7)` (24 pt). Mix the fill against the actual card surface, including
  in dark themes, and keep the larger target independent of the visible fill. Apply this rule
  to all three message headings and preserve each action's tooltip and behaviour.
- Message bodies sit in a `sunk` box of radius 8 and fold after 4 lines or 240 characters under a
  fade; while the timeline is read they breathe as a skeleton instead of saying Loading.
- While a visible, open agent is running, assistant-message events and subscription recovery
  refresh the latest reply at most once per 1500 ms (`useLiveReplyCount`, `LIVE_READ_MS`). A
  changed ready reply flashes its box once using the shared [motion](#motion); the first read,
  loading skeleton, unchanged text and switching cards do not trigger a new flash. Closed
  agents keep explicit Load because reading their timeline resumes them.
- File links in the first prompt, latest sent message and latest reply open through
  `onRevealPath` / `revealPathRpc`, resolving relative paths from the task's `cwd` on the daemon's
  machine. Files open in their default app and folders in the file manager; errors show a toast.
  These links do not copy the path. Explicit message Copy actions remain separate.
- Charts: the context bar is 6 high (radius 3) with ticks at 75% and 90%; the token bar is 8-high
  segments 2 apart (cached accent 32%, input accent, output foreground 45%). On touch their tips
  show on tap and hide after 3 s.
- With no card chosen, the sidebar shows stat cells (at least 56, 64 on touch, radius 8, the count
  at xl; needs input with a warning border and count) and the group card: round 28 segments (36 on
  touch) over group rows of 36 (44), radius 6, `surface2` when on.
- A phone's details sheet has a 32 pt stepper whose chevrons sit on the content line (inset 7 pt
  for 36 pt targets around 18 pt icons) and an action bar on the content line over a hairline; the
  question sheet's task pager shares the same 32 pt row.

### Host sidebar counts

The host's Tasks entry (`sidebar-entry.tsx`) counts Needs input, Running and Review using the
board's remembered filters for that host and this device's Subtasks preference, including
provider subagent cards. Its counts match the filtered lane headers. Search reads already-loaded
first prompts and follows their updates; the entry does not load timelines just to count.
Keep counts hidden until their required lists are ready, and honour the configured count mode.

The count opens the hidden task dialog (`board/hidden-count.tsx`), which sizes to its content
(see [Menus and sheets](#menus-and-sheets)) and ends with "Clear filters". That action has to
reach a board that is already open, and an open screen keeps the params it was opened with.
Cleared params encode to `{}`, which the board reads as "no route" and ignores, so `openScreen`
alone leaves the board untouched. The sidebar remembers the cleared params for the next open and
bumps `requestBoardClear(hostId)` (`board/params.ts`), which the board subscribes to
(`subscribeBoardParams`) and applies once with its own `clearedParams`, leaving the Subtasks
preference alone; the route is opened only when the board is not the current screen.

### Status marks

`StatusIcon` (`cards/status-icon.tsx`) draws the same marks in lane headers, cards, the phone's
lane switcher, the sidebar entry and subtask rows:

| State | Mark |
| --- | --- |
| Running | a 1.5 ring, track 30%, a 90° head at 90%, a 6 centre dot; 900 ms a turn on one shared clock |
| Needs input | a hollow amber ring |
| Unread | a 6 green dot |
| Failed | an 8 danger dot |
| Done | a green `CircleCheck` |
| Stopped from the board | a muted square, 0.75 of the mark |
| Archived | a muted `Archive` |

- The mark is 12 in a 16 box, ×0.75 below 16, and 12 plus half the extra above it.
- `SpinnerRing` is the running ring without its dot, for working buttons.
- `ContextRing` draws from tinted sprites (14 on cards, 12 in subtask rows): muted, warning from
  70% on cards (75% in subtask rows), danger above 90%.
- `RollingCount` rolls a changed number 6 pt over 300 ms, up when it grows and down when it
  shrinks; `RollingTotal` rolls only on the web.

## Hover tips

On a web pointer layout a control names its action in a tip: the board toolbar, the details
sidebar's stat cells, group segments and group rows, and every button and row action in the
details. Mark the control with `tipProps(text)` (`client/tasks/cards/card-hints.tsx`); the
board's single `BoardTips` layer, drawn last in the board, reads it, so a sidebar scroller never
clips a tip. A card's own pills and marks keep `hintProps` and the card's `CardHints` layer;
the two never answer each other's marks.

- A tip opens after the pointer rests 400 ms (`HINT_DELAY_MS`), in the card hints' chrome and
  entrance (`panelChrome`, a 140 ms fade with a 4 pt drift, none under reduced motion).
- It sits below the control, or above it when the board's bottom leaves no room for one line.
  In the board's left half it starts at the control's left edge, otherwise it ends at its right.
- A press, a wheel or any scroll inside the board closes it; the same control shows it again
  only once the pointer has left it. A control whose menu is open shows no tip.
- The tip text is the action, with the shortcut in brackets (`Search (/)`); a button folded to
  its icon names what the label said. A text button may repeat its label.
- Touch and native draw no tips and carry no tip markup. A tip never replaces the control's
  accessibility label.

## Switches

A control with `accessibilityRole="switch"` (the settings `Toggle`, the filter bar's round
switches, the filter sheet's rows) also toggles with Space on the web. React Native Web gives
Space only to button roles, so every such control spreads `useSwitchSpace(onPress)`
(`client/ui/use-switch-space.ts`): a plain Space prevents the page from scrolling on keydown
and toggles once on keyup; repeats, modified or composing keys and a blur in between do
nothing, and Enter stays with RNW's own press. `SwitchTrack` slides its knob in 140 ms and
snaps when the system asks for reduced motion.

## Settings

The settings page (`client/settings-page.tsx`, `client/settings-controls.tsx`) is one screen
with a Chat and a Tasks tab.

| Control | Rule |
| --- | --- |
| `Toggle` | the 40 × 24 `SwitchTrack` with an 18 knob, a 10 hit slop; see [Switches](#switches) |
| `Segmented` | a `surface2` track padded 2, radius 6, 28 high (32 on touch, equal widths); the chosen segment on `surface0` with a border, weight 500 |
| Select | Every settings dropdown builds on `client/settings-select.tsx`: `SelectTrigger`, `selectMenuSurface` and `SelectOption`. Closed: a bordered button (radius `radiusV2.block`, 36 high, 44 on touch, `surface0`, `surface2` hovered or pressed) with an optional logo, the value in weight 500, and the host Lucide `ChevronDown` at 14 in `foregroundMuted` (`SELECT_CHEVRON`), pushed to the far end and turned to `ChevronUp` while open; the border turns `accent` while open. It shrinks beside neighbours and truncates the value. Do not draw a chevron by hand: the host Lucide icon carries the host's 1.5 stroke. The menu card is `surface0`, radius `radiusV2.overlay` (12), a hairline border and a `0 8 32` shadow at 12% (50% dark). Rows are 32 high (44 on touch), inset 6, padded 8, radius `radiusV2.block`, logo and name 8 apart, `accessibilityRole="radio"`; the chosen row takes `surface2` and weight 500, the others are muted and take `surface2` on hover or press. There is no check mark and no accent text; an optional trailing detail (a language code) sits at the far end in 11 mono `foregroundMuted` |
| Choice menu | `ChoiceMenuSelect` (`client/settings-choice-menu.tsx`), a select for a short list. Open: the menu is anchored 4 below the button (above it when there is no room), at least 220 wide, padded 6 top and bottom. A press outside, Escape (web, via a manual popover) or the system back (a transparent native `Modal`) closes it. Use it for every short list choice on the settings page instead of a host `Modal` |
| Language select | `SearchableLanguageSelect` (`client/translation/language-picker.tsx`), the translation target language: a select at least 168 wide whose menu adds a search box over the list. On the web the menu is a fixed popover beside the control, at least 280 wide, padded 8 top and bottom (`placeLanguageMenu`); the search box and rows share the choice menu's 6 side inset, and each row trails its language code (`auto` for following the interface language). Native opens the list in a host `Modal` |
| Automatic title model | Provider, Model and Thinking level are choice menus. Provider rows draw the 20pt `ProviderLogo` (monochrome marks in `foreground`) and the host's own provider label from `tasks.title-models` (`providerLabels`, the same names as the Agent versions list, so a custom provider reads "Codex (NewAPI)"), falling back to the brand name; Cursor sorts last with its warning. Model and Thinking level rows have no logo; the model refresh button stays to the left of the menu |
| File open | a choice menu (`client/settings-file-open.tsx`). Closed, it shows the current editor's 20pt colour logo, its name and a chevron. The menu lists System app plus the editors this host can launch (`file.editors`, the same lookup that opens a file). While that scan has not returned, the menu offers System app and the saved choice; if the scan fails, every supported editor is listed. Logos are the colour rasters `editor:*`: each editor's own macOS app icon, taken from its official app bundle, at 60px (`assets/editor-marks`, `node scripts/build-editor-marks.mjs`), not the monochrome tool marks. The list keeps fifteen common editors; Windsurf is listed as Devin (Windsurf), its current name |
| `PlainButton` | at least 32 high, 1 pt border, radius 6, 13 weight 500 muted; `surface2` pressed, 0.4 opacity disabled |
| Section | a muted 13 weight-500 title over a `surface1` card of radius 8, bordered on the desktop, a grouped list on touch |
| Setting row | at least 44 on touch, padded 11, rules inset 16; padded 14 × 16 on the desktop, its control wrapping under the text when narrow; 0.45 opacity disabled |

- From 960 wide the page has two columns: the preview takes 44% (380 to 640) and stays in view on
  the web. The preview card has a `surface1` header with a Desktop / Mobile control; Mobile draws a
  390-wide phone frame of radius 16.
- On touch the tab, both previews and the section cards share one edge, 12 from the screen, the
  same inset as the phone board's cards. The host column already pads 16, so the page pulls
  outward by 4. Desktop adds none.
- Accent swatches are 22 in 44 targets. Tasks field chips are pills at least 28 high (34 compact),
  with the accent border and a 10% (20% dark) accent fill when on.
- Resetting asks twice: Reset needs a second press within 4 s and its note turns warning while
  armed; the Tasks Restore asks again in place with Cancel.

## Device board preferences

Show subtasks, Show archived lane, Show groups with no tasks, and Lane width are
preferences of the current device. Boards, filter sheets, and the Tasks settings page share
one local record; another device connected to the same daemon keeps its own values.
Web and Electron persist it in localStorage; iOS and Android use the host-linked AsyncStorage
module. Read the persisted record before mounting the board. On first migration only, seed it
from the old host settings; later host updates never override it. Keep the old host fields
unchanged when saving unrelated shared settings. Restore defaults resets the four local
preferences too. A failed local write reports an error and rolls back its value rather than
claiming it was saved.
