# Wallet interface: open defects of the kit and the styling of the views

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

### Broken

KIT-1
- severity: broken
- where: phone and desktop, every view with a filled change chip (token rows, token page, discover lists), dark theme
- what: the filled change chip draws white text on the success green and on the danger red; in the dark theme the text is barely readable (about 2.0:1 on green, 2.8:1 on red)
- evidence: `apps/wallet/src/components/ui/identity.tsx:226`
- expected: chip text holds at least 4.5:1 against its fill in both themes: use the tinted form (status ink on its status container) or a dark ink on the bright fills; 22 high chip uses the 24 control-xs height and the 6 radius token, not `h-[22px] rounded-4`
- change: `apps/wallet/src/components/ui/identity.tsx`
- proof: unit case that the filled variant renders the status-container/ink pair; render shell-discover and shell-token in dark with a rising and a falling token and measure the chip text contrast

KIT-2
- severity: broken
- where: every view showing a 20 avatar (account switcher rows, palette, compact headers)
- what: the initials of a 20 avatar are set at 9px, below the smallest legible text size
- evidence: `apps/wallet/src/components/ui/identity.tsx:13`
- expected: no text below 11px; the 20 avatar shows the 11px caption2 size (`text-caption2 font-semibold`) or drops the initials for the generated image; the other avatar sizes use type tokens (`text-caption`, `text-footnote`, `text-body`, `text-title`), not `text-size-9/13/17/24`
- change: `apps/wallet/src/components/ui/identity.tsx`
- proof: case that no `AVATAR_TYPE` entry uses a `text-size-*` class; render shell-accounts with an account that has no image

KIT-3
- severity: broken
- where: phone and desktop, dark theme, every search field and placeholder drawn on a raised control (sheets: token chooser, manage tokens, recipient search, contacts)
- what: tertiary text (placeholders, hints) on the raised control fill reads at about 3.96:1, and secondary text on a pressed raised row at about 3.06:1; tertiary on a pressed raised row falls to 2.6:1
- evidence: `apps/wallet/src/theme/catalogue.ts:116`
- expected: tertiary dark ink holds 4.5:1 on `raised-control` and on the pressed state of raised rows (lighten tertiary dark from `#9AA3B4`, or darken the raised control); secondary holds 4.5:1 on the raised pressed state
- change: `apps/wallet/src/theme/catalogue.ts`
- proof: contrast case over every text-on-surface pair of the dark catalogue (fails below 4.5); render shell-swap token chooser sheet in dark with empty search

KIT-4
- severity: broken
- where: light theme, every multi-step flow with a step indicator (send, names registration, onboarding), every progress bar
- what: the not-yet-reached steps of the step indicator and the empty part of a progress bar are drawn in the control fill on the page colour and are almost invisible (1.08:1 for the steps, 1.21:1 for the progress track); the user cannot see how many steps remain
- evidence: `apps/wallet/src/components/ui/feedback.tsx:192`, `apps/wallet/src/components/ui/feedback.tsx:80`
- expected: idle step segments and the progress track hold at least 3:1 against the surface they sit on in both themes (use the input boundary or the tertiary ink at reduced weight, not `bg-pax-control`)
- change: `apps/wallet/src/components/ui/feedback.tsx`, `apps/wallet/src/theme/catalogue.ts`
- proof: render onboarding (light) on step 2 and shell-names in registration progress; measure segment contrast

KIT-5
- severity: broken
- where: phone and desktop, every view drawing a row with a hover class, on touch devices
- what: the `hover:` variant is declared without a pointer condition, so after a tap the row or button keeps its hover highlight until the next tap elsewhere
- evidence: `apps/wallet/src/app/globals.css:16`
- expected: hover styles apply only where the device has a hovering pointer: `@custom-variant hover (@media (hover: hover) { &:hover });`
- change: `apps/wallet/src/app/globals.css`
- proof: render shell-activity (phone) after a tap on a row: no hover tint remains; desktop render still shows hover

KIT-6
- severity: broken
- where: phone, iOS look, every Konsta list, button and toggle
- what: the iOS hover highlight is switched on for the iOS look, so touch devices get a sticky highlight on Konsta pieces
- evidence: `apps/wallet/src/theme/KonstaRoot.tsx:31`
- expected: `iosHoverHighlight={false}` on touch; on the desktop interface hover comes from the wallet's own state layer
- change: `apps/wallet/src/theme/KonstaRoot.tsx`
- proof: render shell-settings (phone, iOS) after a tap on a row

KIT-7
- severity: broken
- where: every view rendering a non-kit `<button>`, `<input>` or role control carrying a `bg-pax-*` class
- what: a global rule repaints every such element with the control fill and control ink (all text inks are overridden), so a view's own fill button, chip or tinted control loses its designed colours without any sign in the view's code
- evidence: `apps/wallet/src/app/globals.css:915`
- expected: no global rule restyles elements by their class name; the kit's TextField/Button own their fills; views that need a fill use a kit piece; remove the `.pax-filled-field` repaint block (L915–949) and repair the few views that relied on it
- change: `apps/wallet/src/app/globals.css`
- proof: render shell-swap, shell-accounts and offline before/after and compare the fill buttons; case that no stylesheet selector matches `[class*=' bg-pax-']`

### Wrong flow

KIT-8
- severity: wrong-flow
- where: phone and desktop, every error state with a retry
- what: the retry control reads "Retry" in some places and "Try again" in others for the same action
- evidence: `apps/wallet/src/components/ui/primitives.tsx:1308`, `apps/wallet/src/components/ui/NetworkErrorScreen.tsx:68`, `apps/wallet/src/components/ui/NetworkErrorScreen.tsx:120`, `apps/wallet/src/lib/locale/messages.ts:755`
- expected: one wording for every retry: "Try again" (sentence case); `ErrorState` defaults to it and `common.retry` is "Try again" in English
- change: `apps/wallet/src/components/ui/primitives.tsx`, `apps/wallet/src/components/ui/NetworkErrorScreen.tsx`, `apps/wallet/src/lib/locale/messages.ts`
- proof: grep case that no English string "Retry" or "Try Again" remains; render shell-discover in its unavailable state

KIT-9
- severity: wrong-flow
- where: send review/confirm dialog (legacy path), every copy control
- what: copy controls confirm a copy in four different ways: a 1.2 s check in place (accounts, transaction detail), a 2 s label swap "Copied" (send confirmation), a toast (token page, token row menu, secret page), nothing at all (address pill)
- evidence: `apps/wallet/src/widgets/send/SendConfirmation.tsx:189`, `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx:253`, `apps/wallet/src/widgets/portfolio/TokenList.tsx:190`, `apps/wallet/src/components/ui/controls.tsx:525`
- expected: every copy control shows a check glyph in place of its copy glyph for 1200 ms and announces "Copied" politely; no toast for a successful copy
- change: `apps/wallet/src/components/ui/controls.tsx` (AddressPill), views listed in their groups
- proof: case on AddressPill that the check shows for 1200 ms; render shell-token after copy

### Inconsistent — the kit itself

KIT-10
- severity: inconsistent
- where: every view using the kit type map
- what: five type roles of the kit map to legacy pixel classes instead of type tokens, so these headings do not follow the desktop type ramp and differ from token-built headings beside them
- evidence: `apps/wallet/src/components/ui/kit-styles.ts:78`, `apps/wallet/src/components/ui/kit-styles.ts:79`, `apps/wallet/src/components/ui/kit-styles.ts:80`, `apps/wallet/src/components/ui/kit-styles.ts:81`, `apps/wallet/src/components/ui/kit-styles.ts:82`
- expected: `title2`, `title3`, `headline`, `formHeading`, `converted` map to type tokens (`text-large-title`/`text-title`/`text-price`/`text-body`) or are removed; one page-title role (34 bold, `text-large-title`), one sheet/dialog title role (17 semibold, `text-title`), one amount role
- change: `apps/wallet/src/components/ui/kit-styles.ts`
- proof: case that no TYPE value contains `text-size-`; render shell-send result, shell-activity detail, onboarding

KIT-11
- severity: inconsistent
- where: every view using `TYPE.caption`
- what: the role named caption draws 13 (footnote) medium while the `text-caption` token is 12, so "caption" text differs depending on which name a view used
- evidence: `apps/wallet/src/components/ui/kit-styles.ts:92`
- expected: `TYPE.caption` = `text-caption font-medium` (12), or the role is renamed `footnoteStrong`
- change: `apps/wallet/src/components/ui/kit-styles.ts`
- proof: unit case on the TYPE map

KIT-12
- severity: inconsistent
- where: every focused field
- what: three focus strokes exist: 1.5px on TextField, 2px on SearchField, an outside 2px outline with offset 2 on Switch/Radio/Checkbox; non-kit elements get a fourth global ring
- evidence: `apps/wallet/src/components/ui/kit-styles.ts:27`, `apps/wallet/src/components/ui/primitives.tsx:541`, `apps/wallet/src/components/ui/controls.tsx:278`, `apps/wallet/src/app/globals.css:594`
- expected: fields: one 2px inset stroke `--size-focus-ring` in the primary ink; controls: the kit's keyboard-only double ring (`FOCUS`); no global ring that shows on pointer focus
- change: `apps/wallet/src/components/ui/kit-styles.ts`, `apps/wallet/src/components/ui/primitives.tsx`, `apps/wallet/src/components/ui/controls.tsx`, `apps/wallet/src/app/globals.css`
- proof: render shell-send recipient with keyboard focus on the field and on a switch (desktop) and pointer focus (phone, no ring)

KIT-13
- severity: inconsistent
- where: settings switches, every toggle
- what: the switch is drawn with raw sizes (`h-[31px] w-[51px]`, 27 knob, `rounded-6` ring) and only iOS colours are given, so the Android (material) look falls back to the library's own colours
- evidence: `apps/wallet/src/components/ui/primitives.tsx:557`, `apps/wallet/src/components/ui/primitives.tsx:562`
- expected: size tokens for track and thumb, and the same track/thumb colours given for both looks (`bgMaterial`/`checkedBgMaterial` set to the same tokens); one look on both platforms
- change: `apps/wallet/src/components/ui/primitives.tsx`, `apps/wallet/src/theme/tokens.ts`
- proof: render shell-settings preferences on iOS and Android (both must match)

KIT-14
- severity: inconsistent
- where: every radio and checkbox (choice lists, slippage, fee choice, recipient picker)
- what: marks use raw `size-[22px]` and `rounded-6`; colours only for iOS
- evidence: `apps/wallet/src/components/ui/controls.tsx:276`
- expected: mark size from a size token (`size-icon-md` or a `--size-mark` token), radius token, colours defined for both looks
- change: `apps/wallet/src/components/ui/controls.tsx`
- proof: render shell-settings appearance choice on iOS and Android

KIT-15
- severity: inconsistent
- where: every progress bar
- what: progress colours are given only for iOS
- evidence: `apps/wallet/src/components/ui/feedback.tsx:80`
- expected: the same track/active colours for the material look
- change: `apps/wallet/src/components/ui/feedback.tsx`
- proof: render onboarding progress on Android

