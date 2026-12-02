# Wallet finish standard

Where this standard differs from `design-brief.md` or from a views document of this directory, this standard prevails.

This standard says how every view of the web wallet (`apps/wallet`) looks and behaves, on both interfaces and in both themes. Every rule is numbered and checkable. Each rule names the token, utility or kit piece that carries its value; a view uses that carrier and never a raw value.

Carriers:

- Colours, sizes, radii, type and layers: `apps/wallet/src/theme/catalogue.ts`, `apps/wallet/src/theme/tokens.ts`, exposed as utilities by `apps/wallet/tailwind.config.ts`.
- Motion: `apps/wallet/src/theme/motion.ts`.
- Shared class strings: `apps/wallet/src/components/ui/kit-styles.ts` (`HIT`, `PRESS_SCALE`, `STROKE_INPUT`, `HAIRLINE`, `SEPARATOR`, `FOCUS`, `FOCUS_INSET`, `TYPE`, `ROLE_SOFT`, `ROLE_INK`, `shortForm`, `signed`, `maskFigure`).
- Kit pieces: `apps/wallet/src/components/ui/index.ts`. Desktop overlays: `apps/wallet/src/components/ui/overlay`.
- Shell: `apps/wallet/src/components/shell` (phone and desktop frames).
- Variants: `apps/wallet/app/globals.css` (`phone:`, `desktop:`, `ios:`, `android:`, `kbd:`, `dense:`).

Measures are CSS pixels. "Phone" and "desktop" name the two interfaces, not devices.

---

## 1. Interfaces

1.1 There are two interfaces, phone and desktop. The window decides which one renders, not the device.

1.2 The phone interface is chosen when `INTERFACE_QUERY` matches (`(max-width: 767px), (pointer: coarse) and (max-height: 599px)`); otherwise the desktop interface renders. Source: `apps/wallet/src/theme/interface.ts`.

1.3 The decision is written before first paint by `interfaceBootstrapScript()` as `data-interface="phone|desktop"` on the root element. The server never renders anything interface-specific; `InterfaceGate` renders nothing on the server.

1.4 Interface styling uses only the `phone:` and `desktop:` variants or `useInterface()`. A width breakpoint never stands in for the interface choice.

1.5 When the window crosses the query, `InterfaceWatch` waits 400 ms after the last size change, then reloads into the other interface. It never reloads while a hold is open (`ShellApi.hold(reason)`) or while a form is dirty. It never reloads when the page itself came from a reload less than 30 s ago.

1.6 Every flow that holds input (an open sheet or dialog, a typed amount, a PIN in progress, a full-window flow) takes a hold for as long as it lives.

1.7 `data-input="keyboard|pointer"` is kept on the root: Tab sets `keyboard`, a pointer press sets `pointer`. The `kbd:` variant reads it.

1.8 `dense:` means the desktop interface at a window width of 1024 or more. Dense heights apply only through it.

## 2. Phone platforms

2.1 On the phone, `data-platform` is `android` when the user agent names Android; otherwise it is `ios`. Platform styling uses the `ios:` and `android:` variants or `usePlatform()`.

2.2 The component library root in `apps/wallet/src/theme/` follows the platform. On `android` the library draws its Android-styled components; on `ios` it draws its iOS-styled components.

2.3 Only the library's own controls change form between platforms: switch, radio, checkbox and progress indicator.

2.4 Every self-drawn piece is identical on both platforms, with the same measures, colours, type and spacing: tab bar, sheet shell, sheet header, amount cell, row groups, cards, notices, fields, main button, toasts, titles and the PIN row.

2.5 Glass (a translucent fill with a 20 blur) is used on `ios` only. On `android` the same shape is drawn on the raised sheet fill without blur (`android:bg-pax-raised-sheet android:backdrop-blur-none`).

2.6 The desktop interface always uses the iOS-styled library root, without touch ripples or press highlights. Library hover highlights are off on touch input.

## 3. Colour and surfaces

3.1 Colours come only from the `pax-*` utilities. A hex value, `rgb()`, `rgba()` or a palette class (`gray-*`, `blue-*` and so on) in a view is a failure.

3.2 Surface levels, from back to front:

| Level | Utility | Dark | Light |
|---|---|---|---|
| Page | `bg-pax-page` | #0A0C12 | #F0F3F8 |
| Container | `bg-pax-container` | #181C24 | #F4F7FD |
| Card | `bg-pax-card` | #1F232C | #FFFFFF |
| Control | `bg-pax-control` | #2F333D | #E7EAEF |
| Pressed | `bg-pax-pressed` | #3E424C | #E1E4E9 |
| Highest (grabber, track) | `bg-pax-container-highest` | #4C505A | #CFD2D6 |

3.3 The raised set is used inside every sheet, dialog and popover:

| Role | Utility | Dark | Light |
|---|---|---|---|
| Sheet | `bg-pax-raised-sheet` | #1F232C | #F0F3F8 |
| Card | `bg-pax-raised-card` | #2F333D | #FFFFFF |
| Control | `bg-pax-raised-control` | #3E424C | #E7EAEF |
| Pressed | `bg-pax-raised-pressed` | #585C67 | #E1E4E9 |

3.4 The popover fill (`bg-pax-popover`) equals the raised sheet in both themes.

3.5 Text:

| Role | Utility | Dark | Light | Use |
|---|---|---|---|---|
| Strong | `text-pax-strong` | #FFFFFF | #0E1016 | totals, titles |
| Primary | `text-pax-primary` | #F2F4F8 | #0E1016 | body, values |
| Secondary | `text-pax-secondary` | #A8B0BF | #4B5262 | labels, captions |
| Tertiary | `text-pax-tertiary` | #9AA3B4 | #5D6679 | placeholders, hints |
| Disabled | `text-pax-disabled` | #5C6475 | #98A2B3 | inert text only |

3.6 Action colours:

- Fill (`bg-pax-fill`): #2A68E6 dark, #2B4FDA light, with white text (`text-pax-on-fill`).
- Pressed fill (`bg-pax-fill-pressed`): #255CCA dark, #2646C0 light.
- Action text and focus ring (`text-pax-action-text`): #8FA9FF dark, #294DDA light.

3.7 Status roles, as text on its own container (`ROLE_INK` on `ROLE_SOFT`):

| Role | Dark text on container | Light text on container |
|---|---|---|
| Success | #2FD27D on #213C37 | #087645 on #E7F4EE |
| Danger | #FF6A66 on #3E2B33 | #C22C33 on #FAEBEB |
| Warning | #F5B544 on #3D372F | #945700 on #F8F0E6 |
| Info | #63B3ED on #293747 | #2C5282 on #EAEEF3 |

3.8 Each tone has one meaning:

- progress is info;
- a refusal or decline is warning, never danger;
- a failure is danger;
- done is success.

3.9 Lines. "Ink" below means rgba(16,18,24,a).

- Subtle border: alpha .06.
- Separator (`SEPARATOR`, `HAIRLINE`): white .16 dark, ink .24 light.
- Input boundary (`STROKE_INPUT`): rgba(235,238,245,.45) dark, ink .55 light.
- Strong border: white .40 dark, ink .55 light.

3.10 State layers are drawn over the surface, never as a new fill colour:

- dark: hover white .06, press white .10, focus white .14;
- light: hover black .05, press black .08, focus black .12.

3.11 Scrims:

- phone (`bg-pax-scrim`): black .50 dark, black .40 light;
- desktop (`desktop:bg-pax-scrim-desktop`): black .56 dark, rgb(18 19 23 / .32) light, with a 2 blur.

3.12 Glass is rgba(47,51,61,.60) dark and white .75 light, with a 20 blur, on `ios` only (rule 2.5).

3.13 Only floating pieces cast a shadow: popover, dialog, toast and flip disc. They use `shadow-float` (`0 8px 24px -8px`, alpha .60 dark, .18 light). Cards and sheets never cast a shadow.

3.14 A token without an icon shows a disc of #5C6370 (`bg-pax-token-fallback`) with white initials.

3.15 Both themes are complete. Every view is checked in dark and light; a colour that only works in one theme is a failure.

## 4. Contrast

4.1 All text reaches at least 4.5:1 against what is actually behind it. This includes secondary and tertiary text on page, card, control and raised card.

4.2 Status text reaches at least 4.5:1 on its own tone container.

4.3 An input boundary reaches at least 3:1 against its surface.

4.4 The focus ring reaches at least 3:1 against both neighbouring colours.

4.5 Contrast is computed on the composited colour, with state layers, glass and scrims included.

4.6 Disabled text (`text-pax-disabled`) is exempt only on a control that cannot be used. The disabled main button follows rule 11.5 instead.

## 5. Type

5.1 Text uses the system font stack in `fontFamily.sans` of `apps/wallet/tailwind.config.ts`. Monospace (`font-mono`) is used only for addresses, hashes and codes.

5.2 The size ramp is closed. A size not on the interface's ramp is a failure, and so is an arbitrary `text-[…]` value.

- Phone ramp, size/line: 10/12, 11/13, 12/16, 13/18, 15/20, 16/21, 17/22, 28/34, 34/41, 36/44, 44/52.
- Desktop ramp, size/line: 11/16, 12/16, 13/18, 14/20, 15/22, 16/24, 17/24, 18/28, 20/28, 24/32, 30/36, 36/44, 44/52.

5.3 Text sets size through a role utility, which switches with the interface:

| Utility | Phone | Desktop | Role |
|---|---|---|---|
| `text-tab` | 10/12 | 11/16 | tab label only |
| `text-caption2` | 11/13 | 11/16 | badges, chart text |
| `text-caption` | 12/16 | 12/16 | footer, small meta |
| `text-footnote` | 13/18 | 13/18 | section headers, field messages, amount label |
| `text-menu` | 15/20 | 14/20 | menu and popover rows |
| `text-subhead` | 15/20 | 15/22 | secondary row text, notices, toasts |
| `text-callout` | 16/21 | 16/24 | emphasised body |
| `text-body` | 17/22 | 17/24 | body, row titles, buttons |
| `text-title` | 17/22 | 17/24 | bar, sheet, card and dialog titles |
| `text-heading` | 28/34 | 24/32 | visible page heading on the desktop, section heading |
| `text-price` | 28/34 | 30/36 | token price |
| `text-large-title` | 34/41 | 36/44 | phone large title |
| `text-amount` | 36/44 | 36/44 | entered amounts |
| `text-display` | 44/52 | 44/52 | wallet total |

5.4 Weights are 400, 500, 600 and 700 only:

- body text is 400;
- row titles, notice titles and tab labels are 500;
- titles, buttons and figures are 600;
- the phone large title is 700.

5.5 Tracking: amounts −0.03em; display −0.015em; titles −0.01em; uppercase labels .06em; codes .25em.

5.6 All figures use tabular numerals (`tabular-nums`).

5.7 The smallest text on the phone is 11 (`text-caption2`). The tab label at 10 is the only exception. Chart text is never under 11.

5.8 The wallet total uses `text-display` 44/52 semibold on both interfaces at every width.

## 6. Spacing, radii, borders, shadows

6.1 Spacing is on a 4 grid:

- gaps 4, 8, 16;
- section gap 24;
- phone gutter 16 (`--space-gutter`);
- desktop gutter 32 (`gutter-desktop`).

6.2 Vertical rhythm:

- 4 between a label and its value;
- 8 between items inside a group;
- 24 between sections on the phone;
- 24 between cards and 48 between sections on the desktop.

6.3 Padding is symmetric. A piece's start and end padding (and top and bottom padding) differ by at most 1.

6.4 Radii, by utility:

| Utility | Value | Use |
|---|---|---|
| `rounded-card` | 20 phone, 24 desktop | cards, row groups |
| `rounded-inset` | 24 | settings groups |
| `rounded-control` | 12 | fields, notices, stale banner |
| `rounded-notice` | 12 | notices |
| `rounded-sheet` | 32 | sheet top corners |
| `rounded-dialog` | 32 | phone dialogs |
| `rounded-20` | 18.67 | desktop popover and dialog |
| `rounded-full` | — | buttons, chips, discs, tab bar, search |

6.5 The base-8 radius scale (2.67, 5.33, 8, 10.67, 16, 24) serves small inner pieces only. A nested radius equals the outer radius minus the padding between them.

6.6 No border utility draws a box around a card or group. Separation comes from the surface level; dividers use `HAIRLINE` or `SEPARATOR`.

6.7 Shadows: only `shadow-float`, and only on the pieces in rule 3.13.

## 7. Layers

7.1 Every stacked piece uses its `z-*` utility. A raw z-index is a failure.

| Layer | Value |
|---|---|
| page | 0 |
| header | 10 |
| tab bar | 20 |
| pinned band | 30 |
| page sheet | 40, plus 10 per nested level |
| bottom sheet | 70 |
| popover | 80 |
| dialog (also the palette) | 90 |
| toast | 100 |
| lock | 110 |
| splash | 120 |

7.2 There is one overlay layer at a time per kind. A dialog opens above a sheet; a sheet never opens above a dialog.

## 8. Motion

8.1 Durations come only from the `duration-*` utilities, which are generated from `MOTION_TOKENS_MS`:

| Token | ms |
|---|---|
| fast | 150 |
| popup-in | 160 |
| popup-in-large | 180 |
| popup-out, palette-out | 120 |
| page, expand, normal, backdrop | 200 |
| dialog | 220 |
| indicator, keyboard | 250 |
| morph | 270 |
| layout, shake | 300 |
| push, slow | 350 |
| sheet | 400 |
| draw | 500 |

8.2 Eases:

- `ease-standard` (0.2, 0, 0, 1) for state changes;
- `ease-out` (0.05, 0.7, 0.1, 1) for entering pieces;
- `ease-push` (0.32, 0.72, 0, 1) for page push, page pop and sheet present.

8.3 Push and pop of a stack page take 350 on the push curve (`pushMotion`, `popMotion`). The page beneath moves by −30 % of its width (`pushUnderOffset`). Pages never move on a spring.

8.4 A tab switch is instant; there is no transition between tabs.

8.5 A sheet presents in 400 on the push curve (`sheetMotion`) and leaves in 250 (`sheetDismissMotion`).

8.6 Pressing scales a button to .98 and an icon control to .97 (`PRESS_SCALE`).

8.7 Timing constants:

- a copy check shows for 1200 (`COPY_FEEDBACK_MS`);
- a toast stays 2000 (`TOAST_DURATION_MS`);
- a changing number moves on `numberSpring` (stiffness 400, damping 35) and never counts up on first mount.

8.8 An error shake is 300, ±4, once.

8.9 Under reduced motion every duration is 0, and nothing waits on an animation end to proceed: focus, removal and the next step happen at once. The spinner pulses instead of turning.

## 9. Touch and control sizes

9.1 On the phone, and on the desktop below 1024 wide, every interactive element is at least 44 high (`HIT`, `min-h-hit`). The element itself measures 44; an enlarged invisible hit area does not count.

9.2 Dense desktop heights (32, 36, 40) apply only through `dense:`, only inside kit pieces, and only at 1024 or wider.

9.3 Control sizes:

- main button: 52 (`h-button`), 48 on the desktop;
- `Button size="compact"`: 44 on the phone, 32 at `dense:`;
- field: 48 (`h-field`);
- search: 44, round;
- chip and token chip: 44;
- `SegmentedControl`: 44, or 36 with `size="sm"` at `dense:`;
- flip disc: 44;
- notice: at least 44;
- close disc: 32, inside a 44 target;
- switch: 51×31, inside a 44 row.

9.4 Row heights:

| Row | Height | Utility |
|---|---|---|
| compact, one line | 44 | `min-h-row-compact` |
| settings | 52 | `min-h-row-settings` |
| standard with 40 media | 56 | `min-h-row` |
| option | 60 | `min-h-row-option` |
| two-line or card row | 72 | `min-h-row-tall` / `min-h-row-card` |

9.5 Icon sizes are 14, 16, 18, 20 (glyph), 24, 28, 32, 40 and 48. Icon strokes come from `ICON_STROKE`.

9.6 Two targets never overlap. Neighbouring targets keep at least 8 between them, unless they share one row as a single control.

## 10. Focus and keyboard

10.1 Every interactive element shows a focus ring under keyboard use only (`kbd:`), drawn by `FOCUS`. The ring is a 2 ring in action text, at an offset of 2 from the element.

10.2 Inside a clipped group (row groups, segmented controls, tab bar) the ring is drawn 2 inside the element (`FOCUS_INSET`), so the clip never cuts it.

10.3 A text field shows focus by its boundary turning to primary text at 1.5, with no ring.

10.4 An invalid field shows a danger boundary plus a 3 ring of danger at 14 % (`shadow-invalid`).

10.5 Tab order follows reading order. Every control is reachable by Tab and works with Enter or Space, as its role requires.

10.6 Escape closes the top overlay only.

10.7 On a route change focus moves to the page's h1. The document title reads "<Page> · Wallet".

10.8 Hidden stacks, the page behind a sheet and the frame behind a full-window flow are `inert`. Nothing in them takes focus.

## 11. Buttons

11.1 `Button` has variants `primary`, `secondary`, `danger`, `text`, `text-muted` and `quiet`, and sizes `block`, `inline` and `compact`. No view draws its own button.

11.2 The main button is `Button size="block" variant="primary"`:

- full width, 52 high (48 on the desktop), fully round;
- `text-body` semibold;
- `bg-pax-fill` with `text-pax-on-fill`; pressed is `bg-pax-fill-pressed`.

11.3 A screen has one main action, and a page has one action band.

11.4 Secondary uses the control fill with primary text. Danger uses the danger container with danger text. Text buttons use `text-pax-action-text` and have no fill.

11.5 Disabled is a surface change, never an opacity fade: control fill with secondary text. A disabled main button names what is missing, for example "Enter an amount" or "Insufficient PAX".

11.6 A busy button:

- keeps its width;
- shows a 20 `Spinner` and its progress label (`busyLabel`, an -ing word such as "Sending");
- sets `aria-busy`;
- ignores further presses.

11.7 A destructive action is confirmed before it runs (rules 18.9 and 18.13). A refusal or decline is never styled as destructive.

## 12. Rows and row groups

12.1 Lists of like items use `ListGroup` with `ListRow`:

- one rounded group (`rounded-card`; `rounded-inset` in settings);
- `bg-pax-card`, or `bg-pax-raised-card` inside a sheet or dialog;
- no card per row.

12.2 Dividers are hairlines between rows. They start after the leading media (`--row-divider-inset`) and are never drawn above the first row or below the last.

12.3 Row kinds:

- one line: 44;
- with a 40 icon: 56;
- two lines: 72;
- settings: 52, with a 20 glyph.

12.4 Text in a row:

- title: `text-body` 500 primary;
- secondary line: `text-subhead` secondary;
- trailing value: tabular primary, with its own secondary below when present.

12.5 A row that navigates ends with a 16 chevron in tertiary. A row with a switch toggles the switch on a press anywhere in the row.

12.6 `SectionHeader` is `text-footnote` uppercase secondary with .06em tracking, 16 from the group's edge. It wraps and is never cut.

