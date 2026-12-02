# Wallet interface: open defects of the phone shell

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

PHONE-1
- severity: broken
- where: phone, Android (Material look), every switch (Settings, security, notifications, any `Toggle`)
- what: On Android the switch has no thumb. Only the track changes colour, so on and off are hard to tell apart and the control looks broken.
- evidence: `apps/wallet/src/components/ui/primitives.tsx:551-567`. The class list hides `[&>span:nth-of-type(1)]` and styles `nth-of-type(2)` and `(4)`, which matches the iOS markup of the library switch. The Material switch renders a single span after the input, so rule 563 hides the Material thumb. Only the `bgIos`, `checkedBgIos` and `thumbBgIos` colours are bound.
- expected: The switch keeps the library's Material form on Android, with a track, a visible thumb, and the checked thumb moving to the end. Material colours are bound to the same tokens as iOS: track `--color-switch-off` / `--color-accent`, thumb `--color-switch-thumb`. The iOS-only geometry overrides go under the `ios:` variant.
- change: `apps/wallet/src/components/ui/primitives.tsx`
- proof: A case renders `Toggle` with `theme="material"` checked and unchecked, and asserts a visible thumb element with non-zero size and a different position in each state. Render shell-chrome "settings page sheet" with the platform set to android at 390, dark and light.

PHONE-2
- severity: broken
- where: phone, any held flow (send being submitted, swap signing, sign-in, security flows) inside a sheet or pushed page
- what: The Escape key, the browser or Android back gesture, the sheet's close (X) control and the back control still dismiss the sheet or page while a flow holds the shell. The user can leave a send or a signing step midway, and the flow's component unmounts. Only the sheet drag and the scrim tap respect the hold.
- evidence: `apps/wallet/src/widgets/shell/ShellLayout.tsx:60-69` (phone Escape calls `core.pop()` with no hold check; the desktop handler at `apps/wallet/src/widgets/shell/ShellProvider.tsx:519-534` does check). `apps/wallet/src/widgets/shell/ShellProvider.tsx:247-284` (popstate never reads `holds`). `apps/wallet/src/widgets/shell/ShellProvider.tsx:336-345` (`pop`, guard checks dirty only, `guarded` at 217-224). `apps/wallet/src/widgets/shell/PageSheetHost.tsx:144` (`onClose={() => core.closeSheet()}` with no check). Compare `apps/wallet/src/widgets/shell/PageSheetHost.tsx:195,198,222`, which do check.
- expected: While `holds.length > 0`: Escape, the close control, the back control and `pop` do nothing. The close and back controls show as disabled (`aria-disabled="true"`, 40 % opacity). A popstate during a hold re-pushes the current location (`commit(previous,'push')`, as the dirty-sheet branch already does) and stays put. The same rule applies on both interfaces.
- change: `apps/wallet/src/widgets/shell/ShellProvider.tsx`, `apps/wallet/src/widgets/shell/ShellLayout.tsx`, `apps/wallet/src/widgets/shell/PageSheetHost.tsx`
- proof: Cases in the shell provider tests: with `hold('send')` active, `pop()`, `closeSheet()` from the close control, a dispatched popstate and an Escape keydown each leave `location` unchanged. Render a send sheet in a held state with the close control shown disabled.

PHONE-3
- severity: broken
- where: phone, Android and browser, a deep address opened cold or a reload on a pushed page or an open sheet (for example a token page or the send sheet)
- what: Back (Android system back, browser back) leaves the wallet instead of returning to the tab root. The cold location is written with `replaceState` at depth 0, so there is no wallet entry beneath it.
- evidence: `apps/wallet/src/widgets/shell/ShellProvider.tsx:236-244` (mount: `replaceState(state, '', nav.toUrl(cold))` with depth 0). `apps/wallet/src/widgets/shell/navigator.ts:206-208` (`toUrl` encodes only the top route).
- expected: On a cold open whose location is deeper than the tab root, the shell writes the tab root with `replaceState` at depth 0, then each deeper level (pushed frames, then each sheet) with `pushState` at depth 1..n. Back walks down to the tab root, and only back at the root leaves the wallet.
- change: `apps/wallet/src/widgets/shell/ShellProvider.tsx`, `apps/wallet/src/widgets/shell/navigator.ts`
- proof: A case mounts the provider at a token-detail address and asserts `history.length` grew by the depth and that one `history.back()` shows the Wallet tab root. Render: open the send sheet address cold, go back once, and see the Wallet root.