KIT-16
- severity: inconsistent
- where: desktop interface, every button, icon button, menu row, action sheet row and list row of the kit
- what: kit Button, IconButton, Menu rows, ActionSheet rows and all row pieces show no hover state on the desktop, while hand-drawn rows in views do (`hover:bg-pax-state-hover`)
- evidence: `apps/wallet/src/components/ui/primitives.tsx:54`, `apps/wallet/src/components/ui/primitives.tsx:1136`, `apps/wallet/src/components/ui/primitives.tsx:1043`, `apps/wallet/src/components/ui/controls.tsx:109`, `apps/wallet/src/components/ui/rows.tsx:19`
- expected: every pressable kit piece has a hover state layer (`hover:bg-pax-state-hover`, filled button: `hover:bg-pax-fill-pressed` at reduced strength) gated to hovering pointers
- change: `apps/wallet/src/components/ui/primitives.tsx`, `apps/wallet/src/components/ui/controls.tsx`, `apps/wallet/src/components/ui/rows.tsx`
- proof: desktop render shell-d-settings and shell-d-home with the pointer over a row and over a button

KIT-17
- severity: inconsistent
- where: desktop and phone menus (account menu, row overflow menus)
- what: the menu is built from raw values: `h-11`, `h-8`, `px-3.5`, `text-size-17`, 12px chevron, `w-[min(258px,…)]`, `rounded-16`, `h-[52px]` rows, `px-6`
- evidence: `apps/wallet/src/components/ui/primitives.tsx:1225`, `apps/wallet/src/components/ui/primitives.tsx:1238`, `apps/wallet/src/components/ui/primitives.tsx:1239`
- expected: menu width token (`w-popover`), radius `rounded-card` (20), rows `h-row-settings` (52) with `px-4`, label `text-body`, chevron `size-icon-sm` (16)
- change: `apps/wallet/src/components/ui/primitives.tsx`
- proof: render shell-d-home with the account menu open

KIT-18
- severity: inconsistent
- where: every dialog and action sheet
- what: the dialog's close control is labelled "Close dialog" while every other close disc says "Close"; the action sheet's cancel row is a hard-coded English "Cancel"
- evidence: `apps/wallet/src/components/ui/primitives.tsx:842`, `apps/wallet/src/components/ui/primitives.tsx:1050`
- expected: close label "Close" from the message catalogue; cancel from `common.cancel`
- change: `apps/wallet/src/components/ui/primitives.tsx`
- proof: case that Dialog and ActionSheet read their labels from the catalogue; render in a second language

KIT-19
- severity: inconsistent
- where: every loading region
- what: three placeholder looks: kit `Skeleton` has no pulse, `RowCardSkeleton`, AmountEntry and the surfaces' `RegionLoading` pulse, and the legacy `Skeletons.tsx` shimmer slides
- evidence: `apps/wallet/src/components/ui/primitives.tsx:1289`, `apps/wallet/src/components/ui/Skeletons.tsx:1`, `apps/wallet/src/surfaces/Surface.tsx:84`
- expected: one placeholder: final-size blocks in the control colour with one pulse (`animate-pulse`, off under reduced motion), built into `Skeleton`; `Skeletons.tsx` removed
- change: `apps/wallet/src/components/ui/primitives.tsx`, `apps/wallet/src/components/ui/Skeletons.tsx`
- proof: render shell-home, shell-swap and shell-token loading states

KIT-20
- severity: inconsistent
- where: every page-level and inline error state
- what: `ErrorState` (page) titles in the legacy 24 role, its disc comment says 80 but renders 96, and its inline variant is a danger box while `RegionState` draws a region error as icon + line + Try again
- evidence: `apps/wallet/src/components/ui/primitives.tsx:1304`, `apps/wallet/src/components/ui/primitives.tsx:1332`
- expected: page error: 96 disc, 48 glyph, 17 semibold title, 15 secondary sentence, 52 main button "Try again"; region error: `RegionState` form only
- change: `apps/wallet/src/components/ui/primitives.tsx`
- proof: render shell-discover unavailable and shell-accounts load failure

KIT-21
- severity: inconsistent
- where: every empty state
- what: `EmptyState` titles in the legacy 22 bold role, its default icon "inbox" shows an up-right arrow, its compact disc is 56, its link action is a text link while its button action is a fill button
- evidence: `apps/wallet/src/components/ui/EmptyState.tsx:26`, `apps/wallet/src/components/ui/EmptyState.tsx:66`, `apps/wallet/src/components/ui/EmptyState.tsx:69`
- expected: page empty: 96 disc with 48 glyph, one 17 secondary sentence, one 52 main button; region empty: one 15 secondary sentence in the region; "inbox" maps to an inbox glyph; both action kinds render as the same button
- change: `apps/wallet/src/components/ui/EmptyState.tsx`
- proof: render shell-activity empty and shell-contacts empty

KIT-22
- severity: inconsistent
- where: every toast
- what: toasts exist three times (Toaster, unused `ToastRegion`, the desktop `ToastStack` with `rounded-16`); the phone toast enters 16px over the popup timing, while the toast motion token is 8px over 200 ms
- evidence: `apps/wallet/src/components/ui/toast.tsx:51`, `apps/wallet/src/components/ui/primitives.tsx:1275`, `apps/wallet/src/widgets/shell/desktop/ToastStack.tsx:118`
- expected: one toast piece: radius `rounded-card`, enter `animate-toast-enter` (8px, 200 ms); `ToastRegion` removed
- change: `apps/wallet/src/components/ui/toast.tsx`, `apps/wallet/src/components/ui/primitives.tsx`
- proof: render shell-token after a copy failure (phone) and shell-d-home toast (desktop)

KIT-23
- severity: inconsistent
- where: every list and group with a section title
- what: three section-title forms in the kit: ListGroup `title` (13 semibold sentence case), ListGroup `eyebrow` (13 semibold uppercase), SectionHeader (legacy 22 bold) — whose action presses by opacity
- evidence: `apps/wallet/src/components/ui/rows.tsx:19`, `apps/wallet/src/components/ui/rows.tsx:316`
- expected: one group title: 13 semibold uppercase with label tracking in the secondary ink, 16 from the group; one region heading for desktop panels: 17 semibold; actions use the state layer, not opacity
- change: `apps/wallet/src/components/ui/rows.tsx`
- proof: render shell-settings and shell-discover; compare group titles

KIT-24
- severity: inconsistent
- where: list rows
- what: row heights outside the row scale (80 `min-h-20`, ranking row 64 `h-16`), raw glyph sizes (`size-4` chevron, `size-11` pencil, `size-5` tick); the ranking row presses to the card colour while every other row uses the pressed state layer
- evidence: `apps/wallet/src/components/ui/rows.tsx:88`, `apps/wallet/src/components/ui/rows.tsx:435`, `apps/wallet/src/components/ui/rows.tsx:703`
- expected: row heights only 44, 52, 56, 72; glyphs `size-glyph` (20) and chevron `size-icon-sm` (16); pressed `bg-pax-state-pressed`
- change: `apps/wallet/src/components/ui/rows.tsx`
- proof: render shell-discover ranking list pressed and shell-home token list

KIT-25
- severity: inconsistent
- where: activity rows in a pending state
- what: a pending transaction's subtitle is drawn in the warning colour, which reads as a problem; elsewhere progress is the information tone
- evidence: `apps/wallet/src/components/ui/rows.tsx:572`
- expected: pending = info tone (`text-pax-info` or the action ink); warning only for refusals, danger only for failures
- change: `apps/wallet/src/components/ui/rows.tsx`
- proof: render shell-activity with a pending row

KIT-26
- severity: inconsistent
- where: every address and hash display
- what: four kit pieces show an address four ways: HashRow in the body font, AddressWell full address in tabular numerals, AddressPill in mono, stacked ListRow broken anywhere
- evidence: `apps/wallet/src/components/ui/rows.tsx:727`, `apps/wallet/src/components/ui/rows.tsx:834`, `apps/wallet/src/components/ui/controls.tsx:525`
- expected: one address form: first 6 + "…" + last 4 in the mono face, with the kit copy control beside it; full form only on receive, in mono, broken in groups of 4
- change: `apps/wallet/src/components/ui/rows.tsx`, `apps/wallet/src/components/ui/controls.tsx`
- proof: render shell-activity detail, shell-accounts, shell-receive

KIT-27
- severity: inconsistent
- where: form fields
- what: SelectField is 56 high with radius 14, has no boundary, no error and no disabled look, while TextField is 48 with radius 12, a resting boundary and an error state; SearchField has no resting boundary; the field error is drawn 13 in TextField and 15 with 16 icons in FieldStatus
- evidence: `apps/wallet/src/components/ui/controls.tsx:646`, `apps/wallet/src/components/ui/controls.tsx:386`, `apps/wallet/src/components/ui/feedback.tsx:266`
- expected: every field 48 (`h-field`), `rounded-control` (12), resting `STROKE_INPUT`, error stroke + 13 footnote line with a 16 glyph in the danger ink, disabled = control surface with secondary ink
- change: `apps/wallet/src/components/ui/controls.tsx`, `apps/wallet/src/components/ui/feedback.tsx`
- proof: render shell-names search error and a surface with a select field

KIT-28
- severity: inconsistent
- where: inline links and small controls
- what: FootnoteLink (`py-[13px]`, `rounded-6`, opacity press), PastePill (`h-11`), Badge (`h-5`), UnderlineTabs (legacy 20 role, `h-11`, `rounded-6`, no Home/End keys), DotPager (`size-2`) use raw sizes; FootnoteLink and FieldStatus action press by opacity
- evidence: `apps/wallet/src/components/ui/controls.tsx:685`, `apps/wallet/src/components/ui/controls.tsx:445`, `apps/wallet/src/components/ui/controls.tsx:711`, `apps/wallet/src/components/ui/controls.tsx:571`, `apps/wallet/src/components/ui/feedback.tsx:201`
- expected: hit target `h-hit` (44), radius tokens, tab labels `text-body font-semibold`, Home/End like SegmentedControl, press by state layer or press scale
- change: `apps/wallet/src/components/ui/controls.tsx`, `apps/wallet/src/components/ui/feedback.tsx`
- proof: render shell-activity tabs, onboarding links

KIT-29
- severity: inconsistent
- where: amount entry (send)
- what: the converted line is the legacy 22 role, the "Switch currency" label is hard-coded English
- evidence: `apps/wallet/src/components/ui/controls.tsx:740`
- expected: converted line `text-body` secondary; label from the catalogue
- change: `apps/wallet/src/components/ui/controls.tsx`
- proof: render shell-send amount step

KIT-30
- severity: inconsistent
- where: notices and status
- what: Notice names its danger tone "error" while every other status piece uses "danger"; StatusPill puts the toast z-layer on an in-flow element; the spinner speed is a raw `800ms`
- evidence: `apps/wallet/src/components/ui/feedback.tsx:116`, `apps/wallet/src/components/ui/feedback.tsx:252`, `apps/wallet/src/components/ui/feedback.tsx:38`
- expected: tones `info | success | warning | danger`; no z-index on in-flow pieces; spinner duration from a motion token
- change: `apps/wallet/src/components/ui/feedback.tsx`
- proof: type case on Notice tones