12.7 A pressed row shows the press state layer across its full width, inside the group's clip.

## 13. Cards

13.1 `Card` on the phone:

- 16 margin from the screen edges, `rounded-card` (20);
- 16 padding, 8 between its pieces;
- title `text-title` semibold, with an optional `InfoButton` at its end.

13.2 On the desktop, a card is `rounded-card bg-pax-container p-4` with `HAIRLINE`, at radius 24.

13.3 `InfoButton` is a 44 target. It opens a 300 wide dialog with the explanation and one Close button. With `partial` set, it carries an 8 warning dot (rule 19.5).

13.4 A card holds one region. Its state follows section 19, and a failed card never takes the page.

## 14. Form fields and errors

14.1 `TextField`:

- 48 high (`h-field`), `rounded-control`;
- `bg-pax-control` with the `STROKE_INPUT` boundary;
- value in `text-body` primary, placeholder in tertiary.

14.2 The label is `text-subhead` secondary, 8 above the field. Every field has a visible label or an accessible name.

14.3 The hint or error line sits under the field:

- its id is `<field id>-description`, tied to the field by `aria-describedby`;
- it is `text-footnote` and `aria-live="polite"`;
- an error is danger text with a 16 icon.

14.4 A message about one field shows under that field. Any other message shows under the form, above the main button.

14.5 Raw outcome codes, stack text or server words never reach the page. Every outcome maps to wording from the message catalogue. A user's own cancellation shows nothing. An unknown outcome shows as a failure.

14.6 `SearchField` is a round 44 field with a leading 16 glyph and a clear control while it has text.

14.7 A field never loses typed input on a state change, a reload hold, an interface check or a failed submit.

## 15. Amounts, values and addresses

15.1 `AmountCell` is 116 high (`h-amount-cell`) and holds three rows:

- label in `text-footnote`;
- amount in `text-amount` (36/44) semibold tabular, fitted by rule 15.4;
- fiat value and balance, with a Max control.

15.2 Two amount cells stack on a 4 seam (`AmountPair`). The `FlipDisc` sits on the seam: 44, control fill, `shadow-float`.

15.3 The token chip:

- 44 high, with a 28 icon, `text-body` symbol and a 16 chevron;
- with no token chosen it is a filled "Select token" chip.

15.4 Figures fit in steps, never continuously. A figure takes the largest step of its interface's ramp, not above its role's size, at which it fits on one line (`FitText`, `fitFontSize`).

- The floor is 28 on the phone and 24 on the desktop (`--font-size-fit-floor`).
- A figure that does not fit at the floor is compacted with K, M, B or T at the floor (`compactFigure`).
- A figure is never wrapped and never cut with an ellipsis.

15.5 A figure being typed stays at the floor and scrolls inside its field. The full value stays reachable as the field's accessible name.

15.6 Amount values:

- exact, built from integer strings through `Intl.NumberFormat`;
- never through a float;
- trailing zeros trimmed.

15.7 A percentage is built from basis points. A derived value takes "≈" before it.

15.8 A missing figure shows "—", never 0. A signed figure uses `signed` (true minus sign U+2212) and takes the success or danger tone. Zero and unknown values stay neutral.

15.9 Hidden figures use `maskFigure`: "••••••" for the total and "••••" in rows.

15.10 Dates read "Nov 7, 2026, 3:00 AM" in the user's locale and time zone.

15.11 Addresses show the first 6 and last 4 characters around "…" (`shortForm`), in `font-mono`. The full address is always reachable, through copy, the accessible name or a detail view.

15.12 Copy (`CopyButton`, `AddressPill`) swaps its glyph for a check for 1200 and announces "Copied" through the polite live region. It shows no toast.

15.13 Token icons come in 16, 20, 24, 28, 32, 40 and 48. Rows use 40; chips use 28.

## 16. Titles and headers

16.1 The phone navigation bar sits at a top of max(16, safe top). It has a 44 bar row (`h-header`) and, on pages with a large title, a 52 `LargeTitle` row (`text-large-title`, 700).

16.2 On scroll the large title collapses into `CollapsedTitle` in the bar: `text-title` semibold, centred, on glass (rule 2.5).

16.3 The Wallet tab has no large title. Its head is the account switcher and the total. Swap, Activity, Discover and every Settings page carry a large title.

16.4 The bar's controls:

- on a root page, the trailing controls sit in one glass capsule;
- a pushed page shows a chevron-only back control in a 44 target, with the accessible name "Back".

16.5 A title fits by scaling down to 0.4 of its size (`TITLE_MIN_SCALE`), then wraps to two lines. A title is never cut with an ellipsis.

16.6 Every page has exactly one h1. On the phone it is the large title or, where none shows, a visually hidden h1.

16.7 `SheetHeader`:

- one 44 row, gridded `minmax(44px,1fr) auto minmax(44px,1fr)`;
- title `text-title` semibold centred, which wraps;
- the close control is `CloseDisc`: a 32 disc on the control fill with a 16 X at stroke 2.5, in a 44 target, named "Close".

16.8 On the desktop a page sets its heading through `useShellHeader({ title, trailing, search, onBack, backDisabled, hidden })`. The page never draws its own header.

- The shell draws the h1 (h2 in a settings pane and in a dialog) and the back link.
- Trailing actions become 44 icon buttons.

16.9 The visible desktop h1 is `text-heading` (24/32) semibold. On the home and token pages it is visually hidden.

16.10 A desktop pane title (`SettingsSplit` pane, `TwoColumn` side) is an h2 in `text-title` semibold.

## 17. Tab bar (phone)

17.1 `BottomNav` has four destinations in this order: Wallet, Swap, Activity, Discover. Settings opens from the accounts sheet, not from the tab bar.

17.2 The tab bar is a floating glass capsule, 64 high (`h-tab-bar`). It sits 16 from the sides and 16 above the bottom safe edge.

17.3 Each item has a 24 icon (stroke 2.25 when current, 1.75 otherwise) and a `text-tab` (10/12) 500 label on one line.

17.4 The current item:

- is drawn in `text-pax-action-text` on a capsule behind it;
- carries `aria-current="page"`;
- has no top indicator line.

17.5 Pages reserve 96 at the bottom (`pb-tab-clearance`), so no content hides under the bar.

17.6 Stacks of tabs that are not shown are `hidden` and `inert`. Switching tabs keeps each tab's scroll and stack.

17.7 The tab bar hides while a full-screen flow, the lock or the keyboard is up.

## 18. Overlays

### Phone sheet

18.1 `Sheet` (also `Dialog variant="sheet"`):

- raised sheet fill, `rounded-sheet` (32) top corners;
- at most 85dvh high, and at most 480 wide (`max-w-column`), centred;
- a large sheet is 100dvh minus max(safe top, 16).

18.2 The grabber is 36×4, 8 from the top, in `bg-pax-container-highest`.

18.3 The body scrolls with `overscroll-behavior: contain`. The footer has padding 16 at the sides, 8 at the top and 16 at the bottom plus the safe edge, and holds the 52 main button.

18.4 A sheet presents in 400. A drag dismisses it beyond 25 % of its height or above 800 px/s.

18.5 The page behind a sheet is `inert`. It is never shrunk, rounded or moved.

18.6 Focus is trapped in the sheet and returns to the opener on close.

### Phone dialog and action sheet

18.7 A phone dialog:

- 300 wide, `rounded-dialog` (32), padding 24;
- at most 60dvh high, on the raised sheet fill;
- its title is `text-title`;
- its buttons stack full width.

18.8 An information dialog has exactly one Close button.

18.9 A destructive confirmation on the phone is an `ActionSheet`:

- the actions sit in one group of 56 rows, with the destructive action in danger text;
- Cancel sits in its own group below.

### Desktop popover

18.10 `Popover` (from `@/components/ui/overlay`):

- min(92vw, 320) wide (`w-popover`), `rounded-20` (18.67), padding 8;
- `bg-pax-popover` with `shadow-float`;
- 14 from its anchor (`POPOVER_OFFSET_PX`) and at least 16 from every window edge (`WINDOW_MARGIN_PX`);
- no scrim, no focus trap;
- closes when focus leaves it by Tab, on Escape and on an outside press.

### Desktop dialog and alert dialog

18.11 `Dialog`:

- 420 wide (`max-w-dialog-420`), or 480 or 512 for long forms;
- `rounded-20`, vertical padding 24, 20 between header, body and footer;
- raised sheet fill with `shadow-float`;
- never taller than the window less 32; the body scrolls between a fixed header and a fixed footer.

18.12 Dialog motion:

- the backdrop fades in 200;
- the panel enters in 220 from a scale of 0.96;
- leaving takes 120.

18.13 `AlertDialog`:

- 420 wide, with no close control;
- a scrim press does nothing;
- focus starts on Cancel;
- the confirming action uses the danger variant only when it destroys something.

18.14 Only one desktop dialog is open at a time.

18.15 A dialog or sheet with unsaved input asks "Discard changes?" before closing.

18.16 An open dialog locks page scroll, and the page keeps its width (`scrollbar-gutter: stable`).

18.17 Every dialog and popover fits inside a 1280×640 window without page scroll.

### Full-window flow (desktop)

18.18 `WindowLayer` hosts a multi-step flow on the desktop:

- a brand-only header with a Close control;
- one column, 480 by default;
- its own scroll container.

18.19 While a full-window flow is open:

- the frame under it is `hidden` and `inert`;
- focus is trapped inside;
- Escape goes through `onClose`;
- it holds `window-layer`;
- it takes no scroll lock.

18.20 A dialog that starts a full-window flow closes first. On the phone the same flow renders in place as a page.

