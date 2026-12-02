# Wallet phone UI design brief

This brief states the look and the behaviour of the phone layout of the wallet
web application (`apps/wallet`). It is the design system of every view of that
layout: where a view and this brief differ, the view changes. Component names
are the export names in the code (`apps/wallet/src/components/ui/primitives.tsx`
unless an entry says otherwise); token names are those of `apps/wallet/src/theme`.
Tasks cite the brief by section number, for example "section 6.12" or
"section 9.2". Paths below are relative to `apps/wallet` unless written in full.

Units are points at 1x: 1 pt = 1 CSS pixel. `W` is the width of the phone
column (section 1.1). Every number in the brief is a design value; a builder
uses it as written and never derives a different one.

The look in one sentence: a dark, quiet wallet in which the balance, the
tokens and the next action are the only loud things on the screen, and every
action sits within reach of the thumb.

## 1. Scope, frame and metrics

The design applies to the phone layout of the wallet web app, on both phone
systems, with one look. The component base is the Konsta library wherever a
component's shape can be reached through Konsta's properties and classes; every
other component is own markup (each entry of section 6 names its base). Device
detection governs behaviour only: safe areas, the keyboard, and the share and
install paths. It never changes the look. The design is drawn in the dark
scheme; the Appearance choice keeps System, Light and Dark, and the theme
delivers complete light values (section 10). A wide layout for
larger screens is a separate piece of work; until it lands, the phone column is
centred at 480 CSS pixels on wider viewports.

Logos, illustrations, icons and all wording are the wallet's own. Icons come
from the wallet's icon set: the `SvgIcon` component over
`apps/wallet/public/ui_icons`, with lucide-react for a glyph the set does not
have. Artwork fills only the named slots of section 6.58; visible strings come
only from the wallet's copy (section 8).

### 1.1 Frame and safe areas

| Item | Value | Rule |
|---|---|---|
| Design frame | 375 x 812 | Every layout rule is written against a variable width W. |
| Status bar area | 44 | `env(safe-area-inset-top)`; falls back to 0 in a browser tab; 44 is never hard-coded. |
| Bottom safe area | 34 | `env(safe-area-inset-bottom)`; falls back to 0; the tab bar, pinned actions and sheets pad by it. |
| Side margin | 16 | Page content, cards, buttons: left 16, right 16. Card width = W − 32. |
| Column, W 320–430 | fluid, content W − 32 | Nothing is fixed-width; tiles, rows and buttons stretch. |
| Column, W 431–480 | fluid to 480 | Same rules; content W − 32. |
| Column, W > 480 | 480 wide, centred | The area outside the column is `surface.base`; the tab bar, sheets, toasts and pinned bars are 480 wide and centred too. |
| Column, W < 320 | not supported | The layout at 320 rules; horizontal scroll is a render-check defect. |
| Keyboard | `visualViewport` height | The pinned action area rides 8 above the keyboard top (section 4.3). |

### 1.2 Spacing scale (4-pt grid)

| Token | Value | Use |
|---|---|---|
| space-2 | 2 | change chip inner vertical, indicator stroke |
| space-4 | 4 | label-to-value inside a row, badge offset |
| space-8 | 8 | gap between cards, tiles, a button pair, chips |
| space-12 | 12 | logo-to-text in rows, inner card gap, destructive pair gap |
| space-16 | 16 | side margin, card padding, sheet content inset |
| space-20 | 20 | gap between a hero block and the next block |
| space-24 | 24 | gap between sections, title to body on status pages |
| space-32 | 32 | gap above the hero amount, top of empty states |
| space-40 | 40 | icon block to title on status and onboarding pages |

Rule: no other spacing value is used. A gap that would fall between steps
(10, 14, 18) takes the nearest step; radii follow section 1.3.

### 1.3 Radius scale

| Token | Value | Use |
|---|---|---|
| radius-4 | 4 | skeleton text bars |
| radius-8 | 8 | QR module frame inner, small badges |
| radius-10 | 10 | search field, page-sheet top corners |
| radius-12 | 12 | facts-card row groups in sheets, PIN cells, keypad keys |
| radius-14 | 14 | action tiles, text fields, PIN field, paste-pill container |
| radius-16 | 16 | cards, row cards, grouped list cards, toasts, bottom-sheet top corners, dialogs, QR card |
| radius-full | 9999 | buttons (pill), chips, avatars, discs, switches, address pill |

Rule: no other radius is used; a radius of 24 has no use in this design.

### 1.4 Size scale

| Token | Value | Use |
|---|---|---|
| icon-16 | 16 | inline icons in chips, warning boxes, change chips |
| icon-20 | 20 | row trailing icons, header glyphs, settings row icons |
| icon-24 | 24 | tab icons (22 drawn in a 24 slot), action tile glyphs, header buttons |
| icon-32 | 32 | icon in a 56 disc |
| avatar-20 | 20 | Discover header avatar |
| avatar-32 | 32 | header avatar in pushed sheets, mini avatars in account rows |
| avatar-40 | 40 | home header avatar, contact and account row avatar |
| avatar-64 | 64 | profile card, account edit |
| logo-40 | 40 | logo in compact rows (activity, ranking, sheet choosers) |
| logo-48 | 48 | token logo in token row cards, swap fields, review |
| logo-64 | 64 | token detail head |
| badge-20 | 20, radius 6 | network badge on a 48 logo (bottom-right, flush, 2 ring in the row surface colour); 16 on a 40 logo |
| disc-40 | 40 | tinted icon disc in rows |
| disc-56 | 56 | tinted disc on status pages and option lists |
| disc-80 | 80 | hero disc on success, failure and empty pages |
| button-48 | 48 | primary, secondary, destructive buttons |
| button-36 | 36 | compact button inside rows and banners |
| icon-button-36 | 36 drawn, 44 hit | header icon buttons |
| field-56 | 56 | text field, amount field row, PIN field |
| search-36 | 36 drawn, 44 hit | search field |
| chip-32 | 32 drawn, 44 hit | chip and filter pill |
| segment-32 | 32 drawn, 44 hit | segmented range selector |
| tile-80 | (W − 32 − 24)/4 wide, 80 tall | action tile (79.75 at 375) |
| row-56 | 56 | grouped list row |
| row-card-72 | 72, pitch 80 | token, activity, account, contact row cards |
| band-56 | 56 | page-sheet header band; home header row (44 bar + 12) |
| nav-bar-44 | 44 | pushed-page header bar under the status area |
| tab-bar-52 | 52 + bottom safe area | tab bar |
| toast-56 | 56 | toast |
| key-54 | (W − 32 − 16)/3 wide, 54 tall | keypad key |
| switch | 51 x 31, knob 27 | switch |
| qr-200 | 200 x 200, quiet zone 12, centre slot 46 | QR card |
| pill-48 | 48 | address pill |
| hit-44 | 44 | minimum hit area of every control |

### 1.5 Separators and strokes

| Item | Value | Token |
|---|---|---|
| Row separator inside grouped cards | 1 pt in the page colour (`surface.raised`), inset 0 | `--color-surface-raised` |
| Separator on a page (between sections) | none; sections separate by space-24 | — |
| Hairline on sheets and menus | `0 0 0 1px` `border.subtle` | `--color-border-subtle` |
| Control boundary (radio, checkbox off, field unfocused where drawn) | 1.5 `border.strong` | `--color-border-strong` |
| Focus ring | 2 `action.primary`, offset 2 | `--color-action-primary` |
| Tab indicator | 59 x 2, `action.primary`, centred on the item, at the bar top | — |
| Borders as Tailwind `border*` utilities | forbidden; strokes are `box-shadow: inset 0 0 0 Npx` | — |

The focus-ring offset of 2 keeps the ring inside the 8 gaps between tiles.

## 2. Colour roles

The values below are the dark scheme, the scheme the render check pins; the
light values are in section 10.2. Every value goes through the wallet theme tokens
(`--color-<group>-<token>`); no colour literal exists outside `src/theme/**` and
`src/app/globals.css`. The contrast column gives the computed ratio of the role's
main pairs over composited backgrounds; every pair meets its rule: text 4.5:1
(large text included, so no size allowance is needed), icons, control edges,
focus rings and chart marks 3:1.

| Role | Where used | Value | Token | Main pairs (contrast) |
|---|---|---|---|---|
| sunken | tab bar, bottom sheets, wells inside cards, area behind page sheets, outside the 480 column | #0B0C10 | `surface.base` (Tailwind `pax-bg`) | primary 17.75, tertiary 6.39 |
| page | every page and page-sheet body | #111319 | `surface.raised` (Tailwind `pax-surface`) | primary 16.86, secondary 7.77, tertiary 6.07 |
| card | cards, row cards, tiles, header band, dialogs | #171A21 | `surface.card` | primary 15.81, tertiary 5.69, accent text 5.95 |
| control | secondary button, chips, search field, PIN field, paste pill, segment selection, popover, keypad keys | #1E222B | `surface.control`; `surface.overlay` takes the same value #1E222B | primary 14.46, tertiary 5.21 |
| pressed | pressed state of card, row, tile, control, key | #282C34 | new `surface.pressed` (Tailwind new `pax-pressed`) | primary 12.71, tertiary 4.58, danger 4.62 |
| header glass | home header band and pushed headers once content scrolls under | rgba(23,26,33,0.88) + blur 20 | `overlay.glass` | primary on composite 15.97 |
| tab-bar glass | tab bar | rgba(11,12,16,0.92) + blur 20 | `overlay.nav` | tertiary icon 6.36, accent 5.29 |
| scrim | behind bottom sheets and dialogs | rgba(11,12,16,0.72) | `overlay.scrim` | — |
| text strong | hero amounts, titles | #FFFFFF | `text.strong` | 18.57 on page |
| text primary | body, row names, values | #F2F4F8 | `text.primary` | 12.71 worst (pressed) |
| text secondary | row subs, section labels, helper lines | #A0A8B8 | `text.secondary` | 5.86 worst |
| text tertiary | placeholders, timestamps, inactive tab icons, switch-off track | #8A94A6 | `text.tertiary` | 4.58 worst (pressed) |
| text disabled | disabled labels only (exempt from the text rule) | #5C6475 | `text.disabled` | 3.13 on page, exempt |
| accent fill | primary button, toast, switch on, tab indicator and active icon, selected radio | #4F7DFF | `action.primary` | on-accent 5.31; 4.33 against control (≥ 3) |
| on accent | label on accent and status fills | #0B0C10 | `action.on-primary` | 5.31 on accent, 6.46 on danger |
| accent text | links, text buttons, "Max", selected chip label, tile icons | #6B92FF | new `action.text` → `--color-action-text` (Tailwind `text-pax-accent`) | 4.79 worst (pressed) |
| accent soft | selected chip fill, accent wells | rgba(79,125,255,0.14) | `action.primary-muted` | accent text 4.54 worst (over control) |
| success | positive change text, success disc | #2FD27D | `status.success` | 7.09 worst |
| success soft | change chip fill (up), success disc fill | rgba(47,210,125,0.14) | `--color-status-success-muted`, from new palette field `statusSoft.success` | 6.75 worst |
| danger | negative change, errors, destructive text, destructive fill | #FF5C5C | `status.danger` | 4.62 worst |
| danger soft | change chip fill (down), error box, failed disc | rgba(255,92,92,0.14) | `--color-status-danger-muted`, from `statusSoft.danger` | 4.83 worst |
| warning | warning box text and icon, pending | #F5B544 | `status.warning` | 7.72 worst |
| warning soft | warning box fill, pending disc | rgba(245,181,68,0.14) | `--color-status-warning-muted`, from `statusSoft.warning` | 7.2 worst |
| info | info box icon | #63B3ED | `status.info` | 6.13 worst |
| info soft | info box fill | rgba(99,179,237,0.14) | `--color-status-info-muted`, from `statusSoft.info` | 5.96 worst |
| line subtle | sheet and menu hairline | rgba(255,255,255,0.08) | `border.subtle`, `border.separator` | decorative |
| line strong | control boundaries in the off state | rgba(255,255,255,0.40) | `border.strong` | 3.71 worst (≥ 3) |
| skeleton | skeleton blocks | rgba(255,255,255,0.04) / 0.06 | `overlay.shimmer`, `overlay.shimmer-strong` | — |
| QR | QR card | #FFFFFF / #000000 | new `--color-qr-light`, new `--color-qr-dark` (in `tokens.ts`, outside `ThemeColors`) | 21.0 |
| neutral pill | paste-pill label on primary | #F2F4F8 fill, #0B0C10 label | `text.primary` + `action.on-primary` | 17.75 |

Elevation order: sunken (tab bar, bottom sheet) < page < card = header band <
control < pressed. The steps are 1.05–1.09 apart in luminance; surfaces separate
by step, never by border.

## 3. Type ramp

Typeface: the wallet's system stack, `catalogue.ts` `sans` → `--font-sans`
(`-apple-system, SF Pro Text, …`). No web font is added. Amounts, balances, the
keypad and timers use `font-variant-numeric: tabular-nums`.

Allowed sizes: the render check's `typeScale` gains 17, 28 and 52, giving
`[8,9,10,11,12,13,14,15,16,17,18,20,22,24,28,30,32,42,45,52]`. No size outside
this set is used.