PHONE-4
- severity: broken
- where: phone, any tab switch from a tab that has pushed pages or a running flow (swap signing, a typed amount, a scrolled list on a pushed page)
- what: Switching tabs unmounts the whole previous tab. The routes come back on return, but every page is rebuilt. Typed input, local state, scroll inside pushed pages and a running swap are lost. Unmounting the swap also releases its hold, so a signing in progress loses its screen.
- evidence: `apps/wallet/src/widgets/shell/TabStackView.tsx:189` (`<div key={location.tab} ...>` remounts on every tab change). `apps/wallet/src/widgets/shell/ShellProvider.tsx:306-326` (`switchTab` ignores `holds`, replaces history and saves only the root frame's scroll, 287-304).
- expected: Every visited tab's stack stays mounted. The inactive tabs get `hidden`, `inert` and `aria-hidden`, and each frame keeps its own scroll. A tab switch is refused while a flow holds the shell (the tab bar shows the other tabs as `aria-disabled`).
- change: `apps/wallet/src/widgets/shell/TabStackView.tsx`, `apps/wallet/src/widgets/shell/ShellProvider.tsx`
- proof: A case types into an input on a pushed page of the Swap tab, switches to Wallet and back, and asserts the input value and the pushed frame's `scrollTop` are kept. A case with `hold('swap')` asserts that `switchTab('wallet')` leaves the tab unchanged.

PHONE-5
- severity: broken
- where: phone, iOS, back swipe from the left edge on any pushed page
- what: During the swipe the page beneath is blank: the user drags the top page over an empty background instead of the previous page.
- evidence: `apps/wallet/src/widgets/shell/ShellFrame.tsx:123-125,135` sets inline `visibility: hidden` on every non-top frame after a fixed 400 ms. This inline style overrides the class `in-data-[shell-dragging]:visible` at `apps/wallet/src/widgets/shell/TabStackView.tsx:142`, which is meant to show the beneath layer while dragging.
- expected: While `data-shell-dragging` is set, the frame directly beneath the top frame is visible, offset at -30 % and moving to 0 with the drag. Hiding non-top frames is done in one place (the class in the stack view) with the `--motion-push` duration, not an inline 400 ms.
- change: `apps/wallet/src/widgets/shell/ShellFrame.tsx`, `apps/wallet/src/widgets/shell/TabStackView.tsx`
- proof: A case sets `data-shell-dragging` on the stack and asserts that the beneath frame's computed `visibility` is `visible`. Render a token page mid-drag at 390 if the render tool can hold a pointer, otherwise use the DOM assertion.

PHONE-36
- severity: broken
- where: phone and desktop, Swap tab, while signing or executing
- what: The swap holds the shell from an effect that depends on the whole `shell` object. Each hold change returns a new `shell`, so the effect releases and re-takes the hold in a loop and the hold flickers off during signing.
- evidence: `apps/wallet/src/widgets/swap/SwapWidget.tsx:274-277` (`useEffect(() => { if (!signing && !execution.executing) return; return shell.hold('swap'); }, [signing, execution.executing, shell]);`). The same bug is described and fixed in `apps/wallet/src/widgets/names/PNSWidget.tsx:25-35`, which depends on `hold` alone.
- expected: Depend on the stable `hold` (`const { hold } = useShell()`), as the names widget does.
- change: `apps/wallet/src/widgets/swap/SwapWidget.tsx`
- proof: A case renders the swap in its signing state and asserts that `holds` contains `swap` exactly once with no release in between.

PHONE-6
- severity: wrong-flow
- where: phone, a reload in the middle of a stack, or a reload with two sheets open (Settings over Accounts)
- what: After a reload only the top route of the current tab survives. Other tabs' pushed pages and the lower sheet are gone. The old history entries remain, but their session no longer matches, so back steps through entries that rebuild the cold location again and again before leaving.
- evidence: `apps/wallet/src/widgets/shell/navigator.ts:206-208` (`toUrl` holds only the top route), `apps/wallet/src/widgets/shell/navigator.ts:512` (`fromHistoryState` rejects other sessions). `apps/wallet/src/widgets/shell/ShellProvider.tsx:253-264` (an unknown state is rebuilt from the address with `replaceState` at depth 0).
- expected: The history state keeps the whole location (the serialised form already exists at `apps/wallet/src/widgets/shell/navigator.ts:214-215`). After a reload the shell takes it back from `history.state` when it is valid, whatever the session. A back press after a reload behaves exactly as before the reload.
- change: `apps/wallet/src/widgets/shell/navigator.ts`, `apps/wallet/src/widgets/shell/ShellProvider.tsx`
- proof: A case writes a history state with a pushed token page on Wallet and the accounts and settings sheets, remounts the provider, and asserts that the same location comes back. One `back()` then closes only the top sheet.

PHONE-7
- severity: wrong-flow
- where: phone, Android back after tab switches
- what: Tab switches replace the history entry, so after Wallet → Swap → Activity a back press leaves the wallet. The Android expectation is: back from a non-home tab returns to the home tab (Wallet), and back from Wallet's root leaves the wallet.
- evidence: `apps/wallet/src/widgets/shell/ShellProvider.tsx:323` (`commit(target, 'replace')`).
- expected: On Android, switching away from Wallet pushes one entry. Further tab switches replace that entry. Back from any other tab root returns to Wallet's root with its stack. On iOS the switch keeps the current behaviour (replace).
- change: `apps/wallet/src/widgets/shell/ShellProvider.tsx`
- proof: A case with platform android: switch to Swap, then to Activity, then `history.back()`. It asserts the tab is Wallet and that `history.length` grew by exactly one.

PHONE-8
- severity: wrong-flow
- where: phone, Android and desktop windows with touch
- what: The 20 px left-edge swipe-back zone is active on every platform. On Android it competes with the system back gesture, and it blocks taps on the first 20 px of each pushed page (list row starts, text selection).
- evidence: `apps/wallet/src/widgets/shell/TabStackView.tsx:21,170-175` (`EDGE_ZONE = 20`, with no platform check).
- expected: The edge swipe exists only when `data-platform="ios"` and `data-interface="phone"`. On Android, back is the system gesture and the header back control.
- change: `apps/wallet/src/widgets/shell/TabStackView.tsx`
- proof: A case renders the stack with platform android and asserts there is no edge-zone element. Render "pushed page" on android to check that the first column of rows can be tapped.

PHONE-9
- severity: wrong-flow
- where: phone, with the system "reduce motion" setting on
- what: With reduce motion on, the back swipe and the sheet's drag to dismiss are turned off entirely. Reduce motion should shorten animations, not remove gestures.
- evidence: `apps/wallet/src/widgets/shell/TabStackView.tsx:112,145`, `apps/wallet/src/widgets/shell/PageSheetHost.tsx:198,250`.
- expected: The gestures still work under reduced motion. Only the settle animation becomes an instant change (duration 0) or a 120 ms opacity cross-fade.
- change: `apps/wallet/src/widgets/shell/TabStackView.tsx`, `apps/wallet/src/widgets/shell/PageSheetHost.tsx`
- proof: A case with `prefers-reduced-motion: reduce` asserts that the sheet's `drag` prop is `"y"` and that the edge zone exists on iOS.

PHONE-10
- severity: wrong-flow
- where: phone, a page or sheet with pinned actions (send, swap, name registration, settings forms) while the on-screen keyboard is open
- what: The pinned action band rises above the keyboard, but the frame's bottom padding does not. The last fields and the end of the content stay under the band and the keyboard and cannot be scrolled into view. Fitted (non full-height) sheets do not move up with the keyboard either, so their lower fields are covered.
- evidence: `apps/wallet/src/widgets/shell/ShellFrame.tsx:104-111` (padding is the pinned height plus a literal `16px` and `env(safe-area-inset-bottom)`, with no `--shell-keyboard-inset`). `apps/wallet/src/widgets/shell/useShell.ts:117`. `apps/wallet/src/widgets/shell/PageSheetHost.tsx:200-260` (no keyboard handling). `apps/wallet/src/widgets/shell/ShellLayout.tsx:130-132` (`--shell-pinned-top` ignores the keyboard).
- expected: While the keyboard is open the frame's bottom padding is `var(--shell-keyboard-inset) + pinned height + var(--space-2)`. A fitted sheet's bottom is lifted by `var(--shell-keyboard-inset)`, its height is capped at `calc(100dvh - var(--shell-keyboard-inset) - max(var(--safe-area-top), 1rem))`, and the focused field is scrolled into view (`scrollIntoView({block:'nearest'})`).
- change: `apps/wallet/src/widgets/shell/ShellFrame.tsx`, `apps/wallet/src/widgets/shell/PageSheetHost.tsx`, `apps/wallet/src/widgets/shell/ShellLayout.tsx`, `apps/wallet/src/widgets/shell/useShell.ts`
- proof: A case sets `--shell-keyboard-inset: 300px` with the keyboard open and asserts that the frame's padding-bottom includes 300 px. Render shell-chrome "swap large title" with the keyboard state at 390 and check that the last control sits above the band.

PHONE-11
- severity: wrong-flow
- where: tablet; phone in landscape; a desktop browser resized across 768 px
- what: Crossing the interface threshold reloads the whole page, so the stack, open sheets and typed input are lost. Rotating a small tablet (portrait width 744, landscape 1133) reloads it on every turn. Tablets narrower than 768 in portrait (small iPads, 7–8 inch Android tablets) get the phone interface in portrait and the desktop interface in landscape.
- evidence: `apps/wallet/src/widgets/shell/InterfaceWatch.tsx` (reload after the query flips; settle 400 ms, guard 30 s). `apps/wallet/src/theme/interface.ts:15` (`(max-width: 767px), (pointer: coarse) and (max-height: 599px)`).
- expected: The interface is decided once per page load for coarse-pointer devices (a tablet keeps the interface it started with when rotated). Only a fine-pointer window that crosses the threshold switches, and only after asking or after the current flow ends (no reload while `holds.length > 0` or a sheet is dirty). Nothing typed is lost.
- change: `apps/wallet/src/widgets/shell/InterfaceWatch.tsx`, `apps/wallet/src/theme/interface.ts`
- proof: A case with `pointer: coarse` that flips the width query asserts no reload. A case with a hold active asserts no reload.

PHONE-12
- severity: wrong-flow
- where: Android in "desktop site" mode, Samsung DeX, Android tablets requesting the desktop site
- what: The platform comes only from the user agent naming "Android". A Chrome on Android that requests the desktop site sends a desktop user agent and gets the iOS form of the library controls (switch, radio, checkbox, progress).
- evidence: `apps/wallet/src/theme/interface.ts:27-29,32-62,81-86`.
- expected: The platform is android when `navigator.userAgentData?.platform === 'Android'`, or the user agent names Android, or the user agent names Linux with `navigator.maxTouchPoints > 0`. It is ios when the user agent names iPhone, iPad or iPod, or names Macintosh with `maxTouchPoints > 1`. Otherwise the platform is `ios` for the library form. The same function runs in the pre-paint script and in `readPlatform`.
- change: `apps/wallet/src/theme/interface.ts`
- proof: Cases for `platformFromUserAgent` with the Android desktop-site user agent and touch points 5 (android), iPadOS desktop (ios) and Windows (ios).

PHONE-13
- severity: wrong-flow
- where: phone, tapping the active tab in the tab bar
- what: The first tap on the active tab scrolls the page to the top, and only a second tap pops to the tab root. On a pushed page the usual behaviour is the reverse: the first tap returns to the tab root.
- evidence: `apps/wallet/src/widgets/shell/navigator.ts:595-601` (`retapAction`), `apps/wallet/src/widgets/shell/ShellProvider.tsx:601-622`.
- expected: Retap on a pushed page pops to the tab root (animated), then the root scrolls to the top. Retap on the root scrolls to the top. Retap does nothing while a flow holds the shell.
- change: `apps/wallet/src/widgets/shell/navigator.ts`, `apps/wallet/src/widgets/shell/ShellProvider.tsx`
- proof: A case for `retapAction` with a stack of 2 and `scrollTop` 300 returns `pop-to-root`.

PHONE-14
- severity: wrong-flow
- where: phone, keyboard and screen-reader users, back from a pushed page or sheet
- what: After a pop, focus moves to the heading of the page beneath. It does not go back to the row or button that opened the closed page, so a keyboard user loses their place in the list.
- evidence: `apps/wallet/src/widgets/shell/ShellLayout.tsx:73-98`.
- expected: The shell remembers the focused element per frame when it pushes or opens a sheet. On pop it restores focus to that element (`focus({preventScroll:true})`) if it is still connected, and falls back to the heading otherwise.
- change: `apps/wallet/src/widgets/shell/ShellLayout.tsx`
- proof: A case focuses a token row, pushes the token page, pops, and asserts that `document.activeElement` is the row.

PHONE-15
- severity: inconsistent
- where: phone, every page and sheet with pinned actions (send review, swap, receive, names)
- what: The pinned button band is inset 32 px from the screen edges while the content above it is inset 16 px. The main button is visibly narrower than the cards above it (button x 32–358 against cards 16–374 at 390 wide).
- evidence: `apps/wallet/src/widgets/shell/ShellPinnedActions.tsx:41` (`paddingInline: CHROME.gutter`) plus the inline variant's own `px-4` at `apps/wallet/src/components/ui/primitives.tsx:207-220` (used at `apps/wallet/src/widgets/shell/ShellPinnedActions.tsx:73`).
- expected: One gutter, `var(--space-4)` (16 px), on each side. The button spans the same width as the content column.
- change: `apps/wallet/src/widgets/shell/ShellPinnedActions.tsx`
- proof: Render shell-swap and shell-send at 390 and check that the button's left edge equals the card's left edge (16).

PHONE-16
- severity: inconsistent
- where: phone, every page with pinned actions inside the shell
- what: The pinned band has no background and no fade, so list content scrolls visibly behind the buttons and their surrounding space.
- evidence: `apps/wallet/src/widgets/shell/ShellPinnedActions.tsx:41-73` (the inline variant drops the kit fade, which is a `before:` gradient in the default variant at `apps/wallet/src/components/ui/primitives.tsx:207-220`).
- expected: The band has the page colour behind the buttons and a 24 px fade from transparent to `--color-pax-surface` above them, as the default pinned variant has.
- change: `apps/wallet/src/widgets/shell/ShellPinnedActions.tsx`
- proof: Render shell-activity scrolled to mid list with pinned actions at 390 dark and light. No row text may show through behind the button.

PHONE-17
- severity: inconsistent
- where: phone, the Settings and Send sheets (full height)
- what: When the device reports no top safe area (Android, browsers without a notch, installed apps without an inset), the full-height sheet starts at y = 0 and touches the status bar. No gap shows the page behind, so the sheet does not read as a sheet.
- evidence: `apps/wallet/src/widgets/shell/PageSheetHost.tsx:24,204-205` (`calc(100dvh - ${CHROME.safeTop})`). The token `--size-sheet-large: calc(100dvh - max(var(--safe-area-top), 1rem))` at `apps/wallet/src/theme/tokens.ts:186` exists and is not used.
- expected: The full-height sheet height is `var(--size-sheet-large)`, which always leaves at least 16 px of the page behind visible at the top.
- change: `apps/wallet/src/widgets/shell/PageSheetHost.tsx`
- proof: Render shell-chrome "settings page sheet" at 390 with a zero safe area and check that the sheet top is at 16 or more.

PHONE-18
- severity: inconsistent
- where: phone, sheet headers (accounts, settings, send, tx detail) compared with pushed-page headers
- what: The sheet close control is a 32 px grey disc, while trailing actions in the same header (for example the gear in the accounts sheet) are 44 px glass discs, so the two sit side by side at different sizes. The sheet's back control is a bare chevron, while a pushed page's back control is a 44 px glass disc.
- evidence: `apps/wallet/src/widgets/shell/kit.tsx:276` (sheet back: plain chevron `size-icon-lg`), `apps/wallet/src/widgets/shell/kit.tsx:288` (close: 32 px `bg-pax-container-high`), `apps/wallet/src/components/nav/ShellHeader.tsx:248-262` (pushed back: 44 glass disc).
- expected: Every header control (back, close, trailing action) in both sheet and page headers is the same 44 px target. Leading and trailing discs in a sheet header share one form: a 32 px visible disc of `--color-pax-container-high` centred in a 44 px hit area, with icon size `--size-icon`. Page headers use the glass disc on the bar.
- change: `apps/wallet/src/widgets/shell/kit.tsx`, `apps/wallet/src/components/nav/ShellHeader.tsx`
- proof: Render shell-chrome "accounts sheet" at 390 and check that the gear and the close control have the same visible size. A case asserts that each header control's hit box is 44×44.

PHONE-19
- severity: inconsistent
- where: phone, Android: tab bar, header capsule, header back disc
- what: On Android the blur is removed but the fill stays translucent (`--color-overlay-nav` and glass colours). List content ghosts through the tab bar and the header, and text crossing under the tab bar labels is hard to read. The toast already switches to an opaque raised fill on Android, so the chrome is inconsistent with it.
- evidence: `apps/wallet/src/components/nav/BottomNav.tsx:70-72,83`, `apps/wallet/src/components/nav/ShellHeader.tsx:210-214,226,408` (`android:[backdrop-filter:none]` with the translucent fill kept). Compare `apps/wallet/src/components/ui/toast.tsx` (`android:bg-pax-raised-card`).
- expected: On Android every glass surface keeps its shape and uses the opaque raised surface `--color-pax-raised-card` with no blur, like the toast.
- change: `apps/wallet/src/components/nav/BottomNav.tsx`, `apps/wallet/src/components/nav/ShellHeader.tsx`
- proof: Render shell-home with platform android at 390 dark and light, scrolled so that rows pass under the tab bar. No row text may be visible through the bar.

PHONE-20
- severity: inconsistent
- where: phone, Android and iOS: header, back control, tab bar, lists, buttons
- what: Apart from the library switch, radio, checkbox and progress, nothing in the frame changes between iOS and Android. The header title is centred with an iOS chevron on Android. Tapped self-drawn rows and buttons have no touch ripple on Android, because the library's ripple setting reaches only library parts. A user on Android sees no platform-appropriate feedback.
- evidence: `apps/wallet/src/theme/KonstaRoot.tsx:26-37` (`materialTouchRipple` only for library parts). `apps/wallet/src/widgets/shell/kit.tsx:141-143` (`KitBackGlyph` is ChevronLeft on both platforms). `apps/wallet/src/components/nav/ShellHeader.tsx` (titles always centred; no `android:` change of glyph or alignment).
- expected: On Android: the back glyph is an arrow (`ArrowLeft`, 24 px). Pressable rows, list items, header discs and tab items show a Material press feedback (a 12 % `currentColor` state layer, or the library ripple through Konsta's `Link`/`ListItem` with `touchRipple`). The shape, size and position of the self-drawn pieces stay as they are. iOS is unchanged.
- change: `apps/wallet/src/widgets/shell/kit.tsx`, `apps/wallet/src/components/nav/ShellHeader.tsx`, `apps/wallet/src/components/nav/BottomNav.tsx`
- proof: Render shell-chrome "pushed page" with platform android and ios side by side at 390. A case asserts that the arrow glyph is used when `data-platform="android"`.

PHONE-21
- severity: inconsistent
- where: phone, Android: radio and checkbox (account picker, settings choices, consent boxes)
- what: The radio and checkbox bind only their iOS colours. On Android, their borders and checked fills fall back to the library's Material defaults (primary blue), which are not the wallet's accent.
- evidence: `apps/wallet/src/components/ui/controls.tsx:302-376`.
- expected: The Material colour props (`colors.bgMaterial`, `borderMaterial`, `bgCheckedMaterial`, `borderCheckedMaterial`, `iconMaterial`) are bound to `--color-accent`, `--color-pax-outline` and `--color-on-accent`, the same roles as iOS.
- change: `apps/wallet/src/components/ui/controls.tsx`
- proof: Render the accounts sheet with platform android at 390 and check that the checked radio uses the accent colour.

PHONE-22
- severity: inconsistent
- where: desktop interface on an Android tablet or a touch-screen laptop running Android
- what: The library root takes the desktop look (iOS form) while the `android:` style variants still apply to the self-drawn pieces, so one screen mixes the two platform forms.
- evidence: `apps/wallet/src/theme/KonstaRoot.tsx:10-14`, `apps/wallet/src/app/globals.css:20-32`.
- expected: On the desktop interface the `android:` and `ios:` variants do not apply to the chrome (scope them with `phone:`), or the library root follows the platform there as well. One form per screen.
- change: `apps/wallet/src/theme/KonstaRoot.tsx`, `apps/wallet/src/app/globals.css`
- proof: Render d-shell at 1280 with platform android and check that the switch and the tab or page links have one consistent form.

PHONE-23
- severity: inconsistent
- where: phone frame, pinned placement and frame visibility
- what: Spacing and timing in the frame are literal values (`16px`, `8px`, `400` ms) instead of the design tokens, so they drift from the rest of the interface when the tokens change.
- evidence: `apps/wallet/src/widgets/shell/useShell.ts:117-119`, `apps/wallet/src/widgets/shell/ShellFrame.tsx:104-111,123-125`.
- expected: `var(--space-2)` for 8, `var(--space-4)` for 16, and `var(--motion-push)` for the hide delay.
- change: `apps/wallet/src/widgets/shell/useShell.ts` (the ShellFrame part is covered by PHONE-5 and PHONE-10)
- proof: A grep case in the shell tests finds no `px` literal in the placement function.

PHONE-24
- severity: inconsistent
- where: phone, any view that calls `shell.hold` from an effect that depends on the whole `shell` object
- what: `useShell()` returns a new object whenever the list of holds changes. An effect that depends on `shell` and calls `shell.hold(...)` therefore releases and re-takes its hold on every change, in a loop, and the hold is briefly absent each time.
- evidence: `apps/wallet/src/widgets/shell/useShell.ts:47` (memo over `core`, which changes with `holds`).
- expected: `useShell` exposes `hold` as a stable callback, and the API object no longer changes when holds change (holds are read through `useShellChrome` or a separate hook).
- change: `apps/wallet/src/widgets/shell/useShell.ts`
- proof: A case renders a component that holds in an effect depending on `shell` and asserts the hold is taken exactly once.

PHONE-25
- severity: polish
- where: phone, sheet headers at 200 % text (accounts, settings)
- what: The sheet title is cut by the trailing controls ("Acco…" for Accounts). Pushed-page titles shrink to fit, but sheet titles do not.
- evidence: `apps/wallet/src/components/nav/ShellHeader.tsx:444-452` (a plain title goes to `KitSheetHeader`), `apps/wallet/src/widgets/shell/kit.tsx:307-313` (no fit on the title).
- expected: Sheet titles use the same fitting title as pages (scale down to a minimum of 0.4, then truncate with an ellipsis), with at most `var(--text-title-3)` capped at 1.5× at large text sizes.
- change: `apps/wallet/src/widgets/shell/kit.tsx`, `apps/wallet/src/components/nav/ShellHeader.tsx`
- proof: Render shell-chrome "accounts sheet" at 390 with 200 % text and check that the full word "Accounts" is visible.

PHONE-26
- severity: polish
- where: phone, every screen at 200 % text
- what: Every chrome measure is in rem, so the chrome doubles with the text size. The tab bar grows to about 128 px, the header to 88 px and the back disc to 88 px, leaving little room for content on a 390 × 844 screen.
- evidence: `apps/wallet/src/theme/tokens.ts` (`--size-header 2.75rem`, `--size-tab-bar 4rem`, `--size-large-title 3.25rem`), `apps/wallet/src/widgets/shell/kit.tsx:53-86`.
- expected: Chrome heights are capped: the header at `min(2.75rem, 66px)`, the tab bar at `min(4rem, 96px)`, the large title at `min(3.25rem, 78px)`. Labels inside keep scaling up to the cap and then truncate.
- change: `apps/wallet/src/theme/tokens.ts`
- proof: Render shell-chrome "pushed page" at 390 with 200 % text and check a tab bar of 96 or less and a header of 66 or less.

PHONE-27
- severity: polish
- where: all interfaces, browser tab and task switcher, Wallet tab root
- what: The document title on the Wallet tab root reads "Wallet · Wallet".
- evidence: `apps/wallet/src/widgets/shell/ShellLayout.tsx:22-26,101-106`.
- expected: When the page title equals the product word, the document title is the product word alone ("Wallet"). Otherwise it is "<page> · Wallet".
- change: `apps/wallet/src/widgets/shell/ShellLayout.tsx`
- proof: A case for `documentTitle('Wallet')` returns "Wallet".

PHONE-28
- severity: polish
- where: phone, toasts
- what: A toast stays 2000 ms while the shell's own documentation says the default is 3000 ms. The two disagree.
- evidence: `apps/wallet/src/widgets/shell/context.ts:57` ("Default 3000 ms"), `apps/wallet/src/widgets/shell/kit.tsx` (`TOAST_MS`) and `apps/wallet/src/theme/motion.ts:55` (`TOAST_DURATION_MS = 2000`).
- expected: The toast stays 2000 ms, and the comment says 2000 ms.
- change: `apps/wallet/src/widgets/shell/context.ts`
- proof: None needed beyond the text.

PHONE-29
- severity: polish
- where: phone, toast in light mode
- what: The "toast visible" surface state reports toast text at contrast 1.25 (#d8dbe0 on #f1f4f9), but the value is taken while the toast fades out: the 2000 ms toast is gone before the state is captured, and no toast is visible in that state. The state proves nothing either way.
- evidence: `apps/wallet/src/components/ui/toast.tsx`, `tools/ui-check/surfaces/wallet/` (the shell-home "toast visible" state).
- expected: The render state keeps the toast on screen while the image is taken (it holds the toast open or takes the image within 300 ms), and the toast text meets 4.5:1 on its glass in light mode (`--color-pax-on-surface` on white .75).
- change: `tools/ui-check/surfaces/wallet/` (the shell-home state; for render surfaces)
- proof: Render shell-home "toast visible" at 390 light and see the toast in the image with no contrast finding.

PHONE-30
- severity: polish
- where: phone, tab bar hidden while the keyboard is open
- what: When the tab bar slides away it remains focusable and in the accessibility tree, so a keyboard or screen-reader user can reach invisible tabs.
- evidence: `apps/wallet/src/components/nav/BottomNav.tsx:49-54,80`.
- expected: The hidden tab bar gets `inert` and `aria-hidden="true"`.
- change: `apps/wallet/src/components/nav/BottomNav.tsx`
- proof: A case with `tabBarHidden` asserts `inert` on the nav element.

PHONE-31
- severity: polish
- where: phone, every tab tap
- what: Every tab tap vibrates the device (8 ms), including taps on the active tab and with no setting to turn it off.
- evidence: `apps/wallet/src/components/nav/BottomNav.tsx:24-28`.
- expected: No vibration on a tab tap.
- change: `apps/wallet/src/components/nav/BottomNav.tsx`
- proof: A case asserts that `navigator.vibrate` is not called on a tab tap.

PHONE-32
- severity: polish
- where: phone, tab bar, discard dialog, loading screen
- what: Words in the frame are hard-coded in English and bypass the wording catalogue: "Primary" (tab bar label), "Discard changes?", "Discard", "Keep editing", "Loading wallet", and the fallback "Account 1".
- evidence: `apps/wallet/src/components/nav/BottomNav.tsx:79`, `apps/wallet/src/widgets/shell/kit.tsx:327-349`, `apps/wallet/src/widgets/shell/InterfaceGate.tsx:25,48`.
- expected: Each string comes from the wording catalogue under the shell group (`shell.nav.label` "Main", `shell.discard.title` "Discard changes?", `shell.discard.confirm` "Discard", `shell.discard.cancel` "Keep editing", `shell.loading` "Loading wallet", `shell.account.fallback` "Account 1").
- change: `apps/wallet/src/components/nav/BottomNav.tsx`, `apps/wallet/src/widgets/shell/kit.tsx`, `apps/wallet/src/widgets/shell/InterfaceGate.tsx`
- proof: A grep case finds no literal of these strings in the three files.

PHONE-33
- severity: polish
- where: phone, pinch-zoom
- what: Pinch-zooming shrinks the visual viewport, which the shell reads as an open keyboard. The tab bar hides and the pinned band jumps.
- evidence: `apps/wallet/src/widgets/shell/ShellProvider.tsx:547-555`, `apps/wallet/src/widgets/shell/useKeyboardInset.ts:6-8,25-29`.
- expected: The keyboard counts as open only when `visualViewport.scale` is 1 (within 0.01) and an editable element has focus.
- change: `apps/wallet/src/widgets/shell/useKeyboardInset.ts` (the ShellProvider part goes with PHONE-2 and the other ShellProvider repairs)
- proof: A case with `scale 1.5` and a smaller viewport height returns inset 0.

PHONE-34
- severity: polish
- where: phone, Activity tab, "collapsed large title" render state
- what: The state meant to show the collapsed large title shows nothing collapsed, because the empty-account content is too short to scroll.
- evidence: `tools/ui-check/surfaces/wallet/` (shell-chrome "activity collapsed").
- expected: The state uses a page whose content is taller than the screen (a fixture list of 30 items), or forces the collapsed header, so that the bar title is visible.
- change: `tools/ui-check/surfaces/wallet/` (for render surfaces)
- proof: Render shell-chrome "activity collapsed" at 390 and see the small bar title with the large title gone.

PHONE-35
- severity: polish
- where: installed app (standalone display)
- what: The stylesheet has an empty "iOS standalone mode" block. The viewport has no `interactive-widget` setting, so on Android Chrome the keyboard resizes only the visual viewport and the shell has to guess the keyboard's height.
- evidence: `apps/wallet/src/app/globals.css:312`, `apps/wallet/src/app/layout.tsx` (viewport: `viewportFit: 'cover'` only).
- expected: Remove the empty block. Set `interactiveWidget: 'resizes-content'` in the viewport so that `100dvh` follows the keyboard on Android.
- change: `apps/wallet/src/app/globals.css`, `apps/wallet/src/app/layout.tsx`
- proof: Render shell-send with the keyboard state on android and check the pinned band sits above the keyboard.

PHONE-37
- severity: inconsistent
- where: phone, Swap tab, keyboard use of the amount chips
- what: The amount chips (25 %, 50 %, max) show no visible focus ring when reached with the keyboard. The shell-chrome "swap large title" state reports 14 focus findings and the shell-swap view 68.
- evidence: `apps/wallet/src/widgets/swap/SwapWidget.tsx:381-402`, `apps/wallet/src/components/ui/controls.tsx:109` (Chip).
- expected: Each chip shows the shared 2 px `--color-focus-ring` outline at a 2 px offset on `:focus-visible`.
- change: `apps/wallet/src/components/ui/controls.tsx`
- proof: Render shell-swap and shell-chrome "swap large title" at 390 and check for no focus finding.

PHONE-38
- severity: polish
- where: phone, token page at 200 % text
- what: Token-page sections are cut on the right at double text size (content 343, 332 and 372 px wide inside a 326 px box).
- evidence: `apps/wallet/src/widgets/` token-detail sections (the shell-chrome "pushed page" and shell-token renders).
- expected: Section rows wrap or truncate with an ellipsis inside the column. No horizontal overflow.
- change: the token-detail widget paths (for token-detail)
- proof: Render shell-token at 390 with 200 % text and check no overflow finding.

PHONE-39
- severity: polish
- where: phone, Settings page sheet at 200 % text
- what: Section words break inside the word ("Dis / play").
- evidence: the settings list labels (shell-chrome "settings page sheet" render at 200 %).
- expected: Labels wrap only between words (`overflow-wrap: normal; hyphens: auto`). A single long word truncates with an ellipsis.
- change: the settings widget paths (for settings)
- proof: Render shell-chrome "settings page sheet" at 390 with 200 % text and check that no word is split.

## Proposed tasks

Each defect is listed in exactly one task; a defect whose repair spans two tasks' paths is split as noted, and each part is done only by the task that owns the path.

T1. Shell history, holds, tab stacks and gestures
- defects: PHONE-2 (all but the sheet close control), PHONE-3, PHONE-4, PHONE-5 (stack part), PHONE-6, PHONE-7, PHONE-8, PHONE-9 (edge swipe), PHONE-13, PHONE-14, PHONE-27, PHONE-33 (ShellProvider part)
- paths: `apps/wallet/src/widgets/shell/ShellProvider.tsx`, `apps/wallet/src/widgets/shell/navigator.ts`, `apps/wallet/src/widgets/shell/ShellLayout.tsx`, `apps/wallet/src/widgets/shell/TabStackView.tsx`
- renders: shell-chrome (all states), shell-home, shell-swap

T2. Frame, sheets and pinned band
- defects: PHONE-2 (sheet close control at `PageSheetHost.tsx:144`), PHONE-5 (frame part), PHONE-9 (sheet drag), PHONE-10, PHONE-15, PHONE-16, PHONE-17, PHONE-23, PHONE-24, PHONE-28, PHONE-33 (inset part)
- paths: `apps/wallet/src/widgets/shell/ShellFrame.tsx`, `apps/wallet/src/widgets/shell/PageSheetHost.tsx`, `apps/wallet/src/widgets/shell/ShellPinnedActions.tsx`, `apps/wallet/src/widgets/shell/useShell.ts`, `apps/wallet/src/widgets/shell/useKeyboardInset.ts`, `apps/wallet/src/widgets/shell/context.ts`
- note: PHONE-10's `ShellLayout.tsx` line (`--shell-pinned-top`) is done by T1.
- renders: shell-chrome "settings page sheet", "accounts sheet", "pushed page"; shell-send; shell-swap

T3. Header, kit and tab bar look
- defects: PHONE-18, PHONE-19, PHONE-20, PHONE-25, PHONE-30, PHONE-31, PHONE-32
- paths: `apps/wallet/src/components/nav/ShellHeader.tsx`, `apps/wallet/src/components/nav/BottomNav.tsx`, `apps/wallet/src/widgets/shell/kit.tsx`, `apps/wallet/src/widgets/shell/InterfaceGate.tsx`
- renders: shell-chrome "default", "accounts sheet", "pushed page" on ios and android at 390; shell-home

T4. Interface and platform detection
- defects: PHONE-11, PHONE-12, PHONE-22, PHONE-35
- paths: `apps/wallet/src/theme/interface.ts`, `apps/wallet/src/widgets/shell/InterfaceWatch.tsx`, `apps/wallet/src/theme/KonstaRoot.tsx`, `apps/wallet/src/app/globals.css`, `apps/wallet/src/app/layout.tsx`
- renders: d-shell at 768 and 1280; shell-chrome "default" on android

T5. for kit: library controls on Android, focus ring, chrome caps
- defects: PHONE-1, PHONE-21, PHONE-26, PHONE-37
- paths: `apps/wallet/src/components/ui/primitives.tsx`, `apps/wallet/src/components/ui/controls.tsx`, `apps/wallet/src/theme/tokens.ts`
- renders: shell-chrome "settings page sheet" on android; shell-swap; shell-chrome "pushed page" at 200 % text

T6. for swap: hold effect
- defects: PHONE-36
- paths: `apps/wallet/src/widgets/swap/SwapWidget.tsx`
- renders: shell-swap

T7. for token-detail: overflow at large text
- defects: PHONE-38
- paths: the token-detail section components
- renders: shell-token at 200 % text

T8. for settings: word breaks at large text
- defects: PHONE-39
- paths: the settings list components
- renders: shell-chrome "settings page sheet" at 200 % text

T9. for render surfaces: states that prove nothing
- defects: PHONE-29, PHONE-34
- paths: `tools/ui-check/surfaces/wallet/` (shell-home and shell-chrome state files)
- renders: shell-home "toast visible", shell-chrome "activity collapsed"