### Toast

18.21 `Toast`:

- a neutral raised surface, with a tone icon, one `text-subhead` line and `shadow-float`;
- on the phone, a glass capsule above the tab clearance (on `android`, the raised card fill without blur);
- on the desktop, at the top end, 16 from the edges, 340 wide.

18.22 A toast carries no control: no close, no link and no action. A message that needs an answer is a page bar, a notice or a dialog.

18.23 One toast shows at a time, for 2000. A pointer resting on it holds the timer.

18.24 Toasts are announced politely; an error toast is also announced assertively.

18.25 A toast is never filled with the action colour or the danger colour.

## 19. States

19.1 Each data region is in one of five states: loading, empty, partial, unavailable or ready. A failed region never replaces the page; the rest of the page stays usable.

19.2 Loading shows placeholders at the final size of the content with a pulse. A spinner never stands in place of content. Nothing moves when the content arrives.

19.3 An empty region (`RegionState kind="empty"`) shows one `text-subhead` secondary sentence inside its card.

19.4 An empty page (`EmptyState`) shows:

- a 96 disc with a 48 glyph;
- one `text-body` secondary sentence at most 320 wide;
- one inline 52 main button when there is something to do.

19.5 A partial region carries an 8 warning dot on its `InfoButton`. Figures from the missing source show "—".

19.6 An unavailable region (`RegionState kind="unavailable"`) shows:

- a danger glyph and a line saying what is not available;
- a line naming the source;
- "Try again".

It never shows a code, an address or a server name.

19.7 Wording for a missing capability reads "<Thing> is not available" (for example "Sign-in is not available"). A capability that is not offered yet reads "<Thing> is not available yet".

19.8 A stale banner is 44 high, `rounded-control`, on the warning container, and names what is behind.

19.9 On the desktop, `PageBar` is a 44 bar, full width under the header, in the warning or danger tone. Only the newest bar shows.

19.10 Offline:

- the desktop network control turns warning and reads "Offline";
- every network action is disabled and its label says "Offline";
- on the phone the same applies inside the view.

19.11 Two live regions are always mounted: one assertive and one polite.

19.12 `Notice`:

- at least 44 high, `rounded-notice` (12), on its tone container;
- a 20 tone icon;
- a `text-subhead` 500 title with an optional secondary line.

## 20. PIN entry

20.1 There is one PIN form, `PinEntry` (`apps/wallet/src/widgets/lock/PinEntry.tsx`), used for setting, confirming and entering a PIN everywhere.

20.2 It is one row of dots with three states (empty, filled, error). It has no boxes, cells or caret.

20.3 A PIN of six digits shows six dots. A longer PIN shows 6 to 12 dots, one per digit.

20.4 Input comes from the on-screen keypad, a hardware keyboard or a paste.

20.5 The focus ring belongs to the row and shows under keyboard use only.

20.6 A wrong PIN:

- shakes the row (300, ±4, once);
- shows a warning line;
- never fills anything red.

## 21. Wording

21.1 Use sentence case. Titles and buttons have no full stop.

21.2 Speak to the user in the second person. Name the asset ("Send PAX", not "Send"), and say what happens next.

21.3 Progress labels use the -ing form ("Sending", "Swapping").

21.4 A failure says what happened to the funds. "Nothing was taken from your wallet." appears only when it is true.

21.5 No "!" except in thanks.

21.6 Every string comes from the typed catalogue `apps/wallet/src/lib/locale/messages.ts`. Every key exists in every language.

21.7 No internal word, code, address of a server or technical identifier appears in user-facing text.

## 22. Phone layout

22.1 Every phone view renders at 320, 360, 375, 390 and 430 wide without horizontal scroll, also at 200 % text.

22.2 Content keeps the 16 gutter and respects the safe areas:

- the top is max(16, safe top);
- the bottom is the tab clearance or the safe edge;
- the sides take the safe insets in landscape.

22.3 The pinned action band (`ShellPinnedActions`, `PinnedActions`):

- holds the page's main action;
- sits 16 above the tab bar or the bottom safe edge;
- sits 8 above the on-screen keyboard (`--shell-keyboard-inset`), moving with it in 250 (`keyboardMotion`);
- has a 24 fade above it.

22.4 With the keyboard up, the focused field and the main button stay visible. Nothing is covered by the keyboard.

22.5 Sheets are at most 480 wide; dialogs are 300 wide.

22.6 Content never sits under the tab bar, the pinned band or the bar. Every scroll region ends with clearance for what floats over it.

## 23. Desktop layout

23.1 The desktop interface supports 768, 834, 1024, 1280, 1440, 1920 and 2560 wide. Every view is correct at each of these widths.

23.2 Page content sits in a centred grid at most 1152 wide (`max-w-grid`), with a 32 gutter.

23.3 `PageGrid` layouts:

- `wide`: 32 top padding;
- `form`: one column 480 (`width` 420 or 512 where set), 80 below the header from 1024;
- `prose`: a 672 column with a 576 measure.

Every layout has 48 bottom padding.

23.4 `TwoColumn`:

- the main column is 1fr, beside a side column of 396 (or 480);
- the gap is 32, or 48 from 1280;
- it reflows once, at 1024; below 1024 it is one column with a 24 gap, main first.

23.5 `SettingsSplit`:

- a 240 list beside a pane at most 640 wide, with a gap of 32;
- below 1024 it shows either the list or the pane, and the pane has "Back to Settings".

23.6 Spacing: 24 between cards, 48 between sections.

23.7 `DesktopHeader` (`full` or `brand-only`) is one 64 row (`h-desktop-header`), with no fill and not sticky. From the start it holds:

- the brand;
- `PageLinks`: the current link carries `aria-current="page"` and a 2 underline at an offset of 8;
- search: a 240 pill from 1280; below 1280 an icon button; with a key hint;
- `NetworkControl`, `ThemeButton` and `AccountControl`.

23.8 Header names: link labels show from 1024; the account name (max 160) shows from 1280. Below that each is an icon with an accessible name.

23.9 At 200 % text the header tools wrap onto their own row; nothing is cut.

23.10 `DesktopFooter` (`full` or `privacy-only`) holds:

- Privacy;
- the block explorer link;
- the version;
- the network word;
- "Install app" when installing is offered.

It is set in `text-caption` secondary.

23.11 `CommandPalette`:

- opens with Ctrl+K or Cmd+K, or "/" outside a field;
- 576 wide, 18vh from the top, rows 48, list at most 60vh;
- groups: pages, actions, accounts, tokens, settings, contacts;
- keys ↑ ↓ Enter Escape.

Pieces register entries through `registerPaletteItems`.

23.12 Navigation shortcuts are two-key "g" sequences. No single key runs an action.

23.13 A recovery phrase or key on show hides on leaving its page, when the window loses focus, and after 60 s.

23.14 No page scrolls sideways at any supported width, also at 200 % text at 1280.

## 24. Text scaling

24.1 Every view works with text at 200 %:

- on the phone at 320 wide;
- on the desktop at 1280 wide.

24.2 At 200 % nothing is cut, overlapped or hidden.

- Titles, row titles, section headers, notices, buttons and field messages wrap.
- Figures follow rule 15.4.
- Controls grow with their text.

24.3 The following are never cut with an ellipsis: titles, button labels, field messages, error text, amounts, totals and the short address form.

- A token or account name may be cut with an ellipsis only in a row, and the full name stays reachable.
- The tab label never wraps.

24.4 Sizes are set in rem through the tokens, so they follow the user's text size.

## 25. Final checklist for a view

Run each line on the phone (360, 390 and 430 wide; `ios` and `android`) and on the desktop (768, 1280 and 1920 wide), each in dark and light. Also run overlays at 1280×640, and 200 % text at 320 (phone) and 1280 (desktop).

25.1 The right interface renders, the platform controls take their platform form, and self-drawn pieces are identical on both platforms.

25.2 No raw colour, size, radius, z-index or duration appears in the view's code; every value comes from a token utility or a kit piece.

25.3 Every text size is a role utility on the interface's ramp. Weights are 400–700. Figures are tabular.

25.4 Text contrast is at least 4.5:1, input boundaries and focus rings at least 3:1, taken on composited colours in both themes.

25.5 Every control is at least 44 high below 1024; dense heights appear only from 1024 on the desktop.

25.6 Tab reaches every control in reading order. The ring shows under keyboard use only and is never clipped. Escape closes only the top layer.

25.7 There is one main action, one action band and one h1. Disabled buttons name what is missing; busy buttons keep their width.

25.8 Rows sit in one group with inset hairlines. Cards and sheets cast no shadow.

25.9 Field errors sit under their field; other errors sit above the main button. No raw code reaches the page.

25.10 Amounts and totals fit by steps to the floor, then compact; they never wrap or ellipsize. Missing figures show "—". Addresses show 6…4 in mono.

25.11 Titles follow section 16 for the interface; sheet headers use `SheetHeader` with `CloseDisc`.

25.12 Overlays have the right kind, size, radius, layer, motion, focus trap and return. Toasts have no control and show one at a time.

25.13 Loading, empty, partial, unavailable, offline and "not available" states are each rendered and match section 19. A failed region leaves the page usable.

25.14 PIN entry is `PinEntry`, dots only.

25.15 Wording follows section 21, and every string is in the catalogue for every language.

25.16 On the phone, safe areas, tab clearance, the pinned band and the keyboard leave nothing covered.

25.17 On the desktop, page width, grid, column reflow at 1024, header contents per width, footer and palette follow section 23.

25.18 At 200 % text nothing is cut and nothing scrolls sideways.

25.19 With reduced motion every animation is instant and every flow still completes.