| Style | Size | Line height | Weight | Tracking | Case | Colour role | Where used |
|---|---|---|---|---|---|---|---|
| hero-amount | 52 | 60 | 700 | -0.5 | as is | text.strong | home balance, token price, send amount |
| swap-amount | 32 | 38 | 600 | 0 | as is | text.strong | swap field amounts; shrinks 32 → 24 → 20 by length (> 8, > 11 characters) |
| title-1 | 28 | 34 | 700 | 0 | sentence | text.strong | onboarding titles, large page titles |
| title-2 | 24 | 30 | 700 | 0 | sentence | text.strong | status page titles (success, failure, all done) |
| title-3 | 22 | 28 | 700 | 0 | sentence | text.strong | section titles on pages, bottom-sheet titles, confirmation titles |
| headline | 20 | 25 | 600 | 0 | as is | text.strong / status | change amount, underline tab labels |
| form-heading | 20 | 25 | 700 | 0 | sentence | text.strong | heading inside sheet forms |
| converted | 22 | 28 | 400 | 0 | as is | text.secondary | fiat line under an entered amount |
| nav-title | 17 | 22 | 600 | 0 | title | text.strong | page header and sheet header titles |
| body | 17 | 22 | 400 | 0 | sentence | text.primary | paragraphs, field values |
| body-strong | 17 | 22 | 600 | 0 | as is | text.primary | row names, row values, section labels (secondary colour) |
| button | 17 | 22 | 600 | 0 | sentence | on-primary / primary | all 48 buttons |
| callout | 16 | 21 | 400 | 0 | sentence | text.secondary | explanation text on sheets, banner body |
| row-sub | 15 | 20 | 400 | 0 | as is | text.secondary | row second line, helper line, field label |
| row-sub-strong | 15 | 20 | 600 | 0 | as is | text.primary | compact values, chip labels |
| caption | 14 | 18 | 500 | 0 | sentence | text.primary | action tile labels |
| footnote | 14 | 18 | 400 | 0 | sentence | text.tertiary | disclaimers, timestamps, error lines |
| eyebrow | 14 | 18 | 600 | 0.06em | upper | text.secondary | group labels above grouped cards |
| chip-label | 16 | 20 | 600 | 0 | as is | on-primary | filled change chip (token detail) |
| badge | 13 | 16 | 600 | 0 | as is | text.primary | count badges, "New" badges |
| micro | 12 | 16 | 500 | 0 | as is | text.tertiary | network badge text, chart axis, step count |
| keypad-digit | 28 | 34 | 400 | 0 | — | text.strong | keypad digits |
| pin-dot | 14 drawn dot | — | — | — | — | text.strong | PIN field dots |

Weights: 400 regular, 500 medium, 600 semibold, 700 bold. Line heights are fixed
values, never `normal`. Text never scales with width; long values truncate by
section 8.

## 4. Surfaces and elevation

| Surface | Fill | Radius | Position and size | Fixed or scrolls | Safe-area rule |
|---|---|---|---|---|---|
| Page | `surface.raised` | 0 | full column | content scrolls under the header and the tab bar | top pads 44 (status) + header; bottom pads the tab bar or the pinned area + 16 |
| Header band (tab root) | transparent at scroll 0; `overlay.glass` + blur 20 once scrollTop > 0 | 0 | 44 status + 56 row (avatar row 44–88 plus 12) = 100 | fixed | covers the top inset |
| Header bar (pushed page) | as the header band | 0 | 44 status + 44 bar = 88 | fixed | covers the top inset |
| Tab bar | `overlay.nav` + blur 20 | 0 | 52 + bottom inset; at 812: 86 | fixed; content passes under it | pads the bottom inset; covered by sheets |
| Card | `surface.card` | 16 | W − 32, padding 16 | scrolls | — |
| Control | `surface.control` | per component | — | — | — |
| Page sheet | `surface.raised` | 10 top corners | top at 54 (44 status + 10 peek); full height below | own scroll; header band fixed inside | bottom content pads the bottom inset; behind it: `surface.base`, and the page under it scaled to 0.94 with its top at 44, radius 10, fill `surface.control` peek strip y 44–54 inset 16 |
| Bottom sheet | `surface.base` | 16 top corners | content-height detent, max = viewport − 54; pinned to the bottom | content scrolls when it reaches max | pads bottom inset + 16 below the last control |
| Bottom-sheet grabber | `text.tertiary` at 0.5 opacity | full | 28 x 4, top 10, centred | fixed | — |
| Bottom-sheet header | sheet fill | — | 56 tall after the grabber area: title-3 centred or leading at 16; trailing close 44 hit | fixed | — |
| Scrim | `overlay.scrim` | — | full viewport | fixed | — |
| Dialog (alert) | `surface.card` | 16 | width min(W − 64, 320), centred, padding 24 | fixed | keeps 16 from the keyboard top |
| Toast | `action.primary` fill, `action.on-primary` text | 16 | W − 32 wide, 56 tall, bottom 16 above the tab bar, the pinned area or the bottom inset | fixed, above everything except dialogs | — |
| Popover menu | `surface.control` + hairline | 16 | 258 wide (max W − 32); rows 52; label 17 semibold at 24 inset; trailing icon 20 at 24 from the right; no dividers; scrim 0.4 | fixed, top = trigger bar bottom + 1, left 16 | stays 16 inside the column |
| Pinned bottom action area | page or sheet fill (no band) | — | buttons 48, bottom edge 16 above the bottom inset (y 762 at 812) | fixed | pads the bottom inset; rises with the keyboard (section 4.3) |
| Keypad | page fill; keys `surface.control`, pressed `surface.pressed` | 12 per key | 4 rows x 54 + 3 gaps of 8 = 240, inset 16, 8 column gap | fixed at the bottom | pads the bottom inset |

### 4.1 Detents

| Sheet kind | Detent | Rule |
|---|---|---|
| Bottom sheet, short content | content height | grabber area 24 + header 56 + content + 16 + bottom inset |
| Bottom sheet, list (token chooser, network chooser, contact picker) | large = viewport − 54 | content scrolls; the search field stays fixed under the header |
| Page sheet | full (top 54) | single detent; a drag down from the header band of more than 120 or faster than 800 pt/s dismisses |
| Bottom sheet drag | — | a drag down of more than 25 % of its height or faster than 800 pt/s dismisses; otherwise it springs back |

### 4.2 Stacking order (z)

page 0 < header 10 < tab bar 20 < pinned area 30 < page sheet 40 (+10 per
level; the scanner overlay of section 4.6 is 50) < bottom sheet 70 < popover 80
< dialog 90 < toast and status pill 100 < lock screen 110 < splash 120.
This ladder replaces every literal z-index in the app; the values live as
`--z-*` tokens (section 10.1).

### 4.3 Keyboard and keypad states

| State | Rule |
|---|---|
| System keyboard open | the pinned action area translates up so its bottom sits 8 above the `visualViewport` bottom; the tab bar hides; scrolling keeps the focused field 16 above the pinned area |
| System keyboard closing | the area returns with the keyboard (duration 250, curve ios-keyboard, section 5.5) |
| Wallet keypad visible (PIN entry only) | the system keyboard is suppressed (the PIN takes no input-field focus); the keypad is fixed above the bottom inset; the primary button sits 16 above the keypad |
| Amount entry | the system decimal pad, `inputmode="decimal"`; the keypad never serves an amount (6.94) |

### 4.4 Status slot

| Item | Rule |
|---|---|
| Place | the first block of the top surface (the top frame of the tab stack, or the top page sheet), 8 below the header |
| Content | one warning notice (6.41) at a time: the first background failure; its dismiss control clears it |
| Empty | the slot collapses to height 0 |
| Position | in the flow; it scrolls with the content, never fixed |
| Built as | `BackgroundStatus`, placed by the shell frame |

### 4.5 Pinned actions over a tab root

| Item | Rule |
|---|---|
| Owner | the shell frame places the area; `PinnedActions` (6.6, 6.74) draws it and reports its height through `usePinnedArea` |
| Tab bar shown | the buttons' bottom edge 16 above the tab bar top: `bottom: calc(52 + inset B + 16)`; y 710 at 812, so a 48 button spans 662–710 |
| Gradient | 24 tall, transparent → `surface.raised`, above the button top |
| z | 30 |
| Covered | not rendered while a page sheet or a bottom sheet covers the frame |
| Keyboard open | tab bar hidden; bottom edge 8 above the `visualViewport` bottom; it follows with ios-keyboard 250 |
| Frame bottom pad | area height + 16 + the tab bar (or inset B); with one button: tab bar + 16 + 48 + 16 |
| Toast | 16 above the area top |
| Inside a sheet | 16 above inset B (6.6) |
| Accessory slot (6.90) | content anchored above the buttons that moves with them and with the keyboard: a footnote 12 above the button top; a chip row 12 above the footnote; a balance line 8 above the chips; an address pill 12 above the button. The reported height includes it. |

### 4.6 Scanner overlay

| Item | Rule |
|---|---|
| Geometry | full-height layer with page-sheet geometry: top 54, radius 10 top corners, header band 56 (6.50) |
| z | 50, the second sheet level; the sheet underneath scales to 0.94 (section 7.9) |
| Address | URL unchanged; a history entry `{overlay: <id>}` |
| Camera region | from the band bottom to the column bottom |
| Scan frame | 242 square, centred in the camera region; 4 corner brackets `text.strong`, arm 32, stroke 2, radius 10; outside the frame dimmed by `overlay.scrim` at 0.4 |
| Caption | body-strong `text.strong`, centred, 48 below the frame |
| Read | the brackets turn `status.success` for 200 ms, then the overlay closes and the value applies |
| Close | X, drag down, history back, a successful read |
| Denied or missing camera | a notice (6.41) in the camera region |

### 4.7 Splash layer and lock screen

| Item | Rule |
|---|---|
| Splash layer | the first paint of every cold load of the shell: `brand-mark` 64 centred on `surface.raised`; z 120 (`--z-splash`), above the lock screen; at most 400 ms, then a fade of at most 200 ms; skipped under reduced motion; not a route, no history entry; `aria-hidden`, no pointer events |
| Lock screen | z 110; it covers every view but the splash; URL unchanged, no history entry; the state under it stays and shows again after unlock (section 9.2) |
| Compact rule | viewport height < 740: the `brand-mark` is hidden and the avatar 40 starts 40 below the top inset; the keypad keeps its position |

## 5. Navigation model

### 5.1 Tab bar

| Item | Value |
|---|---|
| Destinations, in order | Wallet, Swap, Activity, Discover |
| Item width | (W − 20)/4, insets 10 left and right; 88.75 at 375 |
| Icon | 24 slot, 22 drawn; inactive `text.tertiary`, active `action.primary` |
| Label | none drawn; `aria-label` carries Wallet, Swap, Activity, Discover |
| Indicator | 59 x 2 `action.primary` at the bar top, centred on the active item; slides between items in 200 ms (ios-standard) |
| Icon centre | 28 below the bar top |
| Hit area | full item width x 52 |
| Re-tap of the active tab | scrolls to the top (300 ms); a second tap pops to the tab root |
| Visibility | shown on tab roots and on the pushed pages of a tab stack (token detail, token lists); covered by page sheets and bottom sheets; hidden while the keyboard is open |
| Component | own markup, `BottomNav` (rewritten) inside `nav[aria-label="Primary"]` |

Four equal items keep every destination within one thumb reach; Settings is not
a tab (section 5.3).

### 5.2 Header variants

| Variant | Anatomy | Sizes |
|---|---|---|
| Root, account switcher (Wallet, Swap, Activity) | leading avatar 40 at x 16 (centre y 66) + account name body-strong + chevron 16, all one 44-tall button; trailing up to 2 icon buttons 36 drawn / 44 hit centred at W − 28 and W − 72 | row y 44–88, band 100 with 12 below |
| Root with search (Discover) | avatar 20 centred at x 28 (44 hit), search field from x 56 to W − 56 (36 tall), trailing icon button centred at W − 28 | y 44–96 |
| Pushed | back chevron 24 at x 16 (44 hit), nav-title centred with max width W − 2·72, trailing slot 44 | 44 + 44 |
| Sheet root | leading close (X 20) centred at x 28, 44 hit; nav-title centred; trailing action icon centred at W − 28 | band 56 |
| Sheet pushed | leading back chevron centred at x 28; title centred; trailing close optional | band 56 |
| Sheet root with search (Settings) | sheet root band 56 + search field 36 + bottom pad 16 | 108 |
| Root trailing slot content | the root header's trailing slot takes up to 2 icon buttons (6.7, 36 drawn / 44 hit, centred at W − 28 and W − 72) or one chip (6.26 / 6.75, 32 drawn / 44 hit, right edge at W − 16); a chip takes the place of both icon slots; the tab root fills the slot | — |
| Sheet status page | a page-sheet band with no controls, a drag zone only, on progress and result pages; the page's own Close dismisses (6.92) | band 56 |
| Pushed, outside the shell | the pushed variant rendered standalone by the pages outside the shell (section 5.8) | 44 + 44 |
| Search state | on focus the field expands to W − 32 − 60, a "Cancel" text button (accent text, body) appears trailing, the leading avatar and trailing icon fade out (200 ms); a results list replaces the content | — |

### 5.3 Stack and sheet stack

| Container | Holds | Depth | Opens with | Closes with |
|---|---|---|---|---|
| Tab stack | tab root + pushed pages | unlimited | push | back chevron, edge swipe from x < 20, history back |
| Page sheet | sheet root + pushed sheet pages | the root + at most 3 pushed page frames | slide up | X on the root, drag down, history back; pushed pages pop with back |
| Page sheet over page sheet | a second page sheet opened from inside a sheet (send from token detail inside transaction detail, add account inside accounts) | max 2 sheets | slide up; the first scales to 0.94 and its top moves to 44 | as above |
| Bottom sheet | one content view, which may swap its content in place (cross-fade 200) | 1 (+1 bottom sheet over a page sheet) | slide up + scrim fade | drag, scrim tap, X, history back |
| Dialog | one alert | 1 | fade + scale 0.96 → 1 | buttons only; a scrim tap does nothing |

Accounts and Settings: the header account button opens the **accounts page
sheet** (`?screen=accounts`). Its trailing gear (20 glyph, 44 hit) pushes
**Settings** inside that sheet and writes `?screen=settings`. A deep link to
`?screen=settings` opens the accounts sheet with Settings already pushed; back
returns to the accounts list.

Depth: a page sheet holds its root page and at most three pushed page frames
beyond the root, counted from the sheet's own `screen`; a `page` path opens one
frame per segment. The accounts sheet is the host frame of Settings and does not
count: `?screen=settings&page=security/pin` is the accounts host → Settings root
→ Security → Change PIN.

### 5.4 Back and dismiss rules

1. Back with an in-session history depth > 0 calls `history.back()`. With depth 0 (a cold deep link) it replaces to the owning parent: pushed page → its tab root; sheet pushed page → sheet root; sheet root → the tab under it (`portfolio` by default).
2. A sheet that holds unsaved input (send amount, import form, phrase entry) asks on dismiss with an action sheet (section 6.44): "Discard" (destructive) / "Keep editing".
3. Approval prompts (sections 9.9 and 9.10) never dismiss by scrim or drag; only Reject or Approve closes them.
4. The Android hardware back is history back, under the same rules.

### 5.5 Transitions