KIT-31
- severity: inconsistent
- where: info buttons, fact cards
- what: the info glyph is 16 in InfoButton and FactsCard uses the alert glyph for information; FactsCard rows are 15/15 while value rows elsewhere are 17
- evidence: `apps/wallet/src/components/ui/card.tsx:99`, `apps/wallet/src/components/ui/primitives.tsx:1304`
- expected: info glyph 20 (`size-glyph`), Info glyph; fact rows 17 label / 17 value like ListRow value rows
- change: `apps/wallet/src/components/ui/card.tsx`, `apps/wallet/src/components/ui/primitives.tsx`
- proof: render shell-activity detail and shell-names detail

KIT-32
- severity: inconsistent
- where: discs and logos
- what: IconDisc sizes 32/40/56/80 and their glyphs are raw `size-8/10/14/20` and `size-4/5/8/10`; TokenLogo 64 and TokenLogoPair use raw sizes and a raw ring shadow
- evidence: `apps/wallet/src/components/ui/identity.tsx:179`, `apps/wallet/src/components/ui/identity.tsx:186`
- expected: `size-icon-32/40/48`, `size-glyph`, ring from a border token
- change: `apps/wallet/src/components/ui/disc.tsx`, `apps/wallet/src/components/ui/identity.tsx`
- proof: unit case that no disc size uses a numeric class

KIT-33
- severity: inconsistent
- where: secret and media pieces
- what: the security pieces (`h-14 w-11 rounded-12`, `rounded-14`, `h-[54px]`, `text-size-28`, `blur-[12px]`) and media pieces (`size-[62px]`, `size-[46px]`, `rounded-16`, a shadow on a deprecated surface variable) are raw
- evidence: `apps/wallet/src/components/ui/security.tsx:1`, `apps/wallet/src/components/ui/media.tsx:1`
- expected: size, radius and type tokens; no shadow on in-flow content
- change: `apps/wallet/src/components/ui/security.tsx`, `apps/wallet/src/components/ui/media.tsx`
- proof: render shell-settings secret page (blurred) and PIN pad