| Name | Use | Duration (ms) | Curve |
|---|---|---|---|
| push | pushed page in from the right; the old page moves −30 % and dims 0.1 | 350 | cubic-bezier(0.2, 0.9, 0.1, 1) |
| pop | reverse of push; interactive with the edge swipe | 300 | same |
| sheet-present | page sheet or bottom sheet up from below | 400 | spring stiffness 300, damping 30, mass 0.8 (`drawerSpringMotion`) |
| sheet-dismiss | down | 250 | cubic-bezier(0.4, 0, 1, 1) |
| scrim-fade | scrim 0 → 1 | 250 | linear |
| dialog-in | fade + scale 0.96 → 1 | 200 | ease [0.2, 0, 0, 1] (`motion.ease`) |
| dialog-out | fade | 150 | linear |
| toast-in / out | from 16 below + fade; auto-hide after 3000 | 300 in / 200 out | spring 320 / 28 (`springMotion`) |
| tab-switch | no slide; content cross-fade | 120 (`fast`) | linear |
| indicator | tab indicator x move | 200 (`normal`) | ease [0.2, 0, 0, 1] |
| press | scale 0.97 (`--scale-press`) + fill to pressed | 120 (`fast`) | ease |
| reveal | blur 12 → 0 on show phrase and show key | 300 | ease |
| ios-keyboard | pinned area follows the keyboard | 250 | cubic-bezier(0.17, 0.59, 0.4, 0.77) |
| reduced motion | every transition becomes a 120 cross-fade; no scale, no slide | — | — |

### 5.6 URL mapping

| State | URL | History |
|---|---|---|
| Tab roots | `?screen=portfolio` (the bare URL too), `swap`, `transactions`, `discover` | a tab switch is `replaceState` |
| Pushed page | `?screen=<route>&<params>` for `token-detail` (`token`, `symbol`), `discover-tokens` and `pns` (`page`) | `pushState` |
| Page sheets | `?screen=accounts`, `settings` (inside the accounts host), `send` (`token`, `to`, `amount`, `chain`), `receive`, `tx-detail` (`hash`), `swap-review`, `manage-tokens` | `pushState` |
| Sheet pushed page | adds `&page=<slash path>` matching `^[a-z0-9-]+(/[a-z0-9-]+){0,2}$`, for example `?screen=settings&page=security/auto-lock` | `pushState` |
| Bottom sheet, dialog, popover, scanner overlay | no address: URL unchanged; a history entry with `state = {overlay: "<id>"}`; the ids are named in the view files | `pushState` |
| Onboarding steps | bare URL; the step in `history.state.onboarding` | `pushState` |
| Lock screen, splash | URL unchanged; they cover everything | none |
| Legacy | `?screen=contacts` → `?screen=settings&page=contacts` | `replaceState` |
| Hard loads kept | `/account`, `/account/history`, `/account/plan`, `/surfaces/<id>`, `/auth/callback/`, `/offline/`, `/privacy/` | — |

`parseRouteUrl` accepts `screen`, `token`, `symbol`, `hash`, `to` and `page`, and
`amount` and `chain` for `send` only; anything else is dropped. The Swap tab root
takes no parameters. New route names in `SHELL_ROUTE_NAMES`: `accounts`,
`swap-review`, `manage-tokens`, `discover-tokens`. The pushed pages are
`token-detail`, `discover-tokens` and `pns`. The page sheets are `accounts`,
`settings`, `send`, `receive`, `tx-detail`, `swap-review` and `manage-tokens`.
Contacts is a page of the Settings sheet (`?screen=settings&page=contacts/...`),
not a page sheet of its own. Section 12.1 gives every address.

### 5.7 Scroll restoration

| Case | Rule |
|---|---|
| Tab switch | each tab root keeps its own scrollTop in memory and restores it on return |
| Pop | the page under it restores its scrollTop exactly |
| Sheet dismiss | the page under it was never unmounted; nothing changes |
| Reload or deep link | top (0) |
| `history.scrollRestoration` | `manual` |

### 5.8 Pages outside the shell

| Item | Rule |
|---|---|
| Header | the pushed header (5.2), exported as `ShellHeader` variant `pushed` from `components/nav/ShellHeader.tsx`, usable without the shell provider (it then listens to the window's scroll); props title, trailing, back target |
| Back | `history.back()` when same-origin history exists (`history.length > 1` with a same-origin referrer, or a wallet session entry in `history.state`); otherwise `location.replace(<back target>)` |
| Back targets | `/account` → `?screen=settings&page=account`; `/account/history` and `/account/plan` → `/account`; `/surfaces/<id>` → `?screen=discover`; `/privacy/` → `/` |
| Frame | no tab bar; the header pads the top inset; the column rule of section 1.1 |

## 6. Component catalogue

Each entry gives anatomy, sizes, states, type, hit area, the export that
carries it ("Built as") and its base. "New" marks a new export in
`primitives.tsx` unless the entry says otherwise. Entries 6.65 onward add roles
and tokens; an entry that is a variant names its base entry, and the base entry
points to it.

### 6.0 Shared state rules

These apply to every component unless its entry overrides them.

| State | Rule |
|---|---|
| default | as specified per component |
| pressed | fill one step up (card → control, control → pressed, accent → accent with a white 0.12 overlay on top); scale 0.97 on tiles, buttons and row cards; 120 ms |
| focused (keyboard only, `:focus-visible`) | ring 2 `action.primary`, offset 2, following the component radius |
| selected | per component (accent fill, tick or indicator) |
| disabled | fill `surface.control`, label and icon `text.disabled`; no press response; `aria-disabled="true"`; never opacity on the whole control |
| loading | the label is replaced by a spinner 20 in the label colour; width kept; `aria-busy="true"`; no press |
| error | `status.danger` text and stroke, helper line below |
| empty | per component; lists use the empty state (6.48) |
| Konsta | Konsta 5.6.0 is used only where an entry names it; every Konsta use re-points its colour slots through section 10.4 and uses the iOS shape with no Material variant |
| Component names | exports of `apps/wallet/src/components/ui/primitives.tsx` or the existing component named in the entry |

### 6.1 Primary button

- Anatomy: pill, label centred, optional leading icon 20 with an 8 gap.
- Sizes: height 48; width W − 32 (block) or content + 24 each side (inline, min 120); compact 36 with 16 sides and a row-sub-strong label.
- States: default `action.primary` with label `action.on-primary` (5.31); pressed white 0.12 overlay + 0.97; focused ring; disabled `surface.control` + `text.disabled`; loading spinner 20 `action.on-primary`.
- Type: button (17/22/600). Hit: 48 ≥ 44; the compact 36 gets 44 by 4 of transparent padding above and below.
- Built as: `Button` variant `primary`. Base: own markup.

### 6.2 Secondary button

- Anatomy and sizes: as 6.1.
- States: default `surface.control` with `text.primary` (14.46); pressed `surface.pressed`; disabled `surface.control` + `text.disabled`; loading spinner `text.primary`.
- Built as: `Button` variant `secondary`. Base: own markup.
- Variant: 6.65 provider sign-in button.

### 6.3 Destructive button

- Sizes: as 6.1 (48, block or inline). Fill `status.danger`, label `action.on-primary` (6.46); pressed white 0.12 overlay.
- Use: only the confirming button of a destructive confirmation (sections 7.5 and 9.17). A destructive text row uses `status.danger` text instead.
- Built as: `Button` variant `danger` (new variant). Base: own markup.

### 6.4 Text button

- Anatomy: label only, optional trailing chevron 16 or leading icon 20 (8 gap).
- Sizes: drawn height 22; hit 44 tall, width label + 16 each side. Type body-strong (17/600), colour `action.text` (4.79 worst); muted variant `text.secondary` (for example "Manage tokens" with a sliders icon 20, centred, 32 below the last row).
- States: pressed label opacity 0.6 (the only opacity use on text, exempt as transient); disabled `text.disabled`.
- Built as: `Button` variant `text` (new variant). Base: own markup.
- Variant: 6.73 text button with status dot.

### 6.5 Button pair

- Anatomy: two buttons side by side, each (W − 32 − 8)/2 wide and 48 tall; left secondary (Cancel, Reject), right primary (Confirm, Approve). Destructive pair: left secondary, right destructive, gap 12.
- Vertical variant (onboarding, status pages): primary on top, secondary or text button below, gap 8.
- Built as: new `ButtonPair`. Base: own markup.

### 6.6 Pinned bottom action area

- Anatomy: one button or a button pair (48); optional footnote above it (14/18 tertiary, centred, 12 above the buttons).
- Position: the buttons' bottom edge 16 above the bottom inset (y 762 at 812, inset 34); inside sheets the same rule against the sheet bottom.
- Background: none (the page or sheet fill shows); content scrolling under it is clipped by a 24-tall gradient from transparent to the surface fill above the button top.
- Keyboard: rides 8 above the keyboard (section 4.3). The scroll container pads its bottom by 48 + 16 + 16 + inset.
- Built as: new `PinnedActions`. Base: own markup.
- Variants: 6.74 over a tab root (placement in section 4.5); 6.90 accessory slot.

### 6.7 Icon button

- Anatomy: glyph 20 (header, rows) or 24 (header primary actions); no fill (header) or a disc fill `surface.control` 36 (sheet trailing, flip control).
- Sizes: drawn 36 or glyph only; hit 44 x 44 centred on the glyph.
- States: pressed glyph opacity 0.6 (no fill) or `surface.pressed` (disc); disabled `text.disabled`.
- Colour: `text.primary` glyph; `aria-label` required.
- Built as: new `IconButton`. Base: own markup.
- Variant: 6.76 flip disc.

### 6.8 Action tile

- Anatomy: tile, icon 24 `action.text`, 8 gap, label caption (14/18/500) `text.secondary`; the group centred vertically.
- Sizes: width (W − 32 − 3·8)/4 (79.75 at 375), height 80, radius 14; a row of 4 with 8 gaps. Rows of 3 tiles use (W − 32 − 16)/3.
- States: default `surface.card`; pressed `surface.control` + 0.97; disabled `surface.card` with icon and label `text.disabled`; loading: a skeleton tile.
- Hit: the whole tile (≥ 44). Built as: new `ActionTile`. Base: own markup.

### 6.9 Token row card

- Anatomy: card; logo 48 with network badge 20 at left inset 12; text column 12 after the logo: name body-strong `text.primary`, then amount + symbol row-sub `text.secondary`; right column at right inset 16: value body-strong `text.primary`, then the token's unit price row-sub `text.secondary`.
- Sizes: W − 32 x 72, radius 16, gap 8 (pitch 80). The name truncates first; the value never truncates.
- Variants: toggle row (manage list): switch 51 x 31 replaces the right column at right inset 12. Roomy (token detail "your balance"): 80 tall, padding 16.
- States: pressed `surface.control` + 0.97; loading: skeleton row (6.45) with the same geometry; a hidden token has no state, its row is removed.
- Built as: `BentoTokenCard` rewritten as new `TokenRow`. Base: own markup.

### 6.10 Activity row card

- Anatomy: card; leading disc 40 (6.35) or logo 40 with a 16 status badge (send arrow, receive arrow, swap, approve, failed cross); title body-strong (the action's verb); sub row-sub `text.secondary` (counterparty or network); trailing amount body-strong, signed, in `status.success` (in) or `text.primary` (out), with fiat row-sub below.
- Sizes: W − 32 x 72, radius 16, pitch 80. Grouped by date: a date heading body-strong `text.secondary` at the margin, 24 above the group and 12 above its first card.
- States: pending and failed variants (section 9.7); pressed; loading skeleton.
- Built as: `TransactionRow` (rewritten). Base: own markup.

### 6.11 Account row card

- Anatomy: card; avatar 40; name body-strong; sub row-sub with the address in row short form (section 8); trailing balance body-strong or a "…" icon button 20; the selected account shows a trailing tick 20 `action.text` and no fill change.
- Sizes: W − 32 x 72, pitch 80. Built as: new `AccountRow`. Base: own markup.
- Variant: 6.82 trailing button.

### 6.12 Contact row card

- Anatomy: avatar 40 (initials on `action.primary-muted`, label `action.text`); name body-strong; sub with the address short form; trailing chevron 16 `text.tertiary`.
- Sizes: as 6.11 (W − 32 x 72, pitch 80). Built as: new `ContactRow`. Base: own markup.
- Variant: 6.82 trailing button.

### 6.13 Ranking row (trending lists)

- Anatomy: no card; rank in a 24 column (6.78 rank medal); logo 40; name body-strong + sub (market cap) row-sub; trailing price body-strong + change row-sub in its role colour.
- Sizes: rows 64 tall directly on the page, no separators, inset 16. The price never truncates; the name truncates on one line.
- States: pressed full-width `surface.card`; loading skeleton rows of 64.
- Built as: new `RankingRow`. Base: own markup.

### 6.14 Grouped list card

- Anatomy: optional eyebrow (14/600 upper, `text.secondary`) 12 above, at margin 16 + 4; card `surface.card`, radius 16; rows 56; separators 1 in the page colour, full card width; optional footnote 8 below (14/18 tertiary).
- Spacing: 24 between groups.
- Built as: new `ListGroup`. Base: own markup (Konsta `List` draws hairline borders, which the wallet's strokes rule forbids).

### 6.15 Navigation row

- Anatomy: leading icon 20 `action.text` at inset 16 (icon centre 26 from the card edge) or none; title body `text.primary` at 48 (with icon) or 16; trailing value row-sub `text.secondary`, then chevron 16 `text.tertiary` at inset 16.
- Sizes: 56. States: pressed row fill `surface.control`; disabled title `text.disabled`.
- Built as: new `ListRow` kind `nav`. Base: own markup.
- Variants: 6.84 profile row and row with sub line; 6.86 action row.

### 6.16 Value row

- Anatomy: label body `text.secondary` at left inset 16; value body-strong `text.primary` at right inset 16; optional change 8 after the value in its role colour. Not pressable unless it carries a copy action (then a trailing copy icon 16).
- Sizes: 56 (48 in a compact facts card, 6.42).
- Built as: `ListRow` kind `value`. Base: own markup.
- Variants: 6.85 stacked value row; 6.91 editable value row.

### 6.17 Toggle row

- Anatomy: title body `text.primary`; optional sub row-sub; switch 51 x 31 at right inset 16.
- Sizes: row 56 (72 with a sub).
- The whole row toggles; the switch is not the only target. Built as: `ListRow` kind `toggle` + `Switch`.

### 6.18 Radio row

- Anatomy: title body; trailing radio 22 at right inset 16; one selected per group.
- Sizes: row 56. Built as: `ListRow` kind `radio`.

### 6.19 Tick row

- Anatomy: title body; trailing tick glyph 20 `action.text` when selected, nothing otherwise.
- Sizes: row 56. Use: single-choice lists (currency, language, auto-lock, network). Built as: `ListRow` kind `tick`.

### 6.20 Destructive row

- Anatomy: title body-strong `status.danger`, centred, or at inset 16 with a 20 icon in `status.danger`; no chevron; always in its own group, last on the page.
- Sizes: row 56. Opens the destructive confirmation (sections 7.5 and 9.17). Built as: `ListRow` kind `destructive`.

### 6.21 Text field

- Anatomy: optional label row-sub `text.secondary` 8 above; field fill `surface.control`, radius 14, value body `text.primary`, placeholder `text.tertiary`, inset 16; trailing slot (paste pill, clear 20, "Max" text button, scan icon 20).
- Sizes: 56 tall, W − 32; multiline (phrase, message, key) min 120, grows to 200 then scrolls.
- States: focused stroke 1.5 `action.primary` inset; error stroke 1.5 `status.danger` + error line (6.25); disabled value `text.disabled`; read-only fill `surface.card`.
- Built as: `TextField`. Base: own markup (Konsta `ListInput` cannot drop its row chrome).
- Variants: 6.66 code field; 6.89 autosize field. The select field (6.83) uses the same shape.

### 6.22 Search field

- Header variant: 36 drawn, 44 hit (4 of transparent padding), fill `surface.control`, radius 10, glyph 16 `text.tertiary` at inset 12, text body, placeholder `text.tertiary`.
- Sheet variant: 48 tall, fill `surface.base`, stroke 1 `border.strong` (3.79), radius 4, glyph 20 at inset 16, text 12 after it.
- States: on focus the header variant enters the search state (section 5.2); a clear button 20 appears when there is text; no error state.
- Built as: new `SearchField`. Base: own markup (Konsta `Searchbar` lays out its cancel button differently).

### 6.23 Amount entry

- Anatomy: centred hero-amount value (swap-amount in swap fields) with the unit suffix in the same style in `text.secondary`; converted line (22 regular `text.secondary`) 8 below; a balance line footnote below with a "Max" chip.
- Sizes: the amount shrinks 52 → 42 → 32 when its text exceeds W − 32 − 72 (measure, step down, never below 32).
- States: empty placeholder "0" `text.tertiary`; error (exceeds the balance): the amount stays and the converted line becomes `status.danger` with the insufficient-balance wording slot; loading quote: the converted line becomes a skeleton 120 x 12.
- Input: the system decimal pad, `inputmode="decimal"`, caret `action.primary`. Built as: `AmountEntry` (input) and `AmountText` (display). Base: own markup.
- Variant: 6.94 amount input.

### 6.24 Paste pill

- Anatomy: pill in the trailing slot of a text field; label "Paste" row-sub-strong; fill `text.primary` #F2F4F8 with label `action.on-primary` (17.75).
- Sizes: 32 drawn, 44 hit, padding 12. Hidden once the field has text; a clear 20 replaces it.
- Built as: new `PastePill`. Base: own markup.

### 6.25 Field helper and error line

- Helper: footnote (14/18) `text.secondary`, 8 below the field, inset 4.
- Error: the same position, `status.danger`, leading alert icon 16; it replaces the helper; announced with `aria-live="polite"` and linked by `aria-describedby`.
- Built as: part of `TextField`.
- Variant: 6.79 field status line.

### 6.26 Chip

- Anatomy: pill, label row-sub-strong (15/600), optional leading logo 20 or icon 16, 8 gap.
- Sizes: 32 drawn, 44 hit, padding 12 (14 on the trailing side with an icon); gap 8 in a horizontally scrolling row (inset 16, no scrollbar).
- States: default `surface.control` / `text.primary`; selected `action.primary-muted` / `action.text`; pressed `surface.pressed`.
- Built as: new `Chip`. Base: own markup (Konsta `Chip` does not reach the 32 shape without overrides).
- Variant: 6.75 chip with leading icon.

### 6.27 Filter pill (dropdown trigger)

- As the chip (32 drawn, 44 hit), with label 17/500 `text.primary` and a trailing chevron-down 12 at an 8 gap; padding 14 / 14; 12 between pills.
- Opens a popover menu (6.57) or a filter bottom sheet. Built as: `Chip` variant `filter`.

### 6.28 Segmented range selector

- Anatomy: N equal slots across W − 32, no track; the selected slot fill `surface.control`, radius 10, label row-sub-strong `text.primary`; unselected slots no fill, label `text.secondary`.
- Sizes: 36 tall (the range selector under charts: 32 drawn, 44 hit); the selection moves in 200 ms.
- Use: chart ranges (five slots: 1H 1D 1W 1M All), slippage presets (0.25, 0.5, 1, 2 %), word count 12 / 24, filter time frame.
- Built as: `SegmentedControl`. Base: own markup (Konsta `Segmented` draws a track).

### 6.29 Switch

- Anatomy: track 51 x 31, full radius; knob 27 white `text.strong` with a 2 inset.
- States: off track `text.tertiary` (3.06 against the knob, 6.07 against the page); on track `action.primary` (5.05 against the page); disabled track `surface.pressed`; the knob moves in 200 ms on a spring.
- Hit: the row; standalone 51 x 44. Built as: `Switch`. Base: Konsta `Toggle` (its iOS shape is 51 x 31), re-pointed through section 10.4.

### 6.30 Radio

- Anatomy: circle 22: off = `surface.base` well + 1.5 `border.strong` ring; on = `action.primary` fill + 8 dot `action.on-primary`.
- Hit: the row (44 min). Built as: new `Radio`. Base: Konsta `Radio`, re-pointed.

### 6.31 Tick

- Glyph 20 checkmark `action.text`, stroke 2; nothing is drawn in the off state.
- Built as: part of `ListRow`. Base: own markup.

### 6.32 Checkbox

- Anatomy: square 22, radius 6: off = `surface.base` + 1.5 `border.strong`; on = `action.primary` fill + tick 14 `action.on-primary`.
- Use: terms consent, "I saved my phrase", "I understand". Hit: the row or the label line (44).
- Built as: new `Checkbox`. Base: Konsta `Checkbox`, re-pointed.

### 6.33 Avatar

- Sizes: 20, 32, 40, 64. Fill `surface.control` with the account artwork slot, or initials on `action.primary-muted` in `action.text` (40: 17/600; 64: 24/700).
- Slot: `account-avatar-art`, filled with the wallet's own account artwork.
- Built as: new `Avatar`. Base: own markup.

### 6.34 Token logo with network badge

- Logo circle 40 / 48 / 64 (artwork slot `token-logo`; fallback: the symbol's initial on `surface.control`); badge rounded square 20 (radius 6) or 16 (radius 4) bottom-right, flush, with a 2 ring in the parent surface colour.
- The badge is hidden when the token is on the default network. Built as: new `TokenLogo`. Base: own markup.

### 6.35 Tinted icon disc

- Disc 40 / 56 / 80 filled with the role's soft token (`action.primary-muted`, `--color-status-<s>-muted`); glyph 20 / 32 / 40 in the role colour.
- Roles: accent (default), success, danger, warning, info. Built as: new `IconDisc`. Base: own markup.

### 6.36 Change chip

- Tinted variant (home, under the balance): 24 tall, radius 6, padding 4, headline (20/600); up `--color-status-success-muted` / `status.success`, down `--color-status-danger-muted` / `status.danger`, zero `surface.control` / `text.secondary`.
- Filled variant (token detail): 22 tall, radius 4, padding 4, chip-label (16/600) `action.on-primary` on `status.success` or `status.danger`; 8 after the change amount.
- Built as: new `ChangeChip`. Base: own markup.

### 6.37 Change text

- Signed amount and percent: `+$12.34`, `−$12.34` with the U+2212 minus; colour by sign; zero `text.secondary`; the size of the host style (headline under the hero, row-sub in rows).
- Built as: part of `AmountText`.

### 6.38 Chart block

- Anatomy: line chart across the full width (no side margin), 200 tall; stroke 2 in `status.success` or `status.danger` by the range's change; no fill, no grid, no axis; the range selector (6.28) 16 below.
- Scrub: a press and drag shows a vertical line 1 `text.tertiary` and a 10 dot in the stroke colour with a 2 ring of the page; the hero price and change above update live; the time label footnote appears above the line.
- States: loading skeleton block 200 tall `overlay.shimmer`; empty: a flat line `text.tertiary` + footnote wording slot; error: an error box (6.41) in place.
- Built as: new `PriceChart`. Base: own markup (SVG).

### 6.39 QR card

- Anatomy: white card `--color-qr-light`, radius 16, module-frame inner radius 8; quiet zone 12; modules `--color-qr-dark`; centre slot 46 square, radius 12, white, cleared 8 around, holding the wallet's network glyph 28 (`qr-centre-mark` slot).
- Sizes: 200 x 200, centred, 24 below the header. Built as: new `QrCard`. Base: own markup.

### 6.40 Address pill

- Anatomy: full pill `surface.control`; the address short form (section 8) in 17/500, centred; copy icon 16 at 12 after the text; the group centred.
- Sizes: 48 tall, W − 32. A tap copies and fires the "copied" toast wording slot; pressed `surface.pressed`.
- Built as: new `AddressPill`. Base: own markup.

### 6.41 Warning, info and error boxes

- Anatomy: radius 14, padding 16, leading icon 20 in the role colour, 12 gap, text callout (16/21) `text.primary`, optional title body-strong in the role colour, optional trailing text button.
- Fills: warning `--color-status-warning-muted`, info `--color-status-info-muted`, error `--color-status-danger-muted`. Width W − 32.
- Built as: new `Notice` (`ErrorBanner` becomes its error variant). Base: own markup.

### 6.42 Quote and facts rows

- Facts card: a grouped card (6.14) of value rows (6.16) at 48 tall (compact), label row-sub `text.secondary`, value row-sub-strong `text.primary`; an optional info icon 16 after a label opens an explanation bottom sheet.
- Quote rows: the same inside swap review: rate, network fee, price impact, slippage, route, minimum received. A price impact above 1 % turns its value `status.warning`, above 3 % `status.danger` (section 9.12).
- Built as: `ApprovalSummary` rewritten as new `FactsCard`.

### 6.43 Alert dialog

- Anatomy: card `surface.card`, radius 16, width min(W − 64, 320), padding 24; optional disc 56; title title-3 centred; body callout `text.secondary` centred, 8 below; buttons stacked (block 48, gap 8), 24 below the body.
- Scrim `overlay.scrim`; no scrim dismiss; Escape = cancel.
- Built as: `Dialog`. Base: own markup (Konsta `Dialog` draws iOS alert buttons).

### 6.44 Action sheet

- A bottom sheet (section 4) with grabber; rows 56: icon 20 at inset 24, label body-strong `text.primary` at 64; a destructive row's label and icon in `status.danger`; no separators; no Cancel row (drag, scrim and Escape dismiss); it covers the tab bar.
- Built as: new `ActionSheet` on `Sheet`. Base: own markup.

### 6.45 Skeleton

- Shapes: full-radius bars 12 tall (text), circles (logos), and the card geometry of the loaded component; fill `overlay.shimmer` on the page, `overlay.shimmer-strong` on cards; static (no shimmer animation, safe under reduced motion).
- Home balance: bars 180 x 12 and 100 x 12, 12 apart, centred.
- Built as: `Skeleton`, `Skeletons`.

### 6.46 Spinner

- Ring 20 (in buttons) or 32 (page), stroke 2, a 270° arc in the host text colour, 800 ms linear rotation; under reduced motion a pulsing opacity 1 ↔ 0.4.
- Built as: new `Spinner`. Base: Konsta `Preloader`, re-pointed.

### 6.47 Progress bar

- Track 4 tall, full radius, `surface.control`; fill `action.primary`; width W − 32 or the step indicator's width; determinate only.
- Built as: new `Progress`. Base: Konsta `Progressbar`, re-pointed.

### 6.48 Empty state

- Anatomy: disc 80 (accent role) or the `empty-art` slot 120 x 120; title title-3 centred, 24 below; body callout `text.secondary` centred, max 280 wide, 8 below; optional inline primary button 24 below.
- Position: 32 below the last header or control; in lists it replaces the rows.
- Built as: `EmptyState`. Base: own markup.

### 6.49 Toast

- Anatomy: W − 32 x 56, radius 16, `action.primary` fill, icon 20 + text body-strong `action.on-primary`, inset 16; one at a time; 3000 ms; a swipe down dismisses.
- Position: bottom 16 above the tab bar, the pinned area or the bottom inset, whichever is highest. Live region `role="status"`.
- Built as: `ToastRegion` + `toaster.tsx`; every hand-made toast in a view is replaced by it. Base: own markup.
- Variants: 6.68 action toast; 6.72 destructive toast.

### 6.50 Page sheet header

- As section 5.2 sheet root and sheet pushed: band 56 `surface.raised`, nav-title centred, leading 44 at centre x 28, trailing 44 at centre W − 28; when content scrolls under it the band takes `overlay.glass`.
- Built as: new `SheetHeader`. Base: own markup.
- Variant: 6.92 status page header.

### 6.51 Bottom sheet header and grabber

- Grabber 28 x 4 `text.tertiary` at 0.5, top 10; title title-3 centred, its cap top 28 below the sheet top; optional trailing close, 44 hit, at W − 28; content 24 below the title.
- Built as: `Sheet`.

### 6.52 Dot pager

- Dots 8 `text.tertiary`, the active dot 8 `text.strong`, gap 8, centred, 16 below the carousel; tapping a dot does nothing (swipe only); no hit area needed (not a control, `aria-hidden`).
- Built as: new `DotPager`.

### 6.53 Step indicator

- Bar segments: N segments across W − 32 − 2·44 in the header centre, 4 tall, gap 4; done and current `action.primary`, to do `surface.control`. Text alternative "Step x of N" as `aria-label`.
- Built as: new `StepIndicator`.

### 6.54 Carousel

- Horizontal scroll-snap row, inset 16, card width W − 32 − 24 (a 16 peek of the next card), gap 8, snap start; card radius 16 `surface.card`.
- Welcome carousel: full-width pages with the dot pager. Built as: new `Carousel`.

### 6.55 Banner slot

- Card W − 32 x 100, radius 16, fill `action.primary-muted` over `surface.card`, inset stroke 1 `action.primary` at 0.24; eyebrow 14/600 upper `text.secondary`; body 17/22 `text.primary`, 2 lines max, text column W − 32 − 32 − 64 − 16; art slot `banner-art` 64 x 48 at right inset 16; dismiss icon button 20 top-right (44 hit); gap 12 between banners.
- Built as: new `Banner`.

### 6.56 Underline tabs

- Labels headline (20/600) `text.secondary`; the active label `text.strong` with a 2 `action.primary` underline the width of the label; gap 24; 44 tall; inset 16.
- Use: in-page sections (Tokens / Collectibles on home when enabled, Activity / Hidden, Register / My Names). Built as: new `UnderlineTabs`.

### 6.57 Popover menu

- As the popover row of section 4: 258 wide, rows 52, radius 16, `surface.control` + hairline, label 17/600, trailing icon 20; scrim `overlay.scrim` at 0.4; dismissed by the scrim and Escape.
- Built as: `Menu`. Base: own markup.

### 6.58 Artwork slots

- Named slots, filled only with the wallet's own assets: `brand-mark` 64 (welcome, lock), `wordmark` 24 tall (welcome), `onboarding-art` W − 32 x 240, `empty-art` 120, `banner-art` 64 x 48, `success-art` = disc 80, `account-avatar-art`, `qr-centre-mark` 28, `token-logo`, `network-badge`.
- Built as: `SvgIcon` (assets) and image slots.

### 6.59 Keypad

- 4 rows x 3 keys, key (W − 48)/3 x 54, gap 8, radius 12; full specification in section 9.1. It serves PIN entry only.
- Variant: 6.87 "Done" key.

### 6.60 PIN field

- 6 cells of 44 x 56, radius 12, gap 8; full specification in section 9.1.
- Variants: 6.71 lockout line; 6.87 single-field PIN.

### 6.61 Proof prompt

- Bottom sheet with disc 56 and glyph 32, primary 48, PIN fallback in place; full specification in section 9.2.

### 6.62 Transaction-hash row

- Value row 56 with copy and external-link icon buttons 20 (44 hit); full specification in section 9.8.

### 6.63 Phrase word grid and word field

- 2 columns, gap 8, word fields 44 tall, radius 12; full specification in section 9.4.

### 6.64 Collectible tile

- Square (W − 40)/2, gap 8, radius 14; full specification in section 9.11.

### 6.65 Provider sign-in button

- Variant of 6.2 (secondary button).
- Anatomy: pill; leading provider glyph 20 at inset 20; label "Continue with <provider>" centred.
- Sizes: 48 x W − 32; stacked buttons 8 apart.
- States: as 6.2; loading: a spinner 20 replaces the glyph, the label stays.
- Roles and tokens: fill `surface.control`, pressed `surface.pressed`, label `text.primary`; the glyph is the provider's mark.
- Hit: 48. Built as: `Button` variant `secondary` with a leading glyph slot. Base: own markup.

### 6.66 Code field

- Variant of 6.21 (text field).
- Anatomy: one field, value centred, no trailing slot.
- Sizes: 56 x W − 32, radius 14; value 22/28/600, tabular figures, letter-spacing 4; at most 10 digits.
- States: as 6.21 (focused stroke, error stroke and line, disabled).
- Input: `inputmode="numeric"`, `autocomplete="one-time-code"`. Used for the e-mail sign-in code.
- Roles and tokens: fill `surface.control`, value `text.primary`, placeholder `text.tertiary`, focus stroke `action.primary`, error `status.danger`.
- Hit: the whole field. Built as: `TextField` variant `code`. Base: own markup.

### 6.67 Status pill

- Anatomy: pill; glyph 16 + label row-sub-strong (15/600), 8 gap; centred in the column.
- Sizes: 32 tall, padding 12, width by content; bottom edge 8 above the highest of the tab bar top, the pinned area top and the bottom inset.
- States: one per role (success, warning, danger, info); it is not a control and has no press state.
- Roles and tokens: fill the role's soft token (`--color-status-<s>-muted`), glyph and label the role colour; z 100; `pointer-events: none`; `role="status"`.
- Hit: none. Built as: new `StatusPill`. Base: own markup.

### 6.68 Action toast

- Variant of 6.49 (toast).
- Anatomy: toast with a trailing text button (body-strong) at inset 16.
- Sizes: as 6.49 (W − 32 x 56, radius 16).
- States: no auto-hide; a swipe down hides it for the session; the button pressed at opacity 0.6 (6.4).
- Roles and tokens: fill `action.primary`; text, icon and button label `action.on-primary`.
- Hit: the button 44. Built as: `Toast` with a trailing text button and no auto-hide. Base: own markup.

### 6.69 Footnote link

- Anatomy: inline text inside a footnote, no underline.
- Sizes: footnote 14/18; 44 tall hit by transparent vertical padding 13 + 18 + 13.
- States: pressed opacity 0.6 (as 6.4); focused ring.
- Roles and tokens: `action.text`.
- Hit: 44. Built as: new `FootnoteLink`. Base: own markup.

### 6.70 "Or" divider

- Anatomy: the word "or" centred with 12 on each side; on each side a filled bar 1 tall to the column edge.
- Sizes: 24 tall row.
- States: none (not a control).
- Roles and tokens: label footnote `text.tertiary`; bars filled `surface.control` (fills, no border utilities).
- Hit: none. Built as: new `OrDivider`. Base: own markup.

### 6.71 PIN lockout line

- Variant of 6.60 (PIN field): its lockout line.
- Anatomy: footnote under the PIN field, "Try again in m:ss".
- Sizes: 14/18, 8 below the field.
- States: shown while the wait is above 0; it counts down each second; the keypad is disabled meanwhile.
- Input: the wait in seconds, given by the caller from the wallet's PIN rules (section 9.1); the field formats it as m:ss below one hour and h:mm:ss from one hour, and holds no ladder of its own.
- Roles and tokens: `status.danger`, tabular figures.
- Built as: `PinField` lockout line. Base: own markup.

### 6.72 Destructive toast

- Variant of 6.49 (toast).
- Anatomy: as 6.49 with a warning icon 20; an optional description line (row-sub) grows the toast to 72.
- Roles and tokens: fill `status.danger`, text and icon `action.on-primary` (6.46); `aria-live="assertive"`.
- Built as: `Toast` variant `destructive`. Base: own markup.

### 6.73 Text button with status dot

- Variant of 6.4 (text button).
- Anatomy: label + a dot 6 in `action.primary`, 4 after the label, centred on the label's x-height.
- States: as 6.4; the dot is part of the button's accessible name.
- Built as: `Button` variant `text` with an optional status dot. Base: own markup.

### 6.74 Pinned actions over a tab root

- Variant of 6.6 (pinned bottom action area).
- Anatomy: as 6.6: one button or a button pair 48, optional footnote, a 24-tall gradient from transparent to `surface.raised` above the button top.
- Placement: by the shell frame (section 4.5); the component reports its height through `usePinnedArea`.
- Built as: `PinnedActions` tab-root variant. Base: own markup.

### 6.75 Chip with leading icon

- Variant of 6.26 (chip).
- Anatomy: leading icon 16 in the label colour, 8 gap, label row-sub-strong; sizes and states as 6.26.
- Use: the root header's trailing chip (section 5.2), for example the active slippage "1.50%" with a sliders icon; the accessible name carries the value ("Slippage 1.50%").
- Built as: `Chip` leading icon slot. Base: own markup.

### 6.76 Flip disc

- Variant of 6.7 (icon button).
- Anatomy: disc 36 filled `action.primary` with a glyph 20 `action.on-primary`; centred on the 12 gap between two stacked cards, above them in z.
- States: pressed white 0.12 overlay (as 6.1); focused ring; disabled `surface.control` + `text.disabled`.
- Hit: 44. Built as: `IconButton` disc variant on `action.primary`. Base: own markup.

### 6.77 Token logo pair

- Anatomy: two token logos (6.34) 64; the second offset 40 to the right, overlapping the first by 24, with a 2 ring in the surface colour; the pair centred.
- Sizes: 104 x 64.
- States: logo fallback as 6.34; loading two skeleton circles 64.
- Roles and tokens: ring = the parent surface (`surface.raised` on a page sheet).
- Hit: none. Built as: new `TokenLogoPair`. Base: own markup.

### 6.78 Rank medal

- Anatomy: ranks 1 to 3: a disc with the numeral; rank 4 and above: the numeral alone.
- Sizes: disc 22 centred in the 24 rank column of 6.13; numeral 13/600 (badge style).
- Roles and tokens: 1 `--color-status-warning-muted` / `status.warning`; 2 `surface.control` / `text.primary`; 3 `action.primary-muted` / `action.text`; 4 and above row-sub-strong `text.secondary`.
- States: none. Hit: none (part of the row). Built as: new `RankMedal`, inside `RankingRow`. Base: own markup.

### 6.79 Field status line

- Variant of 6.25 (field helper and error line).
- Anatomy: leading glyph 16 + text row-sub-strong (15/20) in the role colour; optional trailing inline text button.
- Sizes: 20 tall, 8 below the field, inset 4.
- States and roles: success (tick) `status.success`; danger (cross or alert) `status.danger`; working (spinner 16) `text.secondary`.
- Announced with `aria-live="polite"`. Hit: the inline button 44. Built as: new `FieldStatus`. Base: own markup.

### 6.80 Section header

- Anatomy: title-3 at left inset 16; optional trailing text button (6.4) or its muted variant at right inset 16, baseline aligned.
- Sizes: 28 tall; 24 above; 12 below to a control, 16 below to rows.
- States: the button's.
- Roles and tokens: title `text.strong`; button `action.text` or `text.secondary`.
- Hit: the button 44. Built as: new `SectionHeader`. Base: own markup.

### 6.81 Badge

- Anatomy: pill with a label in the badge style (13/600).
- Sizes: 20 tall, padding 8, radius full.
- States: none (not a control).
- Roles and tokens: label `action.text` on `action.primary-muted`.
- Hit: none. Built as: new `Badge`. Base: own markup.

### 6.82 Row card trailing button

- Variant of 6.11 and 6.12 (row cards).
- Anatomy: a trailing icon button (6.7), glyph 20, 8 before the chevron 16; the button is its own target and the rest of the card keeps the card's action.
- Use: copy the address on a contact row.
- Hit: 44. Built as: row cards accept a trailing `IconButton` before the chevron. Base: own markup.

### 6.83 Select field

- Anatomy: the 6.21 shape (56, radius 14, `surface.control`, inset 16, label 8 above) drawn over a native `<select>` at opacity 0 that keeps the platform picker; value body `text.primary`; trailing chevron-down 16 `text.tertiary` at right inset 16.
- States: as 6.21 (focused stroke, error, disabled).
- Hit: the whole field. Built as: new `SelectField`. Base: own markup over the native select.

### 6.84 Profile row and row with sub line

- Variant of 6.15 (navigation row).
- Profile row: a one-row group, 80 tall: avatar 40 at inset 16, name body-strong 12 after it, sub row-sub `text.secondary`; chevron 16 `text.tertiary` at right inset 16.
- Row with sub line: 72 tall: icon 20, title body `text.primary`, sub row-sub `text.secondary`, chevron.
- States: as 6.15. Hit: the row. Built as: `ListRow` sizes 80 (avatar) and 72 (sub line). Base: own markup.

### 6.85 Stacked value row

- Variant of 6.16 (value row).
- Anatomy: label row-sub `text.secondary` at top inset 14; value row-sub-strong `text.primary`, tabular, 4 below, one line in the short form of section 8; trailing copy icon button 20 at right inset 4.
- Sizes: 72.
- States: copy swaps the icon to a tick for 1500 ms (9.8).
- Hit: the copy button 44. Built as: `ListRow` kind `stacked`. Base: own markup.

### 6.86 Action row

- Variant of 6.15 (navigation row).
- Anatomy: optional icon 20 `action.text` at inset 16; title body-strong `action.text` at 48 (with icon) or 16; no chevron.
- Sizes: 56 (72 with a sub).
- States: pressed row fill `surface.control`; loading a spinner 20 trailing; disabled `text.disabled`.
- Use: "Sign out", "Lock now". Hit: the row. Built as: `ListRow` kind `action`. Base: own markup.

### 6.87 Single-field PIN and "Done" key

- Variant of 6.60 (PIN field) and 6.59 (keypad).
- Anatomy: one field with dots, centred; keypad bottom row "Done" (text key, bottom-left) / 0 / delete (bottom-right, a long press clears); the biometric key gives its place to "Done"; where a passkey proof is available it is a text button (6.4) under the field.
- Sizes: field 56 tall, radius 14, dots 14 with gap 16; keys as 9.1, the "Done" label in the keypad-digit size.
- States: "Done" enabled from 6 digits (label `action.text`), disabled below (`text.disabled`); accepts up to 12 digits; error as 9.1; lockout line 6.71; a wrong PIN counts as a failure exactly as in the 6-cell field.
- Use: entering an existing PIN when the six-digit marker of 9.1 is absent; "Done" submits.
- Roles and tokens: field `surface.control`, dots `text.strong`, "Done" label `action.text`.
- Hit: keys 54 tall, the text button 44. Built as: `PinField` single-field variant; `Keypad` with a "Done" text key. Base: own markup.

### 6.88 Disclosure row card

- Anatomy: row card 72 (title, sub, trailing amount) with a text button "Status" (6.4) under the title column; the expanded content sits inside the same card below, padding 12.
- States: collapsed, expanded (`aria-expanded`); pressed as 6.0.
- Roles and tokens: card `surface.card`; text as 6.10.
- Hit: the text button 44. Built as: new `DisclosureRow`. Base: own markup.

### 6.89 Autosize text field

- Variant of 6.21 (text field).
- Anatomy: the value wraps by character; the trailing slot is centred vertically.
- Sizes: 56 for one line, 76 for two (16 + 22 + 22 + 16); at most 2 lines.
- Use: address fields. Built as: `TextField` autosize variant. Base: own markup.

### 6.90 Pinned actions accessory slot

- Variant of 6.6 (pinned bottom action area).
- Anatomy: content anchored above the buttons that moves with them and with the keyboard: a balance line, a chip row, an address pill.
- Sizes: gaps from the button top: footnote 12; chips 12 above the footnote; balance line 8 above the chips; address pill 12 above the button.
- Built as: `PinnedActions` accessory slot. Base: own markup.

### 6.91 Editable value row

- Variant of 6.16 (value row).
- Anatomy: a trailing pencil 16 `text.tertiary`; the whole row is pressable and returns to the step that owns the value.
- Sizes: 56, inside a one-row group (6.14).
- Hit: the row (the pencil 44). Built as: value row (facts or list) with an edit variant. Base: own markup.

### 6.92 Status page header

- Variant of 6.50 (page sheet header).
- Anatomy: a band with no controls, a drag zone only; the page's own Close dismisses.
- Sizes: band 56; the status disc 80 sits 40 below the band.
- Use: progress and result pages of a page sheet. Built as: `SheetHeader` variant with no controls. Base: own markup.

### 6.93 Address well

- Anatomy: card with a label row-sub `text.secondary`, the full address in body, tabular, `break-all`, `text.primary`, and a trailing copy icon button 20 at the top right (9.8 copy behaviour).
- Sizes: padding 16, radius 16; about 100 tall for two lines.
- Roles and tokens: `surface.card`.
- Hit: the copy button 44. Built as: new `AddressWell`. Base: own markup.

### 6.94 Amount input

- Variant of 6.23 (amount entry): its input.
- Anatomy: the hero amount as an input on the system decimal pad (`inputmode="decimal"`); the keypad (6.59) never serves an amount; the converted line stays below it.
- States: as 6.23. Roles and tokens: value `text.strong`, caret `action.primary`, placeholder `text.tertiary`.
- Built as: `AmountEntry`. Base: own markup.

## 7. Patterns

### 7.1 List page

Header (root or pushed) → optional chip row (pills 32, 8 gap, 12 below the
header) → row cards at pitch 80 or grouped cards → footer text button or
disclaimer footnote 28 below the last row → bottom pad: tab bar + 24. Infinite
lists load 20 more at 400 from the end; a loading tail is 2 skeleton rows.

### 7.2 Form

A sheet or a pushed page; fields stacked with 16 between field groups and 8
between label and field; a pinned primary button, disabled until the form is
valid. Errors appear on blur or on submit, never while the first value is being
typed. The first field autofocuses only in sheets opened by an explicit "add" or
"import" action.

### 7.3 Amount entry, review, confirmation

Step 1: amount entry (6.23) + a pinned "Review", disabled until the amount is
> 0 and ≤ the balance. Step 2: review as a pushed sheet page: hero summary (logo
64, amount title-2), facts card, pinned button pair Cancel / Confirm. Step 3:
progress, then the result (7.4). Review pushes, never replaces; Confirm signs and
moves to step 3. When the fee asset's balance is below the estimated fee, the
review shows a warning notice (6.41) and Confirm stays enabled.

### 7.4 Progress, then success or failure

Progress: disc 80 accent with a spinner 32 inside, title-2 "sending" wording
slot, callout sub. Success: disc 80 `--color-status-success-muted` with a tick
40, title-2, facts card (amount, to, network fee, hash row 9.8), pinned "Done"
primary + text button "View on explorer". Failure: disc 80 danger soft with a
cross 40, title-2, an error box with the reason, pinned pair "Close" / "Try
again". The progress shows for at least 600 ms; success replaces progress with a
200 cross-fade.

### 7.5 Destructive confirmation

A bottom sheet: disc 56 danger, title-3, callout explanation, optional checkbox
"I understand" gating the button, pinned destructive pair (Cancel secondary /
destructive, gap 12). The destructive button stays disabled until the checkbox
is on, where there is one.

### 7.6 Explanation page with actions

A sheet or page: art slot or disc 80 centred 40 below the header, title-1 24
below, callout `text.secondary` 12 below (centred, max 311 = W − 64), bulleted
facts (icon disc 40 + body) 32 below, 3 bullets at most; pinned primary (+ text
button).

### 7.7 Onboarding frame

No tab bar and no header except back (44) and the step indicator (6.53);
content top 24 below the header; title-1 + callout; pinned primary at the bottom
rule. The welcome page is the carousel + dot pager + vertical button pair. Back
on step 1 returns to welcome.

Onboarding hold: while the finishing steps run after the wallet exists (set PIN,
passkey opt-in, all done), the shell keeps the onboarding frame mounted
(`holdOnboarding`) although the wallet is ready; "Open wallet" releases it.

### 7.8 Search with focus state

The search state of section 5.2; results replace the content; a recent-searches
list (rows 56) while the field is empty; no results → empty state (6.48) with
the "no results" slot. Results debounce 250 ms.

### 7.9 Sheets stacked on sheets

At most 2 page sheets; a bottom sheet may sit over a page sheet; each lower page
sheet scales to 0.94 and dims by `overlay.scrim` at 0.4. Dismissing the top one
returns focus to its trigger.

### 7.10 Row long-press action sheet

A press of 500 ms, or a `contextmenu` event, on a token row card (6.9) opens an
action sheet (6.44) for that token, with `navigator.vibrate(8)` where supported.
The press feedback of 6.0 starts at 120 ms, so that a tap still reads as a tap.

### 7.11 Balance block

Hero amount (hero-amount), the change row 8 below, then the price line: footnote
(14/18) `text.secondary`, centred, 8 below the change row.

### 7.12 Masked figures

While the balance is hidden: totals show "••••••"; row values, amounts and
changes show "••••"; change chips are hidden; the price line keeps its symbol and
masks the figure. The hidden state lives in memory for the session.

## 8. Content rules

| Item | Rule | Example |
|---|---|---|
| Fiat | currency symbol prefix, 2 decimals, grouping by locale; ≥ 1,000,000 stays full in balances and is compact "1.2M" in rows | $1,234.56 |
| Tiny fiat | below 0.01 shows "<$0.01"; prices print in full significant digits up to 8 | $0.000000291 |
| Token amount | up to 6 significant decimals, trailing zeros trimmed, symbol after a space | 0.0425 PAX |
| Percent | 2 decimals, sign always shown, U+2212 for minus, no space before % | +2.15% |
| Change sign colour | > 0 success, < 0 danger, = 0 secondary | — |
| Address short form | first 8 (with 0x) + "..." + last 6, proportional font | 0x1dE2Ee...3610f7 |
| Address in rows | first 6 + "..." + last 4 | 0x1dE2...10f7 |
| Names | one line, end ellipsis; amounts never truncate; the name column yields first | — |
| Hash short form | first 10 + "..." + last 8, `font-variant-numeric: tabular-nums` | — |
| Dates (lists) | group headings "Today", "Yesterday", then "Mon, 30 Nov", then "30 Nov 2025" for past years | — |
| Times | relative under one hour ("5 min ago"), then the 24 h clock of the locale | — |
| Placeholders | the wallet's own words in a wording file; the amount placeholder is "0" | — |
| Wording slots | `empty.<view>`, `loading.<view>` (aria only), `error.<view>.title/body/retry`, `toast.<event>`; every visible string comes from the wallet's own copy | — |
| Case | sentence case for titles, buttons and rows; upper case only for eyebrows | — |
| Numbers in amounts | tabular figures | — |

## 9. Security, prompt and flow components

Every item below is built only from the parts of section 6.

### 9.1 PIN keypad and PIN field

| Part | Specification |
|---|---|
| PIN field | 6 cells in one row, centred, each 44 x 56, radius 12, gap 8, fill `surface.control`; a filled cell shows a 14 dot `text.strong`; the current cell has a stroke 1.5 `action.primary`; error: every stroke `status.danger` + a shake of 3 x 8 pt over 300 ms + an error line below. A PIN that is set or changed has exactly 6 digits; the wallet then records a non-secret marker, outside the vault, that the PIN has six digits, cleared when the wallet or the device lock is removed. An existing PIN (lock screen, proof prompt, change PIN, device PIN, turning the device lock off) is entered with the 6-cell field and automatic submit when the marker is present, and with the single-field variant (6.87) when it is absent, since a PIN set earlier may have 6 to 12 digits: one field 56 tall, radius 14, `surface.control`, dots 14 with gap 16, submitted with the "Done" key. |
| Keypad | 4 rows x 3 keys, key (W − 48)/3 x 54, gap 8, radius 12, fill `surface.control`, pressed `surface.pressed` (no scale); digits keypad-digit 28/400; bottom row: biometric key (icon 28, hidden when unavailable) / 0 / delete (icon 24); a long press on delete clears. Single-field variant: bottom row "Done" (text key, bottom-left, enabled from 6 digits) / 0 / delete; a passkey proof, where available, is a text button under the field (6.87). The keypad serves PIN entry only. |
| Placement | title title-2 40 below the top inset; sub callout 8 below; PIN field 32 below; keypad bottom 16 above the bottom inset |
| Behaviour | no system keyboard; a haptic per digit where supported; in the 6-cell field the 6th digit submits automatically; a wrong PIN counts as a failure the same way in both variants; setting a PIN asks twice ("enter", "confirm"); a mismatch resets the confirm step with an error; a PIN of one repeated digit or a sequence is refused with an error line |
| Lockout | the wallet's existing ladder: no wait below 5 failures; the fifth failure waits 30 s, the sixth 60 s, the seventh 5 min, the eighth 15 min, every further failure 1 h. The caller passes the wait in seconds; the PIN field only formats it (6.71) as a footnote in `status.danger`; the keypad is disabled during the wait |
| Built as | new `PinField`, new `Keypad`; cell logic from `input-otp.tsx`, own markup |

### 9.2 Lock screen and proof prompt

| Part | Specification |
|---|---|
| Lock screen | full screen `surface.raised`, z 110; `brand-mark` slot 64 at 96 below the top inset; account avatar 40 + name body-strong 24 below; PIN field + keypad (9.1) |
| Biometric or passkey variant | on open, the platform prompt starts automatically once; behind it the screen shows disc 80 accent with a face, fingerprint or passkey glyph 40, title-2 "unlock" slot, a pinned primary "Use <method>" and text button "Use PIN"; a cancelled prompt leaves the button; 3 failures switch to the PIN |
| Proof prompt (protected actions) | used by show recovery phrase, show private key, remove wallet, adding or removing a passkey and turning off the device lock; the PIN entry follows 9.1 (6-cell field or single-field variant by the marker); bottom sheet with grabber: disc 56 accent with the method glyph 32, title-3, callout reason (which action), primary "Confirm with <method>", text button "Use PIN" → PIN field + keypad in the same sheet (content swap); cancel = drag or X; the result returns to the calling flow |
| Built as | new `LockScreen`, new `ProofPrompt` |

### 9.3 Auto-lock choice

Settings → Security → "Auto-lock" navigation row with its value; it pushes a
tick list (6.19) of the wallet's `IdleMinutes` values 1, 5, 15, 30: rows "1
minute", "5 minutes" (default), "15 minutes", "30 minutes"; a footnote under the
group explains the rule; a selection saves at once and fires a toast. Values
come from the wallet session's `IdleMinutes`.

### 9.4 Phrase entry and word count

| Part | Specification |
|---|---|
| Word count | segmented selector (6.28) 12 / 24 at the top (`generateLocalPhrase(words?: 12 \| 24)`) |
| Grid | 2 columns, gap 8, inset 16; each word field 44 tall, radius 12, `surface.control`; index micro 12 `text.tertiary` at inset 12, word body 17 at inset 40 |
| Live validation | each word is checked against the word list on blur and on space: valid = no change; unknown = stroke 1.5 `status.danger` + index in `status.danger`; the whole-phrase checksum is checked when every field is full: error box (6.41) with the "invalid phrase" slot |
| Paste | a paste pill (6.24) above the grid splits on whitespace into the fields and sets the count by the word total |
| Keyboard | `autocapitalize="none"`, `autocomplete="off"`, `spellcheck="false"`; space and return move to the next field; a suggestions row of up to 3 chips (6.26) above the keyboard matches the prefix |
| Action | pinned "Import" primary, disabled until every field is valid |

### 9.5 Phrase confirmation

Three random positions in sequence: title-3 "word #n" slot, then 6 chips (6.26)
in a 3 x 2 grid of (W − 48)/3 x 44 to pick from. A right pick turns the chip
`--color-status-success-muted` for 300 ms, then the next position follows; a
wrong pick turns it `--color-status-danger-muted` with a shake, and it stays. A
step indicator (6.53) counts the 3 picks; there is no skip button.

### 9.6 "All done" landing

The onboarding frame without back: `success-art` disc 80 success at 120 below
the top inset; title-1; callout; 2 bullets (disc 40 + body); pinned primary
"Open wallet" → `?screen=portfolio` (replace).

### 9.7 Pending and failed transaction states

| Place | Pending | Failed |
|---|---|---|
| Activity row (6.10) | status badge = spinner 16 on `--color-status-warning-muted`; sub row-sub "Pending" `status.warning`; sorted at the top of "Today" | badge cross 16 on `--color-status-danger-muted`; sub "Failed" `status.danger`; amount `text.tertiary`, no strikethrough |
| Transaction detail sheet | disc 80 warning soft + spinner 32; title-2; facts card; hash row (9.8); text button "Speed up", hidden unless supported | disc 80 danger soft + cross 40; error box with the reason; pinned "Try again" primary (opens the prefilled send form) |
| Live update | pending rows poll; on confirmation the row cross-fades (200) to the normal row and a toast fires | — |

### 9.8 Transaction-hash row and copy controls

A value row (6.16) of 56: label "Transaction" `text.secondary`; value the hash
short form (section 8) body-strong; a trailing copy icon button 20 (44 hit),
then an external-link icon button 20 (44 hit). Copy swaps the icon to a tick 20
`status.success` for 1500 ms and fires the "copied" toast slot. The same copy
control serves the address pill (6.40) and the show-key page (9.16).

### 9.9 Site-connection prompt

A bottom sheet, large detent, not dismissible by scrim or drag: site icon 56
(radius 14, `surface.control` fallback) + site name title-3 + origin row-sub
`text.secondary`, centred; the account row (6.11) of the connecting account; a
facts card "This site can" with 3 rows (view address, request approvals, see
balance) as icon 20 + body; an info box when the origin is new; pinned pair
"Cancel" / "Connect".

### 9.10 Message-signing and transaction-approval prompts

| Prompt | Specification |
|---|---|
| Message signing | header as 9.9; message card in a `surface.base` well, radius 14, padding 16, body 15/20 in the system face, max height 240 then scrolls; typed data shown as value rows; a warning box when the message is not readable text; pinned pair "Reject" / "Sign" |
| Transaction approval | header as 9.9; hero: amount title-2 + fiat callout; facts card: from, to (short form), network, network fee, total; simulation result rows (balance changes ± in success or danger); a warning box for unlimited approvals and unknown contracts; a danger error box when the simulation fails ("this will likely fail" slot), with the primary disabled so that only "Reject" remains |
| Stack | each prompt is a sheet over the current view; a second prompt queues behind it (count badge 13 in the header trailing slot) |

### 9.11 Error page, failed list state, collectibles grid

| Part | Specification |
|---|---|
| Error page (`ErrorState`, `NetworkErrorScreen`) | disc 80 danger soft + alert 40; title-2; callout; pinned primary "Try again" (loading state while retrying) + text button "Go to wallet" |
| Failed list | in place of the rows: an error box (6.41) with a trailing text button "Retry"; cached rows, if any, stay above it with a footnote "last updated <time>" |
| Collectibles grid | 2 columns, tile (W − 40)/2 square, gap 8, radius 14, `surface.card`, image cover; name row-sub-strong 8 below, collection row-sub `text.secondary`; collection header rows 56 as a group; empty → empty state; loading → skeleton tiles |

### 9.12 Swap button states and errors

| State | Pinned primary label slot | Look | Extra |
|---|---|---|---|
| No amount | "Enter an amount" | disabled | — |
| Insufficient balance | "Insufficient <symbol>" | disabled | the amount entry's converted line in `status.danger` |
| Quoting | "Getting best price" | loading (spinner) | quote rows as skeleton |
| Ready | "Review" | primary | — |
| Price impact above 1 % | "Review" | primary | warning box above the button, "high price impact" slot with the percent |
| Price impact above 3 % | "Swap anyway" | destructive | danger box; the review needs the checkbox "I understand" |
| No route | "No route" | disabled | info box "no route" slot + text button "Change token" |
| Network fee above the balance | "Not enough for fees" | disabled | error line under the facts |

### 9.13 Custom slippage field and token chooser search

| Part | Specification |
|---|---|
| Slippage presets | 0.25, 0.5, 1 and 2 % on the preset selector (6.28); the default is the wallet's existing one; the header chip shows the active value |
| Custom slippage | the "Custom" segment of the preset selector turns in place into a text field 36 tall (radius 10, `surface.control`, `inputmode="decimal"`, suffix "%"); valid 0.01–5; below 0.5 % or above 3 % a warning box under the selector; above 5 an error line; Confirm disabled while invalid. A value that is no preset sits in the custom field and no preset is selected |
| Token chooser (swap only) | bottom sheet, large detent: title-3 per side, "You pay" or "You receive"; the sheet search field (6.22, 48) fixed under the title; a chip row of 4 popular tokens; a list of token rows 64 (logo 40, name, balance); search by name, symbol or pasted address; no results, or a pasted address that matches no listed token → empty state (6.48) |

### 9.14 Add-or-connect option list and import forms

| Part | Specification |
|---|---|
| Option list | page-sheet page `?screen=accounts&page=add`, pushed from the accounts sheet's "Add or connect" button, shown under the wallet's existing condition only: grouped cards with navigation rows 72 (disc 40 + title body-strong + sub row-sub): "Create a new wallet", "Restore with a recovery phrase", "Import a private key"; a "Browser wallet" group with one row per browser wallet found |
| Import phrase | section 9.4 |
| Import private key | multiline text field 120, `autocomplete="off"`, paste pill, eye toggle (masked by default with the blur of 9.16); pinned "Import" |

### 9.15 Per-network address list

The receive page sheet root: a list of row cards 72 (network logo 40, network
name body-strong, address short form row-sub); trailing copy icon button 20 and
QR icon button 20 (each 44 hit). A tap on a row pushes the receive page: QR card
(6.39) + address pill (6.40) + pinned "Share".

### 9.16 Show-phrase and show-key pages

A pushed sheet page after the proof prompt: a warning box at the top ("never
share" slot); the phrase grid (9.4 layout, read-only) or the key card
(`surface.base` well, radius 14, body 15 tabular, padding 16), covered by blur
12 + `overlay.glass` with a centred eye icon 24 + "Tap to reveal" body-strong. A
tap reveals (the reveal transition); the content hides again after 60 s or on
leaving. A copy button (secondary) under the content copies and clears the
clipboard after 60 s where supported. Leaving the page, or the page turning
hidden, clears the content.

### 9.17 Remove-wallet confirmation

The destructive confirmation pattern (7.5): disc 56 danger + trash 32; title-3;
callout naming the account; checkbox "I have my recovery phrase"; destructive
pair "Cancel" / "Remove", Remove disabled until checked; then the proof prompt;
then a toast, and the accounts sheet returns.

### 9.18 Keyboard behaviour

As section 4.3: the pinned action area 8 above the keyboard; the tab bar hidden;
the focused field kept 16 above the pinned area. The page never zooms (input
text ≥ 16; the wallet's field text is 17). `interactive-widget=resizes-content`
on Android, a `visualViewport` listener on iOS.

## 10. Theme delivery

The Appearance choice keeps System, Light and Dark. The dark set is the scheme
the render check matches and pins; the theme delivers complete light values
(section 10.2), so that a light render is legible with no missing token.

### 10.1 Files

All paths are under `apps/wallet/`.

| File | Add | Change | Remove |
|---|---|---|---|
| `src/theme/schema.ts` | `'pressed'` in `SurfaceToken` and `SURFACE_TOKENS`; `'text'` in `ActionToken` and `ACTION_TOKENS`; `statusSoft: Record<StatusToken, string>` in `ThemePalette` (outside `ThemeColors`) | — | — |
| `src/theme/catalogue.ts` | dark `surface.pressed` #282C34, `action.text` #6B92FF, `statusSoft` (the four rgba 0.14 values of section 2); light `surface.pressed` #E1E6EC, `action.text` #294DDA, light `statusSoft` (section 10.2) | dark surfaces base #0B0C10, raised #111319, card #171A21, control #1E222B, overlay #1E222B; the text, action, status, border and overlay values of section 2; canvas #111319; every `var(--color-ios-…)` value becomes a literal | every `var(--color-ios-…)` use in the catalogue |
| `src/theme/resolve.ts` | — | `--color-status-<s>-muted` = `statusSoft[s]`; `--color-action-text` = `action.text`; `--color-control-accent` = `action.text`; `--elevation-card` = `none` | — |
| `src/theme/tokens.ts` | `--font-size-N` and `--line-height-N` for 12, 14, 16, 17, 20, 24, 28, 52 (rem = N/16) with the line heights of section 3; `--radius-4/8/10/12/14/16`; `--size-tab-bar` 3.25rem; `--size-band` 3.5rem; `--size-row` 3.5rem; `--size-row-card` 4.5rem; `--size-button` 3rem; `--size-hit` 2.75rem; `--color-qr-light` #FFFFFF, `--color-qr-dark` #000000; the `--z-*` ladder of section 4.2, `--z-splash` 120 included | `--color-focus-ring` = `var(--color-action-primary)`; `--offset-focus-ring` 0.125rem | — |
| `src/theme/motion.ts` | `push` 0.35 + [0.2, 0.9, 0.1, 1]; `pop` 0.3; `sheetDismiss` 0.25 + [0.4, 0, 1, 1]; `keyboard` 0.25 + [0.17, 0.59, 0.4, 0.77] | — | nothing (`fast`, `normal`, `slow`, `settle`, `quick`, `fade`, `ease`, `springMotion`, `drawerSpringMotion` stay) |
| `tailwind.config.ts` | `pax.pressed` = `var(--color-surface-pressed)`; the `size-N` font list becomes [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 20, 22, 24, 28, 32, 42, 45, 52] with per-size line heights | — | — |
| `src/app/globals.css` | the Konsta re-point block of section 10.3, after the Konsta theme import; the column rule on the shell's outer column element: `max-width: 30rem; margin-inline: auto`, and `body { background: var(--color-surface-base) }` | — | the opacity-modified text classes and fill-only control rules of section 10.5, as their components are rebuilt |
| `src/theme/KonstaRoot.tsx` | — | stays `App theme="ios" dark safeAreas`; no Material variant for the look | — |
| `src/theme/ios-theme.test.tsx` | — | the surface assertions become a house-palette test (values = the catalogue literals; on-primary #0B0C10 dark; `--color-action-text` = `action.text`); the test names this brief as the reason | the "surfaces follow Konsta's iOS library" assertions |
| `src/theme/resolve.test.ts` | — | expected base #0B0C10, raised #111319, text-primary #F2F4F8, action-primary #4F7DFF, primary-muted rgba(79, 125, 255, 0.14) | — |
| `src/theme/schema.test.ts` | cases: every text token, `action.text` and each status on every surface including pressed ≥ 4.5; on-primary on primary ≥ 4.5; each status on its soft tint, composited, ≥ 4.5; `ACTION_TOKENS` has `text`; `SURFACE_TOKENS` has `pressed` | — | — |
| `src/components/ui/visual-system.acceptance.test.ts` | exports `ButtonPair`, `PinnedActions`, `IconButton`, `ActionTile`, `ListGroup`, `ListRow`, `SearchField`, `Chip`, `Radio`, `Checkbox`, `Avatar`, `TokenLogo`, `IconDisc`, `ChangeChip`, `Notice`, `FactsCard`, `ActionSheet`, `SheetHeader`, `Spinner`, `Progress`, `PinField`, `Keypad`, `StatusPill`, `FootnoteLink`, `OrDivider`, `TokenLogoPair`, `RankMedal`, `FieldStatus`, `SectionHeader`, `Badge`, `SelectField`, `DisclosureRow`, `AddressWell` added to the required list | — | nothing: the border and glow bans stay; strokes use inset box-shadow |
| `src/theme/literal-scan.test.ts` | — | — | nothing (every literal lives in `src/theme/**` and `globals.css`) |

### 10.2 Light values

The light values are complete: every token of the schema has one, and a light
render shows no missing token.

| Token | Light |
|---|---|
| canvas, `surface.base` | #F7F8FA |
| `surface.raised`, `surface.card`, `surface.overlay` | #FFFFFF |
| `surface.control` | #EFF2F7 |
| `surface.pressed` (new) | #E1E6EC |
| `text.strong`, `text.primary` | #0E1016 |
| `text.secondary` | #4B5262 |
| `text.tertiary` | #5D6679 |
| `text.disabled` | #98A2B3 |
| `action.primary` | #2B4FDA |
| `action.primary-muted` | rgba(43,79,218,0.10) |
| `action.on-primary` | #FFFFFF |
| `action.text` (new) | #294DDA |
| `status.success` / `danger` / `warning` / `info` | #087645 / #C22C33 / #945700 / #2C5282 |
| `statusSoft` success / danger / warning / info | rgba(14,143,85,0.10) / rgba(209,52,59,0.10) / rgba(180,106,0,0.10) / rgba(44,82,130,0.10) |
| `border.subtle`, `border.separator` | rgba(16,18,24,0.08) |
| `border.strong` | rgba(16,18,24,0.55) |
| `overlay.scrim` | rgba(11,12,16,0.40) |
| `overlay.glass`, `overlay.nav` | rgba(255,255,255,0.85) |
| `overlay.shimmer` / `shimmer-strong` | rgba(33,34,38,0.04) / rgba(33,34,38,0.06) |

All rgba values are written as `rgba(r, g, b, 0.xx)`, the form `contrast.ts`
parses.

### 10.3 Konsta re-point block (`globals.css`)

The block re-points Konsta's colour slots to the wallet tokens. It lives in
`globals.css`, never in `themeStyleSheet` (whose test forbids `--color-ios` and
`--color-brand` names). Light and dark resolve through the same `var()`, because
the wallet tokens already switch per theme.

```
@theme { /* after @import 'konsta/react/theme.css' */
  --color-ios-light-surface: var(--color-surface-base);      --color-ios-dark-surface: var(--color-surface-base);
  --color-ios-light-surface-1: var(--color-surface-raised);  --color-ios-dark-surface-1: var(--color-surface-raised);
  --color-ios-light-surface-2: var(--color-surface-card);    --color-ios-dark-surface-2: var(--color-surface-card);
  --color-ios-light-surface-3: var(--color-surface-overlay); --color-ios-dark-surface-3: var(--color-surface-overlay);
  --color-ios-light-surface-variant: var(--color-surface-control); --color-ios-dark-surface-variant: var(--color-surface-control);
  --color-ios-light-surface-1-shade: var(--color-surface-pressed); --color-ios-dark-surface-1-shade: var(--color-surface-pressed);
  --color-ios-light-surface-1-tint: var(--color-surface-pressed);  --color-ios-dark-surface-1-tint: var(--color-surface-pressed);
}
:root { --k-color-primary: var(--color-action-primary); --k-color-ios-primary: var(--color-action-primary);
        --k-color-ios-primary-tint: var(--color-action-text); --k-color-ios-primary-shade: var(--color-action-primary);
        --k-hairline-color: var(--color-border-subtle);
        --color-ios-light-glass: var(--color-overlay-glass); --color-ios-dark-glass: var(--color-overlay-glass); }
```

`--color-brand-primary` takes one static value only (Konsta's plugin emits a
fixed `:root` rule); the `--k-color-*` re-points are what make the accent follow
the theme.

### 10.4 Konsta slots

The Konsta components named in section 6 (`Toggle`, `Radio`, `Checkbox`,
`Preloader`, `Progressbar`) read `--k-color-*` and `--color-ios-dark-*`; the
`globals.css` block of section 10.3 re-points them to the wallet tokens. Each
such component is checked in a render for untokenised greys (`text-black/45`,
`dark:bg-white/10`, `bg-black/50`); a grey found is overridden by a class on the
component, never by a new global rule.

### 10.5 Values outside the theme

- Text with an opacity modifier (`text-…/50`, `/30`, `/70`, `/80`) fails the
  contrast rule under any palette; a rebuilt component uses `text.secondary` or
  `text.tertiary` instead. Known sites: `widgets/settings/SettingsWidget.tsx`,
  `widgets/tokenDetail/PriceChart.tsx`, `widgets/txDetail/TxDetailWidget.tsx`,
  `widgets/pns/PNSWidget.tsx`, `widgets/contacts/ContactsWidget.tsx`,
  `widgets/swap/SwapSettingsView.tsx`, `widgets/swap/SwapMainView.tsx`,
  `widgets/send/ContactPickerSheet.tsx`.
- A control judged by its fill alone (no drawn text, icon or placeholder: an
  empty field, a bare toggle or slider) cannot reach 3:1 against a dark-step
  surface; it carries the `border.strong` boundary (section 1.5) or a label,
  placeholder or icon inside.

## 11. Render-check consequences

The render check is `tools/ui-check/surfaces/wallet.json`.

| Item | Change | Reason |
|---|---|---|
| `typeScale` | add 17, 28, 52 → `[8,9,10,11,12,13,14,15,16,17,18,20,22,24,28,30,32,42,45,52]` | section 3 |
| Primary nav selectors | `nav[aria-label="Primary"] button[aria-label=Settings]` removed; Wallet, Swap, Activity, Discover kept in that order; new selector `header button[aria-label="Accounts"]` opens the accounts sheet | section 5.1 |
| Settings reach | every check that clicked the Settings tab now loads `?screen=settings`, or clicks the header account button and then the gear | section 5.3 |
| Touch rule | unchanged (44 up to 834); every control drawn small (search 36, chip 32, icon button 36, segment 32, compact button 36, paste pill 32) reaches 44 by transparent padding, which the check measures | section 1.4 |
| Contrast | unchanged; the palette passes every computed pair; no text carries an opacity modifier | section 2 |
| Geometry | the stored geometry widths stay as they are today; the stored geometry of every rebuilt view is recorded again in one pass after its wave lands; the initial state of `wallet-shell` stays the signed-out welcome | — |
| Step kinds | exactly one additive step kind, `reload`, which reloads the page within a check; it reaches the lock screen (a stored wallet shows the lock after a reload); no other change to the check tool | section 4.7 |
| Scheme | the dark scheme is matched to this brief and pinned; a light render is legible with no missing token | section 10 |
| States a rebuilt view still exposes | signed-out welcome, unlocked portfolio, each tab root, `?screen=settings`, the send sheet, the receive sheet, the transaction-detail sheet, swap review, an open bottom sheet (token chooser), an open dialog, a visible toast, loading (skeleton) and the failed list state, the lock screen (reached with `reload`) | section 5.6 |
| Ids and texts | the element ids and labels the check's steps use stay on the rebuilt element of the same role: `#send-amount`, `#send-recipient`, `#pax-swap-amount`, `#pns-search`, `#contact-name`, `#contact-address`, `#contact-note`, `#signin-email`, `#signin-code`, `[aria-label="Select pay token"]`, `[aria-label="Select receive token"]`, `[aria-label="Add Contact"]`, `[aria-label="Edit Contact"]`, `[aria-label="Delete Contact"]`, `button[aria-label="Back"]`, `[data-group="theme"] [data-option="system"]`; a renamed visible text or label updates its selector in the same task | — |
| Viewing widths | a rebuilt view is looked at at 320, 375, 390, 430 and 834: no sideways scroll; at 834 the column is 480 wide and centred | section 1.1 |
| Motion | the reduced-motion run shows no slide and no scale | section 5.5 |

## 12. Addresses and view files

### 12.1 Addresses

Every route of the wallet. Paths are under the wallet's base path. Kinds: **tab
root** (section 5.1), **pushed page** (in a tab stack), **page sheet** (a page
sheet's root), **page-sheet page** (a `page` frame pushed inside a page sheet),
**page outside the shell** (a full-screen frame with no tab bar), **legacy**
(an address that keeps working by replacing itself). A `page` path matches
`^[a-z0-9-]+(/[a-z0-9-]+){0,2}$`. Bottom sheets, dialogs, popovers and the
scanner overlay have no address: they live in history state under an overlay id
(section 5.6), and a reload shows the view under them.

| # | Route | Kind | URL form | Reload or cold link recovers to |
|---|---|---|---|---|
| 1 | `portfolio` | tab root | bare URL or `?screen=portfolio` | the Wallet tab |
| 2 | `swap` | tab root | `?screen=swap` (no parameters) | the Swap tab with the default pair |
| 3 | `transactions` | tab root | `?screen=transactions` | the Activity tab |
| 4 | `discover` | tab root | `?screen=discover` | the Discover tab, search closed |
| 5 | `token-detail` | pushed page | `?screen=token-detail&token=<id>[&symbol=<symbol>]` | Wallet root → token detail; back replaces to `portfolio`; without `token`: `portfolio` |
| 6 | `discover-tokens` | pushed page | `?screen=discover-tokens` | Discover root → token rankings |
| 7 | `pns` | pushed page | `?screen=pns` | Discover root → Names; back replaces to `discover` |
| 8 | `pns` › `register` | pushed page | `?screen=pns&page=register` | Discover → Names → the registration in progress, resumed from its journal; with none, the Names root |
| 9 | `pns` › `name/<label>` | pushed page | `?screen=pns&page=name/<label>`, `<label>` URL-encoded and matching `[a-z0-9-]+` | Discover → Names → the detail of `<label>.pax`; another label drops the page (Names root, URL replaced) |
| 10 | `accounts` | page sheet | `?screen=accounts` | the tab under it (`portfolio` by default) + the accounts sheet |
| 11 | `accounts` › `account` | page-sheet page | `?screen=accounts&page=account` | accounts sheet → account details |
| 12 | `accounts` › `add` | page-sheet page | `?screen=accounts&page=add` | accounts sheet → the add-or-connect list (9.14), under the wallet's existing condition |
| 13 | `settings` | page sheet inside the accounts host | `?screen=settings` | accounts host → Settings root; back returns to the accounts list |
| 14 | `settings` › `account` | page-sheet page | `?screen=settings&page=account` | accounts host → Settings → account details |
| 15 | `settings` › `preferences` | page-sheet page | `?screen=settings&page=preferences` | … → Preferences (currency, language) |
| 16 | `settings` › `preferences/currency` | page-sheet page | `?screen=settings&page=preferences/currency` | … → Preferences → currency list |
| 17 | `settings` › `preferences/language` | page-sheet page | `?screen=settings&page=preferences/language` | … → Preferences → language list |
| 18 | `settings` › `appearance` | page-sheet page | `?screen=settings&page=appearance` | … → Appearance |
| 19 | `settings` › `network` | page-sheet page | `?screen=settings&page=network` | … → Network |
| 20 | `settings` › `network/rpc` | page-sheet page | `?screen=settings&page=network/rpc` | … → Network → RPC |
| 21 | `settings` › `advanced` | page-sheet page | `?screen=settings&page=advanced` | … → Advanced |
| 22 | `settings` › `notifications` | page-sheet page | `?screen=settings&page=notifications` | … → Notifications |
| 23 | `settings` › `about` | page-sheet page | `?screen=settings&page=about` | … → About |
| 24 | `settings` › `security` | page-sheet page | `?screen=settings&page=security` | … → Security |
| 25 | `settings` › `security/pin` | page-sheet page | `?screen=settings&page=security/pin` | … → Security → Change PIN, at its first step |
| 26 | `settings` › `security/auto-lock` | page-sheet page | `?screen=settings&page=security/auto-lock` | … → Security → Auto-lock |
| 27 | `settings` › `security/device-lock` | page-sheet page | `?screen=settings&page=security/device-lock` | … → Security → Device lock |
| 28 | `settings` › `security/phrase` | page-sheet page | `?screen=settings&page=security/phrase` | … → Security with the proof prompt over it; on proof the page shows, covered; a cancel replaces to `page=security` |
| 29 | `settings` › `security/key` | page-sheet page | `?screen=settings&page=security/key` | as row 28, for the private key |
| 30 | `settings` › `contacts` | page-sheet page | `?screen=settings&page=contacts` | … → Contacts |
| 31 | `settings` › `contacts/new` | page-sheet page | `?screen=settings&page=contacts/new` | … → Contacts → new contact |
| 32 | `settings` › `contacts/edit/<id>` | page-sheet page | `?screen=settings&page=contacts/edit/<id>`, `<id>` matching `[a-z0-9-]+` | … → Contacts → edit; an unknown id replaces to `page=contacts` |
| 33 | `send` | page sheet | `?screen=send[&token=<pax or contract>][&to=<address>][&amount=<decimal>][&chain=<chain id>]` | `portfolio` + the send sheet, opened at the first step still missing a valid value (token → recipient → amount → review); a `chain` other than the active network opens the token step with an error notice and never switches the network |
| 34 | `send` › `to` | page-sheet page | `?screen=send&page=to` | send root → recipient |
| 35 | `send` › `to/amount` | page-sheet page | `?screen=send&page=to/amount` | send root → recipient → amount, or the first step still missing a value |
| 36 | `send` › `to/amount/review` | page-sheet page | `?screen=send&page=to/amount/review` | send root → recipient → amount → review, or the first step still missing a value |
| 37 | `send` › `result` | page-sheet page (replaceState) | `?screen=send&page=result` | the progress or result of the stored submitted send; with none, replaced to `?screen=send` |
| 38 | `receive` | page sheet | `?screen=receive` | `portfolio` + receive: the network list, or the address page when there is one network |
| 39 | `receive` › `qr/<chain id>` | page-sheet page | `?screen=receive&page=qr/<chain id>` | receive list → the address page of that network |
| 40 | `tx-detail` | page sheet | `?screen=tx-detail&hash=<hash>` | `transactions` + the detail; back replaces to `transactions`; without `hash`: `portfolio` |
| 41 | `swap-review` | page sheet | `?screen=swap-review` | the review of the frozen quote; without one, replaced to `?screen=swap` |
| 42 | `swap-review` › `result` | page-sheet page (replaceState) | `?screen=swap-review&page=result` | the result of the swap in the journal; with none, replaced to `?screen=swap` |
| 43 | `manage-tokens` | page sheet | `?screen=manage-tokens` | `portfolio` + "Manage tokens" |
| 44 | onboarding | page outside the shell | bare URL; the step in `history.state.onboarding`: `welcome`, `embedded-signin`, `embedded-code`, `embedded-setup` (no history entry), `self-custody`, `create-phrase`, `create-confirm`, `restore-phrase`, `import-key`, `set-pin`, `passkey`, `all-done` | the wallet's state decides: the welcome when signed out, setup while connecting; a `?screen=` present is kept and applied once the wallet is ready; no phrase, key or PIN is ever in history |
| 45 | lock screen | layer over the shell (section 4.7) | URL unchanged, no history entry | a stored wallet shows the lock on reload; the address under it applies after unlock |
| 46 | `/auth/callback/` | page outside the shell | `/auth/callback/` | finishes a provider sign-in, then replaces to `/` |
| 47 | `/offline/` | page outside the shell | `/offline/` | the offline page; "Try again" returns to the shell |
| 48 | `/privacy/` | page outside the shell | `/privacy/` | the privacy page; back target `/` |
| 49 | `/account` | page outside the shell | `/account` | back target `?screen=settings&page=account` |
| 50 | `/account/history` | page outside the shell | `/account/history` | back target `/account` |
| 51 | `/account/plan` | page outside the shell | `/account/plan` | back target `/account` |
| 52 | `/surfaces/<id>` | page outside the shell | `/surfaces/exchange`, `/surfaces/bridge`, `/surfaces/launchpad`, `/surfaces/fees`, `/surfaces/web-data`, `/surfaces/inference` | back target `?screen=discover` |
| 53 | `contacts` | legacy | `?screen=contacts` | replaced (replaceState) to `?screen=settings&page=contacts` |

Legacy addresses and rules that keep working:

- `?screen=contacts` replaces itself to `?screen=settings&page=contacts`.
- `?screen=settings`, once a tab, opens the accounts sheet with Settings pushed.
- A `page` path not registered for its route is dropped: the route root shows and
  the URL is replaced.
- External navigation (the deep-link and push-navigation window events, the
  service-worker navigate message, `web+paxeer:` links normalised to the wallet
  path, same-origin URLs) applies the address by kind: a tab root switches tab; a
  pushed page closes clean sheets and pushes on its parent tab; a sheet closes
  clean sheets and opens. A bare route name takes its default; `token-detail`
  and `tx-detail` without their parameter fall back to `portfolio`. A dirty
  sheet first asks "Discard" / "Keep editing".

By kind (every registered route, with no shell edit):

| Kind | URL | History | Reload or cold link |
|---|---|---|---|
| tab root | `?screen=<tab>` (`portfolio`: bare) | replaceState | that tab |
| pushed page | `?screen=<name>[&page=<path>]` + parameters; each `page` frame is a pushed page of the same route | pushState | parent tab root → route root → page frames; back with depth 0 replaces to the parent frame |
| page sheet | `?screen=<name>[&page=<path>]` + parameters | pushState | the parent tab + the sheet with its page frames pushed |
| Settings | `?screen=settings&page=<path>` inside the accounts host | pushState | accounts host → Settings → page frames |

The URL carries only the top frame: the `screen` of the top sheet when a sheet is
open, else of the top stack frame, with its parameters and `page`. The whole
location lives in the history entry's state, so history back restores stacks
exactly.

A view registers a route of its own without a change to the shell: it calls
`registerShellRoute({screen, kind, parent, component, pages?, dirtyAware?})` at
module load from a file in its own widget directory, imported once from the
route registry; the route name goes into `SHELL_ROUTE_NAMES`, its kind into
`ROUTE_KIND` and its cold-link parent into `ROUTE_PARENT` in
`domains/shell/index.ts`. `pages` names the `page` paths the route accepts. The
URL form, the history mode and the reload behaviour follow from the kind.
Bottom sheets and overlays need no registration: `openOverlay(id)` pushes their
history entry.

### 12.2 View files

The per-view specification lives in six public view files beside this brief.
Each view file builds only from sections 1 to 11.

| File | Views |
|---|---|
| `views-first.md` | welcome, sign-in, wallet setup, auth callback, what's new, PWA prompts, offline, privacy, self-custody options, lock and unlock, set PIN, passkey opt-in, create, restore, import, all done |
| `views-shell-home-token.md` | the shell frame, background status, toasts, the Wallet tab, manage tokens, token detail |
| `views-send-receive.md` | the send sheet (token, recipient, scanner, amount, review, network fee, progress and result), receive |
| `views-swap-activity.md` | the Swap tab, token chooser, slippage, quote information, swap review and result, the Activity tab, transaction detail |
| `views-discover-names-contacts.md` | the Discover tab and its search, token rankings, Names (register, my names, name detail, name sheets), contacts list, contact form, delete contact |
| `views-settings-accounts.md` | settings sheet, accounts sheet, account pages, the six surface pages, the security section, show phrase, show key, remove wallet |