KIT-34
- severity: inconsistent
- where: legacy dialogs still in use (swap recovery, what's new, background status, error boundary)
- what: these pieces use title case ("Insufficient Gas", "Transaction Pending", "Rate Limit Reached", "Transaction Failed", "What's New"), raw `text-base/sm/xs`, `rounded-2xl/3xl/xl`, raw z-values (`z-50`, `z-[60]`, `z-[70]`), disabled by 40 % opacity and their own sheet with its own grabber
- evidence: `apps/wallet/src/components/ui/TransactionModals.tsx:1`, `apps/wallet/src/components/ui/WhatsNewModal.tsx:29`, `apps/wallet/src/components/ui/BackgroundStatus.tsx:1`, `apps/wallet/src/components/ui/ErrorBoundary.tsx:1`
- expected: built from Dialog/Sheet/Notice; sentence case; z from the z scale; disabled = surface change
- change: `apps/wallet/src/components/ui/TransactionModals.tsx`, `apps/wallet/src/components/ui/WhatsNewModal.tsx`, `apps/wallet/src/components/ui/BackgroundStatus.tsx`, `apps/wallet/src/components/ui/ErrorBoundary.tsx`
- proof: render shell-home with the what's new sheet; shell-swap recovery state

KIT-35
- severity: polish
- where: kit (not reachable from any view)
- what: unused duplicate pieces keep legacy looks alive and invite reuse: SlippageDrawer ("Swap Settings"), NetworkErrorScreen, input-otp, ToastRegion, DisclosureRow, AddressWell, CollectibleTile, ActionTile
- evidence: `apps/wallet/src/components/ui/SlippageDrawer.tsx:87`, `apps/wallet/src/components/ui/NetworkErrorScreen.tsx:68`, `apps/wallet/src/components/ui/input-otp.tsx:1`, `apps/wallet/src/components/ui/rows.tsx:348`, `apps/wallet/src/components/ui/rows.tsx:787`, `apps/wallet/src/components/ui/rows.tsx:834`, `apps/wallet/src/components/ui/rows.tsx:858`
- expected: removed, or brought to the kit form if a view needs them
- change: the listed files
- proof: build passes with the files removed; grep shows no import

KIT-36
- severity: inconsistent
- where: global stylesheet
- what: the global background, Konsta slots and `.glass-card`, `.price-up/.price-down` use deprecated variables; a legacy 44 minimum and `a{display:inline-flex}` apply to all links including kit links; styles key on English labels (`ol[aria-label='Status']`, `section[aria-label='Fee choice']`) and on test ids; the token-sheet width rule is written twice
- evidence: `apps/wallet/src/app/globals.css:5`, `apps/wallet/src/app/globals.css:315`, `apps/wallet/src/app/globals.css:622`, `apps/wallet/src/app/globals.css:775`, `apps/wallet/src/app/globals.css:907`, `apps/wallet/src/app/globals.css:969`, `apps/wallet/src/app/globals.css:985`
- expected: only current token names; no element-wide link rule; no selector on visible text or test ids; one sheet width rule
- change: `apps/wallet/src/app/globals.css`
- proof: case that the stylesheet has no `aria-label=` and no `data-testid` selector; render every shell view before/after

KIT-37
- severity: inconsistent
- where: Tailwind configuration
- what: deprecated colour aliases stay valid (`pax-surface` → a deprecated surface, `pax-off-white`, `pax-light`, `pax-mid`, …), off-scale keys exist (radius `14`, icon `30`, `42`, legacy height keys), `scale-in` starts at 0.95 over 150 ms while popups start at 0.96 over 160 ms, `fade-in`/`slide-up` are defined both here and in the stylesheet, and the `wallet-space-y` plugin remains
- evidence: `apps/wallet/tailwind.config.ts:38`, `apps/wallet/tailwind.config.ts:46`, `apps/wallet/tailwind.config.ts:114`, `apps/wallet/tailwind.config.ts:169`, `apps/wallet/tailwind.config.ts:288`, `apps/wallet/tailwind.config.ts:309`, `apps/wallet/tailwind.config.ts:320`
- expected: deprecated aliases removed once views are repaired (the view tasks below); off-scale keys removed; `scaleIn` from 0.96 over the popup-in duration; one definition per animation
- change: `apps/wallet/tailwind.config.ts`, `apps/wallet/src/theme/tokens.ts`
- proof: build with the aliases removed fails on no file (after the view tasks land)

KIT-38
- severity: inconsistent
- where: dark theme accents, light sheets
- what: the dark `primary-muted` tint uses the old accent hue, not the current fill; the light popover and raised sheet equal the page colour, so a light popover over the page has no edge but its shadow
- evidence: `apps/wallet/src/theme/catalogue.ts:110`, `apps/wallet/src/theme/catalogue.ts:28`
- expected: dark `primary-muted` = the dark fill `#2A68E6` at 14 %; light popover and raised sheet one step above the page (the card white)
- change: `apps/wallet/src/theme/catalogue.ts`
- proof: render shell-d-home menu open (light) and a selected chip (dark)

KIT-39
- severity: polish
- where: tokens
- what: the switch thumb reuses the QR light colour; off-scale tokens `--radius-14`, `--size-icon-30`, `--size-icon-42` remain
- evidence: `apps/wallet/src/theme/tokens.ts:287`, `apps/wallet/src/theme/tokens.ts:123`, `apps/wallet/src/theme/tokens.ts:210`
- expected: an own `--color-switch-thumb` value; off-scale tokens removed with their users
- change: `apps/wallet/src/theme/tokens.ts`
- proof: unit case on the token list

KIT-40
- severity: inconsistent
- where: or-divider, separators
- what: the or-divider line is drawn in the control fill (1.08:1 in light), unlike the separator token used by every row group
- evidence: `apps/wallet/src/components/ui/controls.tsx:701`
- expected: `bg-pax-separator` 1px (or hairline token)
- change: `apps/wallet/src/components/ui/controls.tsx`
- proof: render onboarding sign-in (light)

### Inconsistent — the sweep of the views

KIT-41
- severity: inconsistent
- where: activity (phone list, desktop), transaction detail, account history
- what: sent amounts carry an ASCII hyphen ("-1.25 PAX") in the activity list and the detail page, while the home's recent activity, token page and portfolio figures use the real minus sign ("−1.25 PAX"); the same transaction looks different on two views
- evidence: `apps/wallet/src/widgets/transactions/TransactionRow.tsx:129`, `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:271`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:203`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:216`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:458`, `apps/wallet/src/account/HistoryView.tsx:101`
- expected: every signed figure through the kit sign helper (`apps/wallet/src/components/ui/kit-styles.ts:148`): "−" (U+2212) for out, "+" for in, no sign for self
- change: the view files listed
- proof: case on TransactionRow and TxDetail amount strings; render shell-activity and its detail

KIT-42
- severity: inconsistent
- where: token page activity, home side panel (desktop), transaction detail, account history, token info card
- what: addresses are shortened by a helper that prints three dots and 4+2 head ("0x1234...abcd"), beside views using "0x1234…abcd" (6 + "…" + 4); the accounts view has a second helper giving 8 + "…" + 6; five private copies of the 6…4 helper exist
- evidence: `apps/wallet/src/lib/format.ts:10`, `apps/wallet/src/widgets/accounts/accountFacts.ts:20`, `apps/wallet/src/widgets/receive/ReceiveWidget.tsx:27`, `apps/wallet/src/widgets/contacts/ContactsPage.tsx:20`, `apps/wallet/src/widgets/contacts/palette.ts:5`, `apps/wallet/src/widgets/send/sendEntry.ts:127`, `apps/wallet/src/widgets/swap/FactsGroup.tsx:17`
- expected: one helper (`shortForm`, `apps/wallet/src/components/ui/kit-styles.ts:139`): first 6 + "…" + last 4, shown in mono; `shortenAddress` delegates to it
- change: `apps/wallet/src/lib/format.ts` and the view files listed
- proof: case on `shortenAddress('0x' + 40 hex)` = 6…4 with "…"; render shell-token activity and shell-d-home side panel

KIT-43
- severity: inconsistent
- where: token page activity (phone and desktop), home side panel (desktop)
- what: the activity row is hand-drawn twice instead of using the kit activity row: received amounts in green but no failed/pending styling, 15 amounts, separator by a raw inset shadow, address not mono
- evidence: `apps/wallet/src/widgets/tokenDetail/ActivityFeed.tsx:60`, `apps/wallet/src/widgets/tokenDetail/ActivityFeed.tsx:88`, `apps/wallet/src/widgets/portfolio/PortfolioSide.tsx:125`
- expected: the kit `ActivityRow` inside a `ListGroup`, same as the activity tab
- change: `apps/wallet/src/widgets/tokenDetail/ActivityFeed.tsx`, `apps/wallet/src/widgets/portfolio/PortfolioSide.tsx`
- proof: render shell-token and shell-d-home with history; rows match shell-activity

KIT-44
- severity: inconsistent
- where: every view that shows a region as unavailable, empty or loading
- what: region states exist three times outside the kit (`RegionMessage`/`RegionNote`/`SkeletonRows` in portfolio, `RegionLoading`/`RegionEmpty`/`RegionUnavailable` in surfaces, Notice-with-Retry in activity and the token chooser) and the kit `RegionState` is used by none; an unavailable region shows a red dot + ghost pill in one view, a red alert glyph + secondary button in another, a warning box in a third
- evidence: `apps/wallet/src/widgets/portfolio/states.tsx:47`, `apps/wallet/src/surfaces/Surface.tsx:75`, `apps/wallet/src/surfaces/Surface.tsx:108`, `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:244`, `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:387`, `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx:177`, `apps/wallet/src/components/ui/card.tsx:129`
- expected: one region state: empty = one 15 secondary sentence; unavailable = 20 danger glyph, one 15 line naming what did not answer, compact secondary "Try again"; loading = final-size placeholders; all through `RegionState`
- change: the view files listed (kit `RegionState` already exists)
- proof: render shell-home, shell-activity, shell-swap token chooser in their unavailable states

KIT-45
- severity: inconsistent
- where: send (all steps), activity, token chart, names, settings
- what: a whole step shows a 32 spinner in the middle of the page while the flow loads (`<Spinner size={32} className="mx-auto mt-10"/>`), while other views show final-size placeholders; the activity row status uses a raw `Loader2 animate-spin`
- evidence: `apps/wallet/src/widgets/send/steps/RecipientStep.tsx:37`, `apps/wallet/src/widgets/send/steps/AmountStep.tsx:33`, `apps/wallet/src/widgets/send/steps/ReviewStep.tsx:74`, `apps/wallet/src/widgets/send/steps/ResultStep.tsx:35`, `apps/wallet/src/widgets/send/steps/ResultStep.tsx:86`, `apps/wallet/src/widgets/transactions/TransactionRow.tsx:51`
- expected: page content loading = placeholders of the final layout; spinners only inside a busy button or a status glyph, through the kit Spinner
- change: the view files listed
- proof: render shell-send at each step before the flow resolves

KIT-46
- severity: inconsistent
- where: swap result, activity
- what: a swap in progress is shown in the accent role and a timed-out swap in the warning role with a spinner, while progress elsewhere is the info tone and the spinner means "still working"
- evidence: `apps/wallet/src/widgets/swap/SwapResult.tsx:297`, `apps/wallet/src/widgets/swap/SwapResult.tsx:302`
- expected: progress = info tone; refusal = warning; failure = danger; a timeout shows the warning glyph, not a spinner
- change: `apps/wallet/src/widgets/swap/SwapResult.tsx`
- proof: render shell-swap result progress and timeout

KIT-47
- severity: inconsistent
- where: every view, page and region titles
- what: page and section titles are drawn in at least nine forms: 34 bold (large title), 34 → desktop 24 semibold (setup steps, privacy), legacy 24 bold (lock), legacy 22 bold (transaction detail error, signed-out account), legacy 20 semibold (send failure), 17 semibold (token, names, portfolio side), 13 uppercase (discover, surfaces), 14 bold `text-sm` (account views), 17 semibold in the light ink (slippage sheet)
- evidence: `apps/wallet/src/widgets/walletSetup/SetupFrame.tsx:21`, `apps/wallet/src/widgets/lock/LockScreen.tsx:197`, `apps/wallet/src/widgets/lock/LockScreen.tsx:229`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:379`, `apps/wallet/src/widgets/send/steps/ResultStep.tsx:92`, `apps/wallet/src/app/account/AccountSignedOut.tsx:20`, `apps/wallet/src/account/AccountView.tsx:29`, `apps/wallet/src/account/AssetList.tsx:52`, `apps/wallet/src/account/HistoryView.tsx:79`, `apps/wallet/src/account/KernelPlan.tsx:299`, `apps/wallet/src/widgets/swap/SwapSlippageSheet.tsx:72`, `apps/wallet/src/app/privacy/page.tsx:43`
- expected: page title = `LargeTitle` (34/41 bold); desktop page title = `text-title` 17 semibold in the bar; dialog/sheet/result title = 17 semibold (`TYPE.title`); group title = 13 semibold uppercase secondary; region heading (desktop panels) = 17 semibold
- change: the view files listed
- proof: render onboarding, shell-send result failure, lock, shell-activity detail error

KIT-48
- severity: inconsistent
- where: discover (phone and desktop), names, surfaces
- what: group titles are drawn by hand as uppercase footnote in five places with copies of the same class string, and become 17 semibold only on the desktop in one of them
- evidence: `apps/wallet/src/widgets/discover/DiscoverWidget.tsx:128`, `apps/wallet/src/widgets/discover/DiscoverSearch.tsx:132`, `apps/wallet/src/widgets/discover/DiscoverSearch.tsx:201`, `apps/wallet/src/widgets/discover/DiscoverSearch.tsx:220`, `apps/wallet/src/widgets/discover/RowGroup.tsx:32`, `apps/wallet/src/widgets/pns/NamesParts.tsx:77`, `apps/wallet/src/account/AccountView.tsx:10`
- expected: the kit ListGroup title (`eyebrow`) on both interfaces
- change: the view files listed
- proof: render shell-discover and shell-d-discover

KIT-49
- severity: inconsistent
- where: swap, activity, transaction detail, token chooser, account menu (`app/account`)
- what: row groups are drawn as `rounded-16 bg-pax-surface` (a deprecated raised surface at radius 16) with 1px gaps as dividers, while the kit group is `rounded-card` (20) on the card surface with an inset separator from 16
- evidence: `apps/wallet/src/widgets/swap/FactsGroup.tsx:39`, `apps/wallet/src/widgets/swap/QuoteRows.tsx:159`, `apps/wallet/src/widgets/swap/SwapChartPanel.tsx:40`, `apps/wallet/src/widgets/swap/SwapForm.tsx:86`, `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx:184`, `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:341`, `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:392`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:365`, `apps/wallet/src/app/account/page.tsx:28`
- expected: `ListGroup` (card surface, `rounded-card`, inset separator), raised card in sheets
- change: the view files listed
- proof: render shell-swap with a quote, shell-activity, shell-d-swap

KIT-50
- severity: inconsistent
- where: account views (`account/*`)
- what: the account views are cards at `rounded-3xl` on a deprecated surface with legacy `text-sm`/`text-xs`/`text-size-10/11`, `wallet-space-y-*`, deprecated inks (`pax-muted`, `pax-light`, `pax-error`), 10px text and a raw `min-h-[36rem]`
- evidence: `apps/wallet/src/account/AccountView.tsx:9`, `apps/wallet/src/account/AccountView.tsx:27`, `apps/wallet/src/account/AssetList.tsx:51`, `apps/wallet/src/account/HistoryView.tsx:78`, `apps/wallet/src/account/KernelPlan.tsx:131`, `apps/wallet/src/account/KernelPlan.tsx:298`, `apps/wallet/src/account/KernelPlan.tsx:375`, `apps/wallet/src/account/KernelNotice.tsx:27`, `apps/wallet/src/account/StatusLadder.tsx:68`, `apps/wallet/src/account/StatusLadder.tsx:73`
- expected: Card/ListGroup pieces, type tokens (no text below 11), current inks (`pax-secondary`, `pax-primary`, `pax-danger`), section gap 24
- change: `apps/wallet/src/account/*.tsx`
- proof: render the chain-account page (phone and desktop)

KIT-51
- severity: inconsistent
- where: swap (form, review, slippage, result, chart, legs, chooser, confirm, recovery)
- what: the swap views keep deprecated inks (`pax-light`, `pax-subtle`, `pax-mid`, `pax-mid-dark`, `pax-off-white`, `pax-error`, `pax-accent`), `glass-card`, `wallet-space-y`, legacy `text-xs/sm/lg`, radii 10/16, a raw `[176px]`, `[120px]`, `[60%]`
- evidence: `apps/wallet/src/widgets/swap/SwapForm.tsx:70`, `apps/wallet/src/widgets/swap/SwapForm.tsx:249`, `apps/wallet/src/widgets/swap/SwapSlippageSheet.tsx:85`, `apps/wallet/src/widgets/swap/SwapReviewSheet.tsx:75`, `apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx:60`, `apps/wallet/src/widgets/swap/QuoteRows.tsx:76`, `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx:82`, `apps/wallet/src/widgets/swap/SwapResult.tsx:334`, `apps/wallet/src/widgets/swap/SwapLegList.tsx:25`
- expected: current inks (`pax-primary/secondary/tertiary/danger/action-text`), kit Card/ListGroup, `rounded-control` (12) for the slippage options, type tokens, size tokens
- change: `apps/wallet/src/widgets/swap/*.tsx` (see the sweep table)
- proof: render shell-swap and shell-d-swap with a quote, review open, slippage open

KIT-52
- severity: inconsistent
- where: swap amount entry vs send amount entry
- what: swap draws its own raw amount input (`h-hit`, deprecated inks, caret in the old accent) and its own over-balance line, while send uses the kit AmountEntry; the two "enter an amount" screens differ in type, caret, placeholder colour and error form
- evidence: `apps/wallet/src/widgets/swap/SwapForm.tsx:234`, `apps/wallet/src/widgets/swap/SwapForm.tsx:256`, `apps/wallet/src/components/ui/controls.tsx:731`
- expected: the same amount type role (`TYPE.swapAmount`), caret in the action ink, placeholder in the tertiary ink, over-balance as the field error (13, danger, 16 glyph)
- change: `apps/wallet/src/widgets/swap/SwapForm.tsx`
- proof: render shell-swap and shell-send with an amount above balance

KIT-53
- severity: inconsistent
- where: swap recovery, signed-out account, offline page, accounts add button
- what: main buttons hand-drawn outside the kit: `bg-pax-accent … py-3 disabled:opacity-40`, a link in the old accent fill with no focus ring or press, a link imitating the fill button, a 44 accent disc
- evidence: `apps/wallet/src/widgets/swap/SwapRecoveryActions.tsx:38`, `apps/wallet/src/app/account/AccountSignedOut.tsx:23`, `apps/wallet/src/app/offline/page.tsx:30`, `apps/wallet/src/widgets/accounts/AccountsPanel.tsx:107`
- expected: kit Button (`size="block"`: 52, full round, 17 semibold, fill colour, press scale, keyboard ring, disabled as control surface with secondary ink); links use the Button's link form
- change: the view files listed
- proof: render offline, shell-accounts; signed-out account page

KIT-54
- severity: inconsistent
- where: legacy send confirmation dialog
- what: the confirm dialog is the legacy path: rows with hard-coded English labels ("Token", "Amount", "To", "Network", "Unavailable"), the full address unshortened, a quiet copy button with "Copy address"/"Copied" for 2 s, `wallet-space-y-4`, raw `h-4 w-4` glyph
- evidence: `apps/wallet/src/widgets/send/SendConfirmation.tsx:196`, `apps/wallet/src/widgets/send/SendConfirmation.tsx:226`, `apps/wallet/src/widgets/send/SendConfirmation.tsx:229`
- expected: the review step's facts group (catalogue labels, 6…4 address with the kit copy control), or the file removed if no view mounts it
- change: `apps/wallet/src/widgets/send/SendConfirmation.tsx`
- proof: grep shows the file unmounted, or render its dialog

KIT-55
- severity: inconsistent
- where: swap confirm dialog
- what: title case "Confirm Swap" on title and button; glass card; legacy type
- evidence: `apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx:53`, `apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx:54`, `apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx:60`
- expected: "Confirm swap" from the catalogue; kit Card/FactsCard
- change: `apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx`
- proof: render the dialog

KIT-56
- severity: inconsistent
- where: settings (about, advanced, choice lists, notifications, preferences, RPC, search)
- what: settings pages keep deprecated inks (`pax-light`, `pax-subtle`, `pax-mid`, `pax-mid-dark`, `pax-off-white`, `pax-accent`, `pax-error`); the RPC page shows "saved" for 2 s and a raw `h-4 w-4` check; the nonce error is drawn in the warning colour while other field errors are danger
- evidence: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx:25`, `apps/wallet/src/widgets/settings/pages/AdvancedPage.tsx:185`, `apps/wallet/src/widgets/settings/pages/AdvancedPage.tsx:193`, `apps/wallet/src/widgets/settings/pages/ChoiceList.tsx:100`, `apps/wallet/src/widgets/settings/pages/NotificationsPage.tsx:46`, `apps/wallet/src/widgets/settings/pages/PreferencesPage.tsx:78`, `apps/wallet/src/widgets/settings/pages/RpcPage.tsx:72`, `apps/wallet/src/widgets/settings/pages/RpcPage.tsx:107`, `apps/wallet/src/widgets/settings/SettingsSearch.tsx:30`
- expected: current inks; field errors in the danger ink through TextField's error; glyphs `size-glyph`
- change: `apps/wallet/src/widgets/settings/**`
- proof: render shell-settings pages (phone and desktop)

KIT-57
- severity: inconsistent
- where: transaction detail
- what: the detail page is drawn with deprecated inks, `rounded-16 bg-pax-surface`, raw `[120px]`, `[72px]`, `text-size-30`, the legacy 22 title, raw `size-3/5` glyphs, and a number formatter of its own (2/4/5 decimals) unlike the activity row
- evidence: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:106`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:363`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:369`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:401`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:410`
- expected: hero amount `TYPE.amount` with the shared token-amount formatter; FactsCard rows; current inks and size tokens
- change: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx`
- proof: render shell-activity detail (phone and desktop)

KIT-58
- severity: inconsistent
- where: activity list
- what: the activity row badge uses a raw `size-4` with `[&_svg]:size-2.5`, `ring-pax-bg`, deprecated inks; the list header strip uses `z-10` and the deprecated page colour
- evidence: `apps/wallet/src/widgets/transactions/TransactionRow.tsx:59`, `apps/wallet/src/widgets/transactions/TransactionRow.tsx:86`, `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:324`
- expected: kit ActivityRow badge; z from the scale (`z-sticky`); `bg-pax-page`
- change: `apps/wallet/src/widgets/transactions/*.tsx`
- proof: render shell-activity scrolled

KIT-59
- severity: inconsistent
- where: onboarding / wallet setup, lock
- what: step titles drop to `text-size-24 semibold` on the desktop while desktop titles elsewhere are 17 semibold in the bar or 34 in page; frames use the deprecated surface; the passkey and PIN titles use the legacy 24 role
- evidence: `apps/wallet/src/widgets/walletSetup/SetupFrame.tsx:21`, `apps/wallet/src/widgets/walletSetup/SetupFrame.tsx:71`, `apps/wallet/src/widgets/walletSetup/AddOrConnect.tsx:52`, `apps/wallet/src/widgets/lock/LockScreen.tsx:197`
- expected: one onboarding title role on each interface from type tokens (phone `text-large-title` bold, desktop `text-title`… whichever the desktop frame defines, in one place); current surface names
- change: `apps/wallet/src/widgets/walletSetup/*.tsx`, `apps/wallet/src/widgets/lock/LockScreen.tsx`
- proof: render onboarding and d-onboarding, lock

KIT-60
- severity: inconsistent
- where: accounts panel
- what: deprecated inks (`pax-light`, `pax-subtle`, `pax-off-white`, `pax-accent`, `pax-on-accent`) throughout the accounts panel
- evidence: `apps/wallet/src/widgets/accounts/AccountsPanel.tsx:103`, `apps/wallet/src/widgets/accounts/AccountsPanel.tsx:132`, `apps/wallet/src/widgets/accounts/AccountsPanel.tsx:150`, `apps/wallet/src/widgets/accounts/AccountsPanel.tsx:243`
- expected: current inks
- change: `apps/wallet/src/widgets/accounts/AccountsPanel.tsx`
- proof: render shell-accounts

KIT-61
- severity: inconsistent
- where: account area layout (`app/account`), privacy page
- what: the account layout and the privacy page use deprecated page colours and inks (`pax-bg`, `pax-light`, `pax-subtle`, `pax-off-white`, `pax-error`, `pax-surface`), raw `[20px]`, `[22px]`, `[13px]`, `text-size-20/24`, an opacity press, and their own large title instead of the kit's
- evidence: `apps/wallet/src/app/account/layout.tsx:60`, `apps/wallet/src/app/account/layout.tsx:67`, `apps/wallet/src/app/account/layout.tsx:78`, `apps/wallet/src/app/account/layout.tsx:95`, `apps/wallet/src/app/privacy/page.tsx:16`, `apps/wallet/src/app/privacy/page.tsx:29`, `apps/wallet/src/app/privacy/PrivacyHeader.tsx:33`, `apps/wallet/src/app/layout.tsx:282`
- expected: `LargeTitle`, `bg-pax-page`, current inks, type tokens
- change: `apps/wallet/src/app/account/*.tsx`, `apps/wallet/src/app/privacy/*.tsx`, `apps/wallet/src/app/layout.tsx`
- proof: render the privacy page and the account page (phone and desktop)

KIT-62
- severity: inconsistent
- where: token page
- what: the price hero uses `text-size-20`; the contract address is shortened with three dots; several stats use `toLocaleString()` without the wallet locale, so grouping differs from the rest of the page
- evidence: `apps/wallet/src/widgets/tokenDetail/PriceHero.tsx:28`, `apps/wallet/src/widgets/tokenDetail/InfoCard.tsx:53`, `apps/wallet/src/widgets/tokenDetail/InfoCard.tsx:64`, `apps/wallet/src/widgets/tokenDetail/PerformanceCard.tsx:24`
- expected: type token for the change line (`text-body`); 6…4 address; numbers through the wallet's locale formatter
- change: `apps/wallet/src/widgets/tokenDetail/*.tsx`
- proof: render shell-token and shell-d-token

KIT-63
- severity: inconsistent
- where: names (registration sheets)
- what: sheet glyphs at a raw `size-7` (28) while other sheet heads use the 48 glyph in a 96 disc or 20 in a 40 disc; "Find a name" and "Step n in progress" are hard-coded English
- evidence: `apps/wallet/src/widgets/pns/NamesSheets.tsx:83`, `apps/wallet/src/widgets/pns/NamesSheets.tsx:170`, `apps/wallet/src/widgets/pns/NamesSheets.tsx:236`, `apps/wallet/src/widgets/pns/NamesSheets.tsx:356`, `apps/wallet/src/widgets/pns/NamesMain.tsx:108`, `apps/wallet/src/widgets/pns/NamesProgress.tsx:50`
- expected: `IconDisc` sizes with token glyphs; catalogue wording
- change: `apps/wallet/src/widgets/pns/*.tsx`
- proof: render shell-names sheets

KIT-64
- severity: inconsistent
- where: discover search
- what: "Recent" and "Trending tokens" are hard-coded English; "Available · … PAX" drawn in the success ink as plain text; the table's label "Token rankings" is English
- evidence: `apps/wallet/src/widgets/discover/DiscoverSearch.tsx:99`, `apps/wallet/src/widgets/discover/DiscoverSearch.tsx:201`, `apps/wallet/src/widgets/discover/DiscoverSearch.tsx:220`, `apps/wallet/src/widgets/discover/RankedTokenList.tsx:175`
- expected: catalogue wording; status lines in the kit form
- change: `apps/wallet/src/widgets/discover/*.tsx`
- proof: render shell-discover search in a second language

KIT-65
- severity: inconsistent
- where: settings, preferences, about (English), sign-in, lock
- what: user-facing English strings in title case: "Lock Wallet" (lock menu), "Check Your Inbox" (sign-in code step), "Tap Share" (install), plus unused catalogue keys in title case ("Add Account", "Export Recovery Phrase", "Danger Zone", "Erase Wallet", "Switch Account", "Revoke All Sessions", "Wallet Mode", "Address Book", "Fresh Authentication")
- evidence: `apps/wallet/src/lib/locale/messages.ts:816`, `apps/wallet/src/lib/locale/messages.ts:1434`, `apps/wallet/src/lib/locale/messages.ts:1463`, `apps/wallet/src/lib/locale/messages.ts:812`, `apps/wallet/src/lib/locale/messages.ts:833`, `apps/wallet/src/lib/locale/messages.ts:1178`
- expected: sentence case everywhere ("Lock wallet", "Check your inbox", "Tap Share" keeps the iOS control name capitalised only); unused keys removed
- change: `apps/wallet/src/lib/locale/messages.ts`
- proof: case over the English catalogue: no value with two or more capitalised words except product and control names

KIT-66
- severity: inconsistent
- where: every view's section spacing
- what: the gap between sections is written as a literal in each view and differs: 24 in most (`gap-6`), 20 on receive, 32 on the home, 16 on the contact form, a top margin of 32 on account details; only eleven views use the section spacing token
- evidence: `apps/wallet/src/widgets/receive/ReceiveWidget.tsx:61`, `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:185`, `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:200`, `apps/wallet/src/widgets/accounts/AccountDetails.tsx:54`
- expected: sections separated by the section token (`gap-section`, 24) in every view
- change: the view files listed
- proof: render shell-receive, shell-home, shell-contacts form, shell-accounts detail and measure section gaps

KIT-67
- severity: inconsistent
- where: field errors in views
- what: field errors are hand-drawn in each view in four forms: footnote danger (onboarding restore), footnote "error" ink with a 16 glyph (swap review, slippage, swap form), 15 danger inline (swap amount), `text-xs` (account plan)
- evidence: `apps/wallet/src/widgets/walletSetup/RestoreEntry.tsx:260`, `apps/wallet/src/widgets/walletSetup/PhraseSteps.tsx:259`, `apps/wallet/src/widgets/swap/SwapReviewSheet.tsx:188`, `apps/wallet/src/widgets/swap/SwapSlippageSheet.tsx:146`, `apps/wallet/src/widgets/swap/SwapForm.tsx:337`, `apps/wallet/src/widgets/settings/pages/RpcPage.tsx:116`, `apps/wallet/src/account/KernelPlan.tsx:375`, `apps/wallet/src/surfaces/FeeChoice.tsx:240`
- expected: the kit field error: 13 footnote in `pax-danger`, 16 alert glyph, 8 below the field, announced as an alert
- change: the view files listed
- proof: render onboarding restore with a wrong word, shell-swap above balance, slippage invalid

KIT-68
- severity: inconsistent
- where: views with raw glyph sizes
- what: glyphs set with raw sizes (`size-4/5/6/7/8`, `h-4 w-4`, `w-5 h-5`) where size tokens exist; the back glyph is 24 in the shell kit while chevrons in rows are 16
- evidence: `apps/wallet/src/widgets/shell/kit.tsx:137`, `apps/wallet/src/widgets/shell/kit.tsx:142`, `apps/wallet/src/widgets/shell/kit.tsx:146`, `apps/wallet/src/widgets/shell/kit.tsx:151`, `apps/wallet/src/widgets/swap/TokenBadge.tsx:16`, `apps/wallet/src/widgets/lock/proof.tsx:169`, `apps/wallet/src/widgets/lock/PasskeyOptIn.tsx:114`, `apps/wallet/src/widgets/portfolio/TokenList.tsx:200`, `apps/wallet/src/widgets/portfolio/shell-route.tsx:29`, `apps/wallet/src/widgets/accounts/AccountDetails.tsx:79`, `apps/wallet/src/surfaces/FeeChoice.tsx:219`, `apps/wallet/src/app/privacy/PrivacyHeader.tsx:57`
- expected: `size-glyph` (20) for glyphs, `size-icon-tab` (24) for bar and tab icons, `size-icon-sm` (16) for chevrons and trailing marks
- change: the view files listed
- proof: grep case: no `size-[3-8]\b` or `h-4 w-4` on an svg in views

KIT-69
- severity: inconsistent
- where: secret page (recovery phrase/key), security
- what: the secret is shown in a `rounded-14` card (off the radius scale); the PIN change page uses the deprecated subtle ink
- evidence: `apps/wallet/src/widgets/security/SecretPage.tsx:119`, `apps/wallet/src/widgets/security/SecretPage.tsx:128`, `apps/wallet/src/widgets/security/ChangePinPage.tsx:76`
- expected: `rounded-card` (20) or `rounded-control` (12); current ink
- change: `apps/wallet/src/widgets/security/*.tsx`
- proof: render shell-settings secret page

KIT-70
- severity: inconsistent
- where: send token step, shell frame, desktop styles
- what: `rounded-16` on the send token list, `pax-surface` in the shell frame, `rounded-4` in the desktop style map
- evidence: `apps/wallet/src/widgets/send/steps/TokenStep.tsx:47`, `apps/wallet/src/widgets/shell/ShellWidget.tsx:50`, `apps/wallet/src/widgets/shell/desktop/styles.ts:27`
- expected: `rounded-card`, current surface names, radius tokens
- change: the view files listed
- proof: render shell-send token step and shell-d-frame

KIT-71
- severity: polish
- where: surfaces
- what: raw `[60%]` width in the surface frame; a method shown as the first 10 characters of call data; surface section titles hard-coded English ("Chain gas", "LayerX fees", "402 draws")
- evidence: `apps/wallet/src/surfaces/Surface.tsx:43`, `apps/wallet/src/surfaces/Surface.tsx:230`, `apps/wallet/src/surfaces/FeeChoice.tsx:164`, `apps/wallet/src/surfaces/FeeChoice.tsx:399`, `apps/wallet/src/surfaces/WebDataView.tsx:70`
- expected: width tokens; catalogue wording
- change: the view files listed
- proof: render a surface view

### Sweep tables

**Main buttons** — right form: kit `Button size="block"`: 52 high, fully round, 17 semibold, fill colour, press scale, keyboard ring, disabled as control surface + secondary ink.

| file:line | deviation |
|---|---|
| apps/wallet/src/widgets/swap/SwapRecoveryActions.tsx:38 | `bg-pax-accent py-3 disabled:opacity-40` |
| apps/wallet/src/app/account/AccountSignedOut.tsx:23 | link in old accent fill, `min-w-30`, no ring or press |
| apps/wallet/src/app/offline/page.tsx:30 | link imitating the fill button, 17 regular weight class `text-body font-semibold` duplicated |
| apps/wallet/src/widgets/accounts/AccountsPanel.tsx:107 | 44 accent disc in old accent colours |
| apps/wallet/src/components/ui/TransactionModals.tsx:1 | legacy buttons with `rounded-2xl`, `opacity-40` |

**Headings and page titles** — right form: page = `LargeTitle` 34/41 bold; dialog/sheet/result = 17 semibold; group = 13 semibold uppercase secondary.

| file:line | deviation |
|---|---|
| apps/wallet/src/widgets/walletSetup/SetupFrame.tsx:21 | desktop `text-size-24 font-semibold` |
| apps/wallet/src/widgets/lock/LockScreen.tsx:197, :229 | legacy 24 bold |
| apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:379 | legacy 22 bold, deprecated ink |
| apps/wallet/src/widgets/send/steps/ResultStep.tsx:92 | legacy 20 semibold |
| apps/wallet/src/app/account/AccountSignedOut.tsx:20 | legacy 22 bold, deprecated ink |
| apps/wallet/src/app/account/layout.tsx:78, :95 | own large title, deprecated ink |
| apps/wallet/src/app/privacy/page.tsx:16, :43 | `text-size-20`, `text-size-24` |
| apps/wallet/src/account/AccountView.tsx:29 | `text-sm font-bold` |
| apps/wallet/src/account/AssetList.tsx:52 | `text-sm font-bold` |
| apps/wallet/src/account/HistoryView.tsx:79 | `text-sm font-bold` |
| apps/wallet/src/account/KernelPlan.tsx:299 | `text-sm font-bold` |
| apps/wallet/src/widgets/swap/SwapSlippageSheet.tsx:72 | 17 semibold in deprecated ink |
| apps/wallet/src/widgets/security/DeviceLockPage.tsx:80 | own h2 17 semibold in a page (no large title) |
| apps/wallet/src/widgets/discover/DiscoverWidget.tsx:128 | hand-drawn group title, switches form on desktop |
| apps/wallet/src/widgets/discover/DiscoverSearch.tsx:132, :201, :220 | hand-drawn group titles |
| apps/wallet/src/widgets/discover/RowGroup.tsx:32 | hand-drawn group title |
| apps/wallet/src/widgets/pns/NamesParts.tsx:77 | hand-drawn group title |
| apps/wallet/src/account/AccountView.tsx:10 | `text-size-11`, raw tracking `[0.06em]` |

**List rows and row groups** — right form: `ListGroup` on the card surface, `rounded-card` 20, inset separator from 16, rows 44/52/56/72, chevron 16.

| file:line | deviation |
|---|---|
| apps/wallet/src/widgets/swap/FactsGroup.tsx:39 | `rounded-16 bg-pax-surface`, gap dividers |
| apps/wallet/src/widgets/swap/QuoteRows.tsx:159 | `rounded-16 bg-pax-surface` |
| apps/wallet/src/widgets/swap/TokenChooserSheet.tsx:184 | `rounded-16 bg-pax-surface`, gap dividers |
| apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:341, :392 | `rounded-16 bg-pax-surface`, gap dividers |
| apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:365 | `rounded-16 bg-pax-surface`, gap dividers |
| apps/wallet/src/app/account/page.tsx:28 | `rounded-inset bg-pax-surface`, gap dividers |
| apps/wallet/src/widgets/tokenDetail/ActivityFeed.tsx:63, :74 | hand-drawn row, raw inset shadow separator |
| apps/wallet/src/widgets/portfolio/PortfolioSide.tsx:125 | hand-drawn activity row |
| apps/wallet/src/widgets/send/steps/TokenStep.tsx:47 | `rounded-16` |

**Cards and surface levels** — right form: Card `rounded-card` p16 on `bg-pax-card`, raised card in sheets.

| file:line | deviation |
|---|---|
| apps/wallet/src/account/AccountView.tsx:27 | `rounded-3xl bg-pax-surface`, `min-h-[36rem]` |
| apps/wallet/src/account/AssetList.tsx:51 | `rounded-3xl bg-pax-surface` |
| apps/wallet/src/account/HistoryView.tsx:78 | `rounded-3xl bg-pax-surface` |
| apps/wallet/src/account/KernelPlan.tsx:131, :298 | `rounded-xl`, `rounded-3xl bg-pax-surface` |
| apps/wallet/src/account/KernelNotice.tsx:27 | `rounded-xl` |
| apps/wallet/src/widgets/swap/SwapChartPanel.tsx:40 | `rounded-16 bg-pax-surface` |
| apps/wallet/src/widgets/swap/SwapForm.tsx:86 | desktop `rounded-16 bg-pax-surface` against phone `rounded-card bg-pax-card` |
| apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx:60, :84 | `glass-card` |
| apps/wallet/src/widgets/swap/SwapRecoveryActions.tsx:15 | `rounded-2xl` |
| apps/wallet/src/widgets/security/SecretPage.tsx:119, :128 | `rounded-14` |
| apps/wallet/src/widgets/walletSetup/SetupFrame.tsx:71, :81, :189 | deprecated `pax-surface` |

**Icon sizes** — right form: glyph 20 `size-glyph`; bar/tab 24 `size-icon-tab`; chevron and trailing 16 `size-icon-sm`; disc sizes from `IconDisc`.

| file:line | deviation |
|---|---|
| apps/wallet/src/widgets/shell/kit.tsx:137, :142, :146, :151 | `size-6`, `size-4`, `size-5` |
| apps/wallet/src/widgets/pns/NamesSheets.tsx:83, :170, :236, :356 | `size-7` |
| apps/wallet/src/widgets/lock/proof.tsx:169 | `size-8` |
| apps/wallet/src/widgets/lock/PasskeyOptIn.tsx:114 | `size-5` |
| apps/wallet/src/widgets/lock/PinEntry.tsx:257 | `size-4` dots |
| apps/wallet/src/widgets/portfolio/TokenList.tsx:200, :208, :215 | `size-5` |
| apps/wallet/src/widgets/portfolio/shell-route.tsx:29 | `size-5` |
| apps/wallet/src/widgets/swap/SwapResult.tsx:298–301 | `size-5` |
| apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx:71 | `w-4 h-4` |
| apps/wallet/src/widgets/swap/TokenBadge.tsx:16 | `w-5 h-5`, `w-9 h-9` |
| apps/wallet/src/widgets/swap/SwapWidget.tsx:335 | `size-4` |
| apps/wallet/src/widgets/swap/SwapSlippageSheet.tsx:147 | `size-4` |
| apps/wallet/src/widgets/swap/SwapReviewSheet.tsx:189 | `size-4` |
| apps/wallet/src/widgets/swap/TokenChooserSheet.tsx:236 | `size-5`, old accent |
| apps/wallet/src/widgets/send/SendConfirmation.tsx:229 | `h-4 w-4` |
| apps/wallet/src/widgets/settings/pages/RpcPage.tsx:72 | `h-4 w-4` |
| apps/wallet/src/widgets/transactions/TransactionRow.tsx:59, :86 | `size-4`, `size-10`, `[&_svg]:size-5` |
| apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:401 | `size-5` |
| apps/wallet/src/widgets/accounts/AccountDetails.tsx:79 | `size-4` |
| apps/wallet/src/surfaces/FeeChoice.tsx:219 | `size-5` |
| apps/wallet/src/app/privacy/PrivacyHeader.tsx:57 | `size-4` |

**Amounts and fiat** — right form: sign through the kit sign helper ("−" U+2212 / "+"), tabular numerals, received in the success ink, sent in the primary ink, failed in tertiary; numbers through the wallet's locale formatter.

| file:line | deviation |
|---|---|
| apps/wallet/src/widgets/transactions/TransactionRow.tsx:129 | ASCII hyphen |
| apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:271 | ASCII hyphen |
| apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:203, :216, :458 | ASCII hyphen; own decimals (`toFixed(5)`, `toFixed(6)`) |
| apps/wallet/src/account/HistoryView.tsx:101 | ASCII hyphen |
| apps/wallet/src/widgets/tokenDetail/PerformanceCard.tsx:24, :25 | `toLocaleString()` without wallet locale |
| apps/wallet/src/widgets/tokenDetail/InfoCard.tsx:64 | `toLocaleString()` without wallet locale |
| apps/wallet/src/widgets/send/sendEntry.ts:251 | fixed `en-US` |
| apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:110, :111 | fixed `en-US` |
| apps/wallet/src/surfaces/InferenceView.tsx:225, :231 | raw `formatUnits` with all 18 decimals |
| apps/wallet/src/surfaces/WebDataView.tsx:301 | raw `formatUnits` |
| apps/wallet/src/widgets/swap/SwapForm.tsx:234 | own amount input, not the amount entry |

**Addresses** — right form: `shortForm` (6 + "…" + 4) in the mono face, kit copy control with a 1200 ms check.

| file:line | deviation |
|---|---|
| apps/wallet/src/lib/format.ts:10 | "..." and 6…4 only by accident of the default |
| apps/wallet/src/widgets/accounts/accountFacts.ts:20 | 8…6 form |
| apps/wallet/src/widgets/accounts/accountFacts.ts:15 | private copy of 6…4 |
| apps/wallet/src/widgets/receive/ReceiveWidget.tsx:27 | private copy |
| apps/wallet/src/widgets/contacts/ContactsPage.tsx:20 | private copy |
| apps/wallet/src/widgets/contacts/palette.ts:5 | private copy |
| apps/wallet/src/widgets/send/sendEntry.ts:127 | private copy |
| apps/wallet/src/widgets/swap/FactsGroup.tsx:17 | private copy |
| apps/wallet/src/widgets/tokenDetail/InfoCard.tsx:53 | three dots, not mono |
| apps/wallet/src/widgets/tokenDetail/ActivityFeed.tsx:84 | three dots, not mono |
| apps/wallet/src/widgets/portfolio/PortfolioSide.tsx:125 | three dots, not mono |
| apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:307, :455, :456 | three dots |
| apps/wallet/src/account/HistoryView.tsx:32, :33, :97 | three dots, 8…6 for assets |
| apps/wallet/src/widgets/transactions/TransactionRow.tsx:128 | correct form but not mono |
| apps/wallet/src/widgets/send/SendConfirmation.tsx:198 | full address |
| apps/wallet/src/widgets/send/SendConfirmation.tsx:189 | copied for 2000 ms |
| apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx:253 | copy confirmed by toast |
| apps/wallet/src/widgets/portfolio/TokenList.tsx:190 | copy confirmed by toast |

**Empty, loading and error states** — right form: placeholders of the final layout with one pulse; region empty one 15 secondary sentence; region unavailable 20 danger glyph + line + "Try again"; page states through `EmptyState`/`ErrorState`.

| file:line | deviation |
|---|---|
| apps/wallet/src/widgets/send/steps/RecipientStep.tsx:37 | whole-page 32 spinner |
| apps/wallet/src/widgets/send/steps/AmountStep.tsx:33 | whole-page 32 spinner |
| apps/wallet/src/widgets/send/steps/ReviewStep.tsx:74 | whole-page 32 spinner |
| apps/wallet/src/widgets/send/steps/ResultStep.tsx:35, :86 | whole-page 32 spinner |
| apps/wallet/src/widgets/transactions/TransactionRow.tsx:51 | raw `Loader2 animate-spin` |
| apps/wallet/src/widgets/portfolio/states.tsx:47, :76 | own region-state family |
| apps/wallet/src/surfaces/Surface.tsx:75, :95, :108 | own region-state family |
| apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:244, :387 | Notice warning as region error |
| apps/wallet/src/widgets/swap/TokenChooserSheet.tsx:177 | Notice warning as region error |
| apps/wallet/src/app/account/layout.tsx:59 | own alert card |
| apps/wallet/src/widgets/swap/SwapResult.tsx:297, :302 | progress in accent, timeout with spinner |

**Form fields and errors** — right form: TextField 48, radius 12, resting boundary, error = 13 danger line with 16 glyph.

| file:line | deviation |
|---|---|
| apps/wallet/src/widgets/swap/SwapSlippageSheet.tsx:98, :102 | raw input, `rounded-10`, deprecated inks |
| apps/wallet/src/widgets/swap/SwapForm.tsx:234, :256, :337 | raw input; two error forms |
| apps/wallet/src/widgets/walletSetup/RestoreEntry.tsx:208, :260 | raw input (grid cells; acceptable) with own error line |
| apps/wallet/src/widgets/walletSetup/PhraseSteps.tsx:259 | own error line |
| apps/wallet/src/widgets/swap/SwapReviewSheet.tsx:188 | own error line, deprecated ink |
| apps/wallet/src/widgets/settings/pages/RpcPage.tsx:116 | own error line, deprecated ink |
| apps/wallet/src/widgets/settings/pages/AdvancedPage.tsx:185 | error in warning ink |
| apps/wallet/src/account/KernelPlan.tsx:375 | `text-xs pax-error` |
| apps/wallet/src/surfaces/FeeChoice.tsx:240 | own error line |
| apps/wallet/src/widgets/pns/NamesMain.tsx:135 | FieldStatus (15) instead of field error (13) |

**Toasts against inline messages** — right form: a toast for a finished background action; inline for anything about the content in view; copy confirms in place.

| file:line | deviation |
|---|---|
| apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx:253 | toast for copy |
| apps/wallet/src/widgets/portfolio/TokenList.tsx:190 | toast for copy |
| apps/wallet/src/widgets/security/SecretPage.tsx:85 | toast for copy (acceptable: also warns about the clipboard) |
| apps/wallet/src/widgets/swap/SwapResult.tsx:140 | toast and in-place check both on copy |
| apps/wallet/src/widgets/shell/desktop/ToastStack.tsx:118 | own toast piece, `rounded-16` |

**Section spacing** — right form: `gap-section` (24) between sections.

| file:line | deviation |
|---|---|
| apps/wallet/src/widgets/receive/ReceiveWidget.tsx:61 | 20 |
| apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:185 | 32 |
| apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:200 | 16 `space-y-4` |
| apps/wallet/src/widgets/accounts/AccountDetails.tsx:54 | top 32 |
| apps/wallet/src/widgets/send/SendConfirmation.tsx:226 | `wallet-space-y-4` |
| apps/wallet/src/account/AccountView.tsx:9, :39 | `wallet-space-y` |
| apps/wallet/src/account/KernelPlan.tsx:123, :124, :165, :167 | `wallet-space-y` |

**Wording form** — right form: sentence case, no full stop on titles, labels and buttons, "…" (one character) for elisions.

| file:line | deviation |
|---|---|
| apps/wallet/src/lib/format.ts:10 | "..." in every shortened address it makes |
| apps/wallet/src/lib/locale/messages.ts:816 | "Lock Wallet" |
| apps/wallet/src/lib/locale/messages.ts:1434 | "Check Your Inbox" |
| apps/wallet/src/lib/locale/messages.ts:812–866, :1178 | unused title-case keys |
| apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx:53, :54 | "Confirm Swap" |
| apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx:149 | "Unknown Token" (and hard-coded) |
| apps/wallet/src/components/ui/WhatsNewModal.tsx:29–47, :99 | "Instant Swap", "Discover Tokens", "Portfolio Charts", "Safer Approvals", "Close What's New" |
| apps/wallet/src/components/ui/SlippageDrawer.tsx:87 | "Swap Settings" |
| apps/wallet/src/components/ui/NetworkErrorScreen.tsx:68 | "Try Again" |
| apps/wallet/src/widgets/swap/swapFormat.ts:75 | "Result unknown" hard-coded |

**Literal values and legacy classes in views** — right form: tokens only; deprecated names → current: `pax-bg`→`pax-page`, `pax-surface`→`pax-card`, `pax-off-white`→`pax-strong`, `pax-light`→`pax-primary`, `pax-subtle`/`pax-muted`→`pax-secondary`, `pax-mid`/`pax-mid-dark`→`pax-tertiary`, `pax-error`→`pax-danger`, `pax-accent` (ink)→`pax-action-text`, `pax-accent` (fill)→`pax-fill`, `pax-on-accent`→`pax-on-fill`; `text-xs/sm/base/lg`→type tokens; `rounded-lg/xl/2xl/3xl/10/14/16`→`rounded-control/card/sheet/inset`; `glass-card`→Card; `wallet-space-y-*`→`gap-*`.

| file | lines |
|---|---|
| apps/wallet/src/account/AccountView.tsx | 9, 10, 13, 27, 29, 39 |
| apps/wallet/src/account/AssetList.tsx | 18, 19, 21, 51, 52 |
| apps/wallet/src/account/HistoryView.tsx | 78, 79, 82, 89, 92, 95, 100, 107, 136 |
| apps/wallet/src/account/KernelNotice.tsx | 11, 18, 27 |
| apps/wallet/src/account/KernelPlan.tsx | 123, 124, 131, 136, 145, 152, 165, 167, 173, 298, 299, 375 |
| apps/wallet/src/account/StatusLadder.tsx | 67, 68, 73, 219 |
| apps/wallet/src/app/account/AccountSignedOut.tsx | 20, 23 |
| apps/wallet/src/app/account/layout.tsx | 60, 67, 73, 78, 91, 95 |
| apps/wallet/src/app/account/page.tsx | 28, 34, 37 |
| apps/wallet/src/app/layout.tsx | 282 |
| apps/wallet/src/app/privacy/PrivacyHeader.tsx | 33 |
| apps/wallet/src/app/privacy/page.tsx | 16, 20, 25, 29, 35, 43 |
| apps/wallet/src/surfaces/Surface.tsx | 43 |
| apps/wallet/src/widgets/accounts/AccountsPanel.tsx | 103, 107, 132, 147, 150, 158, 243 |
| apps/wallet/src/widgets/security/ChangePinPage.tsx | 76 |
| apps/wallet/src/widgets/security/SecretPage.tsx | 119, 128 |
| apps/wallet/src/widgets/send/SendConfirmation.tsx | 226 |
| apps/wallet/src/widgets/send/steps/TokenStep.tsx | 47 |
| apps/wallet/src/widgets/settings/SettingsSearch.tsx | 30 |
| apps/wallet/src/widgets/settings/pages/AboutPage.tsx | 25, 40, 41, 46, 47, 60, 63 |
| apps/wallet/src/widgets/settings/pages/AdvancedPage.tsx | 159, 193, 198 |
| apps/wallet/src/widgets/settings/pages/ChoiceList.tsx | 100, 103 |
| apps/wallet/src/widgets/settings/pages/NotificationsPage.tsx | 46, 47 |
| apps/wallet/src/widgets/settings/pages/PreferencesPage.tsx | 78, 93 |
| apps/wallet/src/widgets/settings/pages/RpcPage.tsx | 107, 116 |
| apps/wallet/src/widgets/shell/ShellWidget.tsx | 50 |
| apps/wallet/src/widgets/shell/desktop/ToastStack.tsx | 118 |
| apps/wallet/src/widgets/shell/desktop/styles.ts | 27 |
| apps/wallet/src/widgets/swap/FactsGroup.tsx | 31, 38, 39, 45, 48, 59 |
| apps/wallet/src/widgets/swap/QuoteRows.tsx | 66, 69, 76, 78, 130, 143, 159, 162, 168 |
| apps/wallet/src/widgets/swap/SwapChartPanel.tsx | 35–43 |
| apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx | 31, 60, 63, 64, 65, 75, 76, 78, 84, 86–106 |
| apps/wallet/src/widgets/swap/SwapForm.tsx | 70, 71, 86, 192, 208, 219, 249, 256, 260, 265 (`z-10`), 275, 288, 294, 310, 333, 337 |
| apps/wallet/src/widgets/swap/SwapLegList.tsx | 13, 25, 26 |
| apps/wallet/src/widgets/swap/SwapRecoveryActions.tsx | 15, 28, 38, 52 |
| apps/wallet/src/widgets/swap/SwapResult.tsx | 141, 330, 334 |
| apps/wallet/src/widgets/swap/SwapReviewSheet.tsx | 75, 96, 143, 155, 158, 188 |
| apps/wallet/src/widgets/swap/SwapSlippageSheet.tsx | 72, 73, 85, 87, 98, 117, 121, 135, 146 |
| apps/wallet/src/widgets/swap/SwapWidget.tsx | 503 |
| apps/wallet/src/widgets/swap/TokenChooserSheet.tsx | 82, 184, 221, 222, 226, 230, 236 |
| apps/wallet/src/widgets/tokenDetail/PriceHero.tsx | 28 |
| apps/wallet/src/widgets/transactions/TransactionRow.tsx | 59, 63, 64, 86 |
| apps/wallet/src/widgets/transactions/TransactionsWidget.tsx | 324 (`z-10`), 333, 341, 392, 404 |
| apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx | 334, 363, 365, 369, 379, 380, 401, 410, 414, 427 |
| apps/wallet/src/widgets/walletSetup/AddOrConnect.tsx | 52 |
| apps/wallet/src/widgets/walletSetup/SetupFrame.tsx | 21, 71, 81, 189 |

## Proposed tasks

Tasks never share a path. The kit tasks (K1–K5) land first or together; the view groups only consume existing kit pieces and current token names, and KIT-37's removal of the deprecated aliases waits for all view groups.

**K1 — Tokens, colours and global stylesheet**
- defects: KIT-3, KIT-4 (catalogue part), KIT-5, KIT-6, KIT-7, KIT-36, KIT-37, KIT-38, KIT-39
- paths: `apps/wallet/src/theme/catalogue.ts`, `apps/wallet/src/theme/tokens.ts`, `apps/wallet/src/theme/KonstaRoot.tsx`, `apps/wallet/src/app/globals.css`, `apps/wallet/tailwind.config.ts`
- render views: shell-home, shell-swap, shell-settings, shell-activity, shell-d-home, offline (light and dark)

**K2 — Type map and core primitives**
- defects: KIT-8 (ErrorState default), KIT-10, KIT-11, KIT-12 (kit-styles, primitives parts), KIT-13, KIT-16 (primitives part), KIT-17, KIT-18, KIT-19, KIT-20, KIT-22 (ToastRegion part), KIT-31 (FactsCard part)
- paths: `apps/wallet/src/components/ui/kit-styles.ts`, `apps/wallet/src/components/ui/primitives.tsx`, `apps/wallet/src/components/ui/Skeletons.tsx`
- render views: shell-settings, shell-d-home, shell-discover, shell-activity, shell-send

**K3 — Controls, feedback, identity and discs**
- defects: KIT-1, KIT-2, KIT-4 (feedback part), KIT-9 (AddressPill), KIT-12 (controls part), KIT-14, KIT-15, KIT-16 (controls part), KIT-26 (AddressPill part), KIT-27, KIT-28, KIT-29, KIT-30, KIT-32, KIT-40
- paths: `apps/wallet/src/components/ui/controls.tsx`, `apps/wallet/src/components/ui/feedback.tsx`, `apps/wallet/src/components/ui/identity.tsx`, `apps/wallet/src/components/ui/disc.tsx`
- render views: shell-discover, shell-token, shell-accounts, shell-send, shell-names, onboarding

**K4 — Rows, cards, empty states and toasts**
- defects: KIT-16 (rows part), KIT-21, KIT-22 (toast part), KIT-23, KIT-24, KIT-25, KIT-26 (rows part), KIT-31 (InfoButton part)
- paths: `apps/wallet/src/components/ui/rows.tsx`, `apps/wallet/src/components/ui/card.tsx`, `apps/wallet/src/components/ui/EmptyState.tsx`, `apps/wallet/src/components/ui/toast.tsx`, `apps/wallet/src/components/ui/toaster.tsx`
- render views: shell-settings, shell-discover, shell-activity, shell-contacts, shell-home

**K5 — Legacy kit pieces and unused duplicates**
- defects: KIT-8 (NetworkErrorScreen part), KIT-33, KIT-34, KIT-35
- paths: `apps/wallet/src/components/ui/TransactionModals.tsx`, `apps/wallet/src/components/ui/WhatsNewModal.tsx`, `apps/wallet/src/components/ui/BackgroundStatus.tsx`, `apps/wallet/src/components/ui/ErrorBoundary.tsx`, `apps/wallet/src/components/ui/SlippageDrawer.tsx`, `apps/wallet/src/components/ui/NetworkErrorScreen.tsx`, `apps/wallet/src/components/ui/input-otp.tsx`, `apps/wallet/src/components/ui/security.tsx`, `apps/wallet/src/components/ui/media.tsx`
- render views: shell-home (what's new), shell-swap (recovery), shell-settings (secret, PIN)

**for widgets/swap**
- defects: KIT-42 (FactsGroup part), KIT-44 (TokenChooserSheet part), KIT-46, KIT-47 (slippage title), KIT-49 (swap part), KIT-51, KIT-52, KIT-53 (recovery), KIT-55, KIT-67 (swap part), KIT-68 (swap part)
- paths: `apps/wallet/src/widgets/swap/**`
- render views: shell-swap, shell-d-swap

**for widgets/send**
- defects: KIT-45 (send part), KIT-47 (result title), KIT-54, KIT-70 (TokenStep), KIT-42 (sendEntry part), KIT-9 (SendConfirmation part)
- paths: `apps/wallet/src/widgets/send/**`
- render views: shell-send, shell-d-send

**for widgets/transactions**
- defects: KIT-41 (list part), KIT-44 (activity part), KIT-45 (row spinner), KIT-49 (activity part), KIT-58
- paths: `apps/wallet/src/widgets/transactions/**`
- render views: shell-activity, shell-d-activity

**for widgets/txDetail**
- defects: KIT-41 (detail part), KIT-42 (detail part), KIT-47 (error title), KIT-49 (detail part), KIT-57
- paths: `apps/wallet/src/widgets/txDetail/**`
- render views: shell-activity (detail), shell-d-activity (detail)

**for widgets/tokenDetail**
- defects: KIT-9 (token part), KIT-42 (token part), KIT-43 (ActivityFeed), KIT-62
- paths: `apps/wallet/src/widgets/tokenDetail/**`
- render views: shell-token, shell-d-token

**for widgets/portfolio**
- defects: KIT-9 (TokenList part), KIT-43 (PortfolioSide), KIT-44 (states part), KIT-66 (home), KIT-68 (portfolio part)
- paths: `apps/wallet/src/widgets/portfolio/**`
- render views: shell-home, shell-d-home

**for widgets/settings**
- defects: KIT-56, KIT-67 (RPC part)
- paths: `apps/wallet/src/widgets/settings/**`
- render views: shell-settings

**for widgets/accounts**
- defects: KIT-42 (accountFacts part), KIT-53 (add disc), KIT-60, KIT-66 (details), KIT-68 (details glyph)
- paths: `apps/wallet/src/widgets/accounts/**`
- render views: shell-accounts, shell-d-accounts

**for widgets/walletSetup and widgets/lock**
- defects: KIT-47 (setup, lock part), KIT-59, KIT-67 (restore, phrase), KIT-68 (lock part)
- paths: `apps/wallet/src/widgets/walletSetup/**`, `apps/wallet/src/widgets/lock/**`
- render views: onboarding, d-onboarding

**for widgets/discover**
- defects: KIT-48 (discover part), KIT-64
- paths: `apps/wallet/src/widgets/discover/**`
- render views: shell-discover, shell-d-discover

**for widgets/pns**
- defects: KIT-48 (names part), KIT-63, KIT-67 (NamesMain)
- paths: `apps/wallet/src/widgets/pns/**`
- render views: shell-names, shell-d-names

**for widgets/contacts and widgets/receive**
- defects: KIT-42 (contacts, receive copies), KIT-66 (receive, contact form)
- paths: `apps/wallet/src/widgets/contacts/**`, `apps/wallet/src/widgets/receive/**`
- render views: shell-contacts, shell-receive, shell-d-receive

**for widgets/security**
- defects: KIT-69
- paths: `apps/wallet/src/widgets/security/**`
- render views: shell-settings (security pages)

**for widgets/shell**
- defects: KIT-22 (ToastStack), KIT-68 (shell kit), KIT-70 (frame, desktop styles)
- paths: `apps/wallet/src/widgets/shell/**`
- render views: shell-chrome, shell-d-frame, shell-d-palette

**for surfaces**
- defects: KIT-44 (surfaces family), KIT-67 (FeeChoice), KIT-68 (FeeChoice), KIT-71
- paths: `apps/wallet/src/surfaces/**`
- render views: none rendered (read)

**for account**
- defects: KIT-41 (history), KIT-42 (history), KIT-47 (account titles), KIT-50, KIT-67 (plan)
- paths: `apps/wallet/src/account/**`
- render views: none rendered (read)

**for app**
- defects: KIT-47 (account layout, signed-out, privacy), KIT-49 (account menu), KIT-53 (signed-out, offline), KIT-61, KIT-68 (privacy header)
- paths: `apps/wallet/src/app/account/**`, `apps/wallet/src/app/privacy/**`, `apps/wallet/src/app/offline/**`, `apps/wallet/src/app/layout.tsx`
- render views: offline

**for lib**
- defects: KIT-8 (catalogue retry), KIT-42 (`shortenAddress`), KIT-65
- paths: `apps/wallet/src/lib/format.ts`, `apps/wallet/src/lib/locale/messages.ts`
- render views: shell-token, shell-d-home, shell-settings
