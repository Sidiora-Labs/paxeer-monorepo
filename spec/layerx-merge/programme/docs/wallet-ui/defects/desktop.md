# Wallet interface: open defects of the desktop shell

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

### DESK-1
- severity: broken
- where: desktop, command palette, Settings group, items "Change PIN", "Show recovery phrase", "Show private key"
- what: choosing one of these opens Settings with an empty pane: the heading shows but no content is drawn, because the page addresses the palette uses (`security/pin`, `security/phrase`, `security/key`) are not registered; the registered pages are `security/change-pin`, `security/recovery-phrase`, `security/private-key`, and the frame draws nothing for an unknown page
- evidence: apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx:72 · apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx:75 · apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx:76 · apps/wallet/src/widgets/security/shell-route.tsx:35 · apps/wallet/src/widgets/security/shell-route.tsx:38 · apps/wallet/src/widgets/security/shell-route.tsx:39 · apps/wallet/src/widgets/shell/ShellFrame.tsx:33
- expected: every Settings item in the palette leads to a registered page: `security/change-pin` (420 dialog), `security/recovery-phrase` and `security/private-key` (panes after the proof prompt); the list of palette settings pages is derived from the registered settings pages, not written a second time
- change: apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx
- proof: case in the palette tests: for every built-in item of the Settings group, `shellPageComponent('settings', page)` is defined; render `shell-d-palette` with query "pin", press Enter, the Change PIN dialog shows

### DESK-2
- severity: broken
- where: desktop and phone, Settings search, results "Change PIN", "Show recovery phrase", "Show private key"
- what: the settings search index uses the same unregistered addresses (`security/pin`, `security/phrase`, `security/key`), so these results open nothing or an empty page
- evidence: apps/wallet/src/widgets/settings/settingsIndex.ts:48 · apps/wallet/src/widgets/settings/settingsIndex.ts:52 · apps/wallet/src/widgets/settings/settingsIndex.ts:53 · apps/wallet/src/widgets/security/shell-route.tsx:35
- expected: the index entries use `security/change-pin`, `security/recovery-phrase`, `security/private-key`
- change: apps/wallet/src/widgets/settings/settingsIndex.ts
- proof: case: every index entry with a slug resolves through `shellPageComponent('settings', slug)`; render the settings search with "phrase" and open the result

### DESK-3
- severity: broken
- where: desktop, header network control, popover, "Remove" on a saved network
- what: the remove confirmation is a modal dialog drawn inside the network popover's content but portalled outside the popover; when focus or the press moves into it the popover closes on blur / outside press, which unmounts the switcher and with it the confirmation, so a network cannot be removed from the header
- evidence: apps/wallet/src/components/nav/NetworkControl.tsx:61 · apps/wallet/src/components/NetworkSwitcher.tsx:312 · apps/wallet/src/components/ui/overlay/Popover.tsx:246 · apps/wallet/src/components/ui/overlay/Popover.tsx:195
- expected: pressing Remove closes the popover and opens a 420 alertdialog "Remove <name>?" owned by the header control (outside the popover), focus on Cancel, danger "Remove" last; on confirm the network is removed and focus returns to the network control
- change: apps/wallet/src/components/nav/NetworkControl.tsx · apps/wallet/src/components/NetworkSwitcher.tsx
- proof: case: open the network popover with two networks, press Remove, the alertdialog stays open, confirm removes the network; render `shell-d-frame` state "network-remove" at 1280 light and dark

### DESK-4
- severity: broken
- where: desktop, Settings, Preferences, `page=preferences/currency` or `page=preferences/language` opened by address, by reload, or by browser Forward
- what: the route is drawn as a popover because an anchor is registered for `settings`, but the anchor ref only gets a row on a click; opened cold it is null, the popover is never placed, stays `visibility: hidden`, and focus moves into the invisible panel
- evidence: apps/wallet/src/widgets/settings/pages/PreferencesPage.tsx:40 · apps/wallet/src/widgets/settings/pages/PreferencesPage.tsx:44 · apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx:114 · apps/wallet/src/widgets/shell/desktop/anchors.ts:5
- expected: a popover route whose registered anchor has no element is drawn as a 420 dialog (the same fallback as a route with no anchor); currency and language reached by address show the list in a centred dialog titled "Currency" / "Language"
- change: apps/wallet/src/widgets/shell/desktop/anchors.ts · apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx · apps/wallet/src/widgets/shell/desktop/presentation.ts
- proof: case: presentLocation with an anchor whose ref is null yields a dialog; render `shell-d-frame` state "currency-cold" (address `?screen=settings&page=preferences/currency`) at 1280

### DESK-5
- severity: broken
- where: desktop render check, view `shell-d-receive`, states "d-receive-qr" and "d-receive-copied"
- what: the receive dialog has never been rendered on desktop: the step selector `[data-shell-tabs] button:has-text("Receive")` also matches the "Received" activity row on the home page, so every desktop receive state fails before the dialog opens
- evidence: tools/ui-check/surfaces/wallet.json:53586 · tools/ui-check/surfaces/wallet.json:54282
- expected: the step clicks `[data-role="home-action-receive"]` (as the frame view already does) so both states render the receive dialog
- change: tools/ui-check/surfaces/wallet.json
- proof: render `shell-d-receive` at 768, 1280, 1920 light and dark; zero load findings

### DESK-6
- severity: wrong-flow
- where: desktop, header brand (mark and "Paxeer Wallet"), every page; also the brand-only header of the full-window flows
- what: the brand is a plain link to the wallet address with no handler, so a click reloads the whole application (loading screen, gate, lock check) instead of going to the Wallet page; inside a full-window flow (add account, setup) the same link drops the flow without the discard question
- evidence: apps/wallet/src/components/nav/DesktopHeader.tsx:55 · apps/wallet/src/widgets/shell/WindowLayer.tsx:22
- expected: inside the shell a plain click on the brand runs the same step as the "Wallet" page link (close sheets through the discard question, show the Wallet tab at its root, no document load); modified clicks keep the link; in the brand-only header of a full-window flow the brand is not a link (or runs the layer's close with its discard question)
- change: apps/wallet/src/components/nav/DesktopHeader.tsx · apps/wallet/src/widgets/shell/WindowLayer.tsx
- proof: case: click the brand on Activity, the location becomes the Wallet tab and no navigation event leaves the document; case: brand inside the window layer with a dirty flow asks "Discard changes?"

### DESK-7
- severity: wrong-flow
- where: desktop, header page links and palette page items, switching between Wallet, Swap, Activity, Discover with no sheet open
- what: the switch replaces the history entry, so browser Back after Wallet → Activity → Swap leaves the wallet instead of returning to Activity
- evidence: apps/wallet/src/widgets/shell/ShellProvider.tsx:321
- expected: on the desktop interface a page switch pushes a history entry (Back returns to the previous page, Forward goes again); the phone keeps its replace rule
- change: apps/wallet/src/widgets/shell/ShellProvider.tsx
- proof: case: desktop, switch Wallet → Activity → Swap, `history.back()` shows Activity, again shows Wallet

### DESK-8
- severity: wrong-flow
- where: desktop, header page link of the current tab while a pushed page is shown (token page, transaction list from "View all")
- what: clicking "Wallet" while a token page is open does nothing, because a switch to the tab already shown returns the location unchanged; the only way back is the back link
- evidence: apps/wallet/src/widgets/shell/navigator.ts:256
- expected: on the desktop a click on the current tab's link while pushed pages are open pops to that tab's root and scrolls to the top
- change: apps/wallet/src/widgets/shell/navigator.ts
- proof: case: desktop, Wallet → token page → click Wallet, the location is the Wallet root

### DESK-9
- severity: wrong-flow
- where: desktop ≥1024, Settings opened from the account popover, palette or `g ,`
- what: opening Settings selects the first section by pushing a history entry; browser Back from there shows Settings with the empty "choose a section" pane (never re-selected), so leaving Settings with Back takes two presses and passes an empty state
- evidence: apps/wallet/src/widgets/settings/shell-route.tsx:83 · apps/wallet/src/widgets/settings/shell-route.tsx:89
- expected: the first section is selected by replacing the current entry (no new history entry); Back from Settings returns to the page Settings was opened from
- change: apps/wallet/src/widgets/settings/shell-route.tsx
- proof: case: desktop at 1280, open Settings, `history.length` grows by one, Back shows the previous page

### DESK-10
- severity: wrong-flow
- where: desktop, palette "Settings" while Settings is open, palette "Send" while Send is open, `g ,` on Settings
- what: the navigation opens a second sheet of the same route on top of the first; Back then reveals a second copy of the same page
- evidence: apps/wallet/src/widgets/shell/navigator.ts:576 · apps/wallet/src/widgets/shell/navigator.ts:586 · apps/wallet/src/widgets/shell/navigator.ts:350
- expected: navigating to a route that is already the root of the top sheet with no page shows that sheet at its root (pops its pages) and opens nothing new
- change: apps/wallet/src/widgets/shell/navigator.ts
- proof: case: navigate(settings) twice gives one sheet; navigate(send) on Send gives one sheet

### DESK-11
- severity: wrong-flow
- where: desktop, palette Pages items for the six surfaces (Bridge, Exchange, Fees, Web data, …) while a flow holds the shell (send progress, swap progress, setup)
- what: the item closes the palette and nothing happens; the page opener returns silently while a hold is active
- evidence: apps/wallet/src/widgets/shell/ShellProvider.tsx:498 · apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx:139
- expected: while the shell is held, the surface rows are shown disabled with the hint "Finish the current step first" (from the wording catalogue) and Enter does nothing; the palette stays open
- change: apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx · apps/wallet/src/widgets/shell/desktop/palette/CommandPalette.tsx
- proof: case: with a hold active the surface rows carry `aria-disabled="true"` and running one keeps the palette open

### DESK-12
- severity: wrong-flow
- where: desktop, every route dialog (receive, transaction detail, account details, add account, contact forms, RPC form, Change PIN) while a flow holds the shell
- what: Escape, the close button and the scrim close the dialog even while its flow holds the shell; only the alertdialog checks the hold
- evidence: apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx:109 · apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx:100
- expected: while `core.holds` is not empty, Escape, scrim and close do nothing on a route dialog and the close button is disabled (same rule as the alertdialog)
- change: apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx
- proof: case: hold the shell, press Escape in the Change PIN dialog, the dialog stays

### DESK-13
- severity: wrong-flow
- where: desktop, a dialog whose sheet moves to another page (receive network list → address, account details → back, contact list → form)
- what: the dialog layer is created once per opening, so after a page change inside the dialog the element that had focus is hidden and inert, focus falls to the document body and Tab starts from the top of the page behind the scrim
- evidence: apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx:65 · apps/wallet/src/components/ui/overlay/ModalLayer.tsx:98
- expected: when the top frame of a dialog changes, focus moves to the new frame's first field, else to the dialog title (`tabIndex -1`); on Back inside the dialog focus returns to the control that opened the page
- change: apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx
- proof: case: open receive, choose a network, `document.activeElement` is inside the dialog; render `shell-d-receive` "d-receive-qr" with the focus ring visible

### DESK-14
- severity: wrong-flow
- where: desktop, page heading back link of a sheet page when another sheet lies under it (for example Names or Settings opened from inside Send)
- what: the back link reads "Back to <tab>" (for example "Back to Wallet") but pressing it closes only the top sheet and shows the lower sheet's page (Send)
- evidence: apps/wallet/src/widgets/shell/desktop/presentation.ts:264 · apps/wallet/src/widgets/shell/desktop/presentation.ts:265
- expected: when the top sheet closes onto a lower sheet drawn as a page, the label names that page ("Back to Send"); "Back to <tab>" only when the tab is what shows next
- change: apps/wallet/src/widgets/shell/desktop/presentation.ts
- proof: case: presentLocation with two page sheets gives back.to = the lower sheet's top frame

### DESK-15
- severity: wrong-flow
- where: desktop header page links on Settings, Send and every other sheet drawn as a page
- what: no page link is marked, so on Settings and Send the header says nothing about where the user is or which page the back link returns to
- evidence: apps/wallet/src/components/nav/PageLinks.tsx:31
- expected: the link of the tab the page returns to keeps its underline with `aria-current="true"` (not "page"), and the page's own h1 names the page; on tab pages the current link keeps `aria-current="page"`
- change: apps/wallet/src/components/nav/PageLinks.tsx
- proof: render `shell-d-send` "d-send-token" and `shell-d-frame` "settings-split" at 1280: the Wallet link is underlined

### DESK-16
- severity: wrong-flow
- where: desktop, header network popover, choosing a network
- what: choosing a network leaves the popover open and shows a toast "Network switched" for a change the user just made in view
- evidence: apps/wallet/src/components/NetworkSwitcher.tsx:142 · apps/wallet/src/components/NetworkSwitcher.tsx:151 · apps/wallet/src/components/nav/NetworkControl.tsx:61
- expected: choosing a network closes the popover, focus returns to the network control and its word changes to the new network; no toast (toasts are for work that finished off-screen)
- change: apps/wallet/src/components/nav/NetworkControl.tsx · apps/wallet/src/components/NetworkSwitcher.tsx
- proof: case: choose a second network, the popover is closed and no toast is queued

### DESK-17
- severity: wrong-flow
- where: desktop, palette Settings group, security items
- what: "Change PIN", "Show recovery phrase", "Show private key" and "Device lock" are offered to every account; a PIN, phrase and key exist only for an on-device account and device lock only for an embedded one
- evidence: apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx:72 · apps/wallet/src/widgets/settings/settingsIndex.ts:48
- expected: the palette shows each security item only for the account kind its page supports (the same rule as the settings search index)
- change: apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx
- proof: case: with an embedded account the query "pin" gives no Change PIN row; with an on-device account it does

### DESK-18
- severity: inconsistent
- where: desktop, every route dialog header
- what: the back and close controls of route dialogs are always named in English ("Back", "Close") because the host passes no labels; the discard words come from the catalogue
- evidence: apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx:104 · apps/wallet/src/components/ui/overlay/wording.ts:13
- expected: the host passes `labels` from the wording catalogue (back, close, discard title, discard, keep editing)
- change: apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx · apps/wallet/src/widgets/shell/desktop/copy.ts
- proof: case: with another language the dialog close button's accessible name is the translated word

### DESK-19
- severity: inconsistent
- where: desktop, header network popover
- what: the popover content is always English ("Networks", "Add a network", errors) because the header passes no labels to the switcher; the input placeholder (a chain number or a node address) is unexplained
- evidence: apps/wallet/src/components/nav/NetworkControl.tsx:62 · apps/wallet/src/components/NetworkSwitcher.tsx:92
- expected: the header passes catalogue labels; the field has the visible label "Virtual chain ID or explorer chain URL" and the placeholder "Chain ID"
- change: apps/wallet/src/components/nav/NetworkControl.tsx · apps/wallet/src/components/NetworkSwitcher.tsx
- proof: render `shell-d-frame` "network-popover" at 1280 light and dark

### DESK-20
- severity: inconsistent
- where: desktop header theme button
- what: the button's accessible name and tooltip name the current theme ("System theme") while a press changes it to the next one; the icon also shows the current choice
- evidence: apps/wallet/src/components/nav/ThemeButton.tsx:24 · apps/wallet/src/components/nav/ThemeButton.tsx:31
- expected: name and tooltip say what a press does: "Switch to dark theme" / "Switch to system theme" / "Switch to light theme" (catalogue words), icon unchanged
- change: apps/wallet/src/components/nav/ThemeButton.tsx
- proof: case: with the light choice the button's name is "Switch to dark theme"; render `shell-d-frame` "theme-next"

### DESK-21
- severity: inconsistent
- where: desktop header brand at 768–1023
- what: below 1024 the brand link holds only an image with empty `alt` (the name is hidden), so the link has no accessible name
- evidence: apps/wallet/src/components/nav/DesktopHeader.tsx:61 · apps/wallet/src/components/nav/DesktopHeader.tsx:62
- expected: the link carries the accessible name "Wallet, home" at every width (catalogue word); the visible name stays from 1024
- change: apps/wallet/src/components/nav/DesktopHeader.tsx
- proof: case: at 768 `getByRole('link', { name: 'Wallet, home' })` exists

### DESK-22
- severity: inconsistent
- where: desktop header network control at 768–1023 (dot only)
- what: the 44 circle with only the status dot has a boundary contrast of 1.08:1 in light and 1.55:1 in dark; it reads as a stray dot, not a control
- evidence: apps/wallet/src/components/nav/NetworkControl.tsx:58
- expected: the control boundary reaches at least 3:1 against the page (hairline token at control strength) or the control shows the network word at every width from 768
- change: apps/wallet/src/components/nav/NetworkControl.tsx
- proof: render `shell-d-frame` "network-popover" at 768 and 834 light and dark with no contrast finding

### DESK-23
- severity: inconsistent
- where: desktop, first signed-in render, "What's New"
- what: the desktop shows the phone bottom sheet: a drag handle, 448 wide instead of 420, an oval close focus ring, title-case English wording ("Get Started", "Instant Swap") outside the catalogue, a neutral main button, "Version 1.2.0" while the footer shows the package version; it is outside the overlay layer stack (own z 60), so it can sit together with a route dialog opened by address
- evidence: apps/wallet/src/components/ui/WhatsNewModal.tsx:20 · apps/wallet/src/components/ui/WhatsNewModal.tsx:68 · apps/wallet/src/components/ui/WhatsNewModal.tsx:84 · apps/wallet/src/components/ui/WhatsNewModal.tsx:137 · apps/wallet/src/components/nav/DesktopFooter.tsx:20
- expected: on desktop a kit 420 dialog (title "What's new", no handle, 44 circular close, primary "Get started"), wording from the catalogue in sentence case, the version shown is the package version, and it never opens while another dialog, popover or full-window flow is open
- change: apps/wallet/src/components/ui/WhatsNewModal.tsx
- proof: render `shell-d-frame` state "whats-new" at 1280 light and dark; case: with `?screen=receive` opened cold only one dialog is in the document

### DESK-24
- severity: inconsistent
- where: desktop, palette with an empty query
- what: Pages holds the four tabs, Settings, then the surfaces sorted by title, cut at 8 rows, so Names never shows; Bridge, Exchange and Fees take its place
- evidence: apps/wallet/src/widgets/shell/desktop/palette/CommandPalette.tsx:90 · apps/wallet/src/widgets/shell/desktop/palette/rank.ts:28
- expected: the empty query shows recent items, then Pages in this order: Wallet, Swap, Activity, Discover, Names, Settings, then the surfaces; the empty query is not cut at 8 rows in Pages (the 40-row total stays)
- change: apps/wallet/src/widgets/shell/desktop/palette/CommandPalette.tsx
- proof: case: paletteSections(items, '') lists Names in Pages; render `shell-d-palette` "d-palette-open" at 1280

### DESK-25
- severity: inconsistent
- where: desktop keyboard shortcuts
- what: only the "g" sequences exist; `s` (Send), `r` (Receive) and `Shift L` (Lock) do nothing and the palette's Send, Receive and Lock rows show no key hint
- evidence: apps/wallet/src/widgets/shell/desktop/palette/shortcuts.ts:28
- expected: `s` opens Send, `r` opens Receive, `Shift L` locks the wallet, none while a field has focus or a dialog is open; each shows its key chip on its palette row
- change: apps/wallet/src/widgets/shell/desktop/palette/shortcuts.ts · apps/wallet/src/widgets/shell/desktop/palette/CommandPalette.tsx
- proof: case: key `s` on the Wallet page opens Send; key `s` inside the search field types "s"

### DESK-26
- severity: inconsistent
- where: desktop, palette rows "Register a name" and "My names"
- what: the titles and hints are English strings outside the catalogue and the rows show the generic command glyph instead of an icon of their own
- evidence: apps/wallet/src/widgets/pns/palette.ts:9 · apps/wallet/src/widgets/pns/palette.ts:20 · apps/wallet/src/widgets/shell/desktop/palette/CommandPalette.tsx:380
- expected: wording from the catalogue; icons from the palette glyph set (a plus for Register, the names hexagon for My names)
- change: apps/wallet/src/widgets/pns/palette.ts
- proof: render `shell-d-palette` "d-palette-query" with "name" at 1280

### DESK-27
- severity: inconsistent
- where: desktop, palette rows "Token rankings" and "Open explorer"
- what: English titles outside the catalogue; "Open explorer" shows the generic command glyph
- evidence: apps/wallet/src/widgets/discover/palette.ts:9 · apps/wallet/src/widgets/discover/palette.ts:17
- expected: wording from the catalogue; "Open explorer" uses the external-link glyph and the hint says it opens in a new tab
- change: apps/wallet/src/widgets/discover/palette.ts
- proof: render `shell-d-palette` "d-palette-query" with "se" at 1280

### DESK-28
- severity: inconsistent
- where: desktop, account details dialog (`?screen=accounts&page=account`)
- what: the dialog title is the account name, which for an embedded account is the sign-in e-mail; copying the address raises a toast although the copy is in view
- evidence: apps/wallet/src/widgets/accounts/AccountDetails.tsx:110 · apps/wallet/src/widgets/accounts/AccountDetails.tsx:111
- expected: the dialog title is "Account details"; the name shows in the body; copy confirms in place (icon turns to a check for 1.2 s), no toast
- change: apps/wallet/src/widgets/accounts/AccountDetails.tsx
- proof: render `shell-d-accounts` "d-account-details" at 1280 light and dark

### DESK-29
- severity: inconsistent
- where: desktop 1024–1279, Wallet page, token table
- what: the two-column split starts at 1024, which leaves the table about 530 wide for five columns; token names are cut to one word ("Surface…")
- evidence: apps/wallet/src/widgets/portfolio/TokenTable.tsx:69 · apps/wallet/src/widgets/shell/desktop/TwoColumn.tsx:1
- expected: from 1024 to 1279 the table hides the Price and 24h columns (or the Wallet page stays one column until 1280) so a name of at least 20 characters shows
- change: apps/wallet/src/widgets/portfolio/TokenTable.tsx
- proof: render `shell-d-home` "d-home" at 1024 light and dark

### DESK-30
- severity: inconsistent
- where: desktop, first load before the wallet is known
- what: the gate's loading screen is a different surface from the shell's loader (raised colour, spinner, English "Loading wallet" outside the catalogue), so the window flashes between two loaders; the fallback account name is the English "Account 1"
- evidence: apps/wallet/src/widgets/shell/InterfaceGate.tsx:22 · apps/wallet/src/widgets/shell/InterfaceGate.tsx:25 · apps/wallet/src/widgets/shell/InterfaceGate.tsx:48
- expected: one loader on desktop: the page colour with the brand mark, the same as the shell's own loading state; words from the catalogue
- change: apps/wallet/src/widgets/shell/InterfaceGate.tsx
- proof: render `shell-d-frame` state "loading" at 1280 light and dark

### DESK-31
- severity: polish
- where: desktop header tools row
- what: the search pill and the network pill have a hairline and the search pill a fill, the theme button and the account pill have neither; the four controls in one row look like three different kinds
- evidence: apps/wallet/src/components/nav/DesktopHeader.tsx:75 · apps/wallet/src/components/nav/NetworkControl.tsx:58 · apps/wallet/src/widgets/shell/desktop/styles.ts:20 · apps/wallet/src/widgets/shell/desktop/styles.ts:23
- expected: all header controls share one resting style: 44 high, no fill, no hairline, hover fill `state-hover`; the search pill alone keeps its field fill
- change: apps/wallet/src/widgets/shell/desktop/styles.ts · apps/wallet/src/components/nav/NetworkControl.tsx
- proof: render `shell-d-frame` "frame" at 1280 and 1920 light and dark

### DESK-32
- severity: polish
- where: desktop header account control at 1280–1535
- what: the account name is cut at 112 wide (shows about 13 characters), and the avatar is 32
- evidence: apps/wallet/src/components/nav/AccountControl.tsx:44 · apps/wallet/src/components/nav/AccountControl.tsx:45
- expected: name up to 160 wide from 1280, avatar 28
- change: apps/wallet/src/components/nav/AccountControl.tsx
- proof: render `shell-d-frame` "frame" at 1280 and 1440

### DESK-33
- severity: polish
- where: desktop header account control while the account details or add-account dialog is open
- what: the pill keeps its open look (fill and edge) while a centred dialog is up, because "open" means any frame of the accounts route on top
- evidence: apps/wallet/src/components/nav/AccountControl.tsx:58
- expected: the pill looks open (and `aria-expanded="true"`) only while the accounts popover itself is shown
- change: apps/wallet/src/components/nav/AccountControl.tsx
- proof: render `shell-d-accounts` "d-account-details" at 1280

### DESK-34
- severity: polish
- where: desktop header account control, account without a name
- what: the accessible name becomes "Accounts: Accounts"
- evidence: apps/wallet/src/components/nav/AccountControl.tsx:66
- expected: "Accounts: <short address>" when the account has no name
- change: apps/wallet/src/components/nav/AccountControl.tsx
- proof: case: account with an empty name, the button name contains the short address

### DESK-35
- severity: polish
- where: desktop toasts
- what: the stack sits 16 from the window top, over the 64 header, covering the account and theme controls for 2 s (the file's own comment says "below the header"); toasts vanish with no exit motion
- evidence: apps/wallet/src/widgets/shell/desktop/ToastStack.tsx:4 · apps/wallet/src/widgets/shell/desktop/ToastStack.tsx:107
- expected: the stack starts 16 below the header (top 80) at the end edge, 16 from it; a toast enters and leaves with a 200 ms fade and 8 px slide
- change: apps/wallet/src/widgets/shell/desktop/ToastStack.tsx
- proof: render `shell-d-frame` state "toast" (a real toast, see DESK-36) at 1280 and 1920

### DESK-36
- severity: polish
- where: desktop render check, view `shell-d-frame`, state "toast"
- what: the state copies the address in the receive dialog, which confirms in place; the image shows the dialog and no toast, so the toast stack has never been looked at
- evidence: tools/ui-check/surfaces/wallet.json:86172
- expected: the state raises a toast that the product really shows (for example a network switch done from Settings, or a send that settled after its result was closed) and waits for `[data-toast]`
- change: tools/ui-check/surfaces/wallet.json
- proof: render `shell-d-frame` "toast" at 1280 and 1920, a `[data-toast]` is visible

### DESK-37
- severity: polish
- where: desktop ≥1280, Settings
- what: the 240 list and 640 pane are pinned to the start of the 1088 track; the end 176 of the track stays empty while the header spans it
- evidence: apps/wallet/src/widgets/shell/desktop/SettingsSplit.tsx:99
- expected: the pane column takes the rest of the track (`minmax(0,1fr)`), its rows and cards keep a 640 maximum only for forms; lists and the About prose fill the pane
- change: apps/wallet/src/widgets/shell/desktop/SettingsSplit.tsx
- proof: render `shell-d-frame` "settings-split" at 1280, 1920 and 2560

### DESK-38
- severity: polish
- where: desktop, every page change
- what: pages change with no motion; the page region jumps
- evidence: apps/wallet/src/widgets/shell/desktop/DesktopPageRegion.tsx:119
- expected: on a page change the region fades in over 200 ms with a 4 px rise; none with reduced motion
- change: apps/wallet/src/widgets/shell/desktop/DesktopPageRegion.tsx
- proof: case: after a page change the page region carries the enter animation class; none under `prefers-reduced-motion`

### DESK-39
- severity: polish
- where: desktop, Back from a pushed page (token page → Wallet, transaction list → Wallet)
- what: every page change scrolls the window to the top, also Back, so the user loses the place in a long token list or activity list
- evidence: apps/wallet/src/widgets/shell/desktop/DesktopPageRegion.tsx:124
- expected: a forward change scrolls to the top and focuses the h1; Back restores the window scroll the page had and focuses the control that opened the pushed page
- change: apps/wallet/src/widgets/shell/desktop/DesktopPageRegion.tsx
- proof: case: scroll the Wallet page, open a token, Back, `window.scrollY` equals the saved value

### DESK-40
- severity: polish
- where: desktop, Settings section list
- what: the list moves with arrow keys but every section is also a Tab stop, so Tab walks nine sections before reaching the pane
- evidence: apps/wallet/src/widgets/shell/desktop/SettingsSplit.tsx:35 · apps/wallet/src/widgets/shell/desktop/SettingsSplit.tsx:62
- expected: one Tab stop in the list (the current section, else the first), arrows, Home and End move between sections
- change: apps/wallet/src/widgets/shell/desktop/SettingsSplit.tsx
- proof: case: Tab from the search field lands on the current section, next Tab lands in the pane

### DESK-41
- severity: polish
- where: desktop, palette recent items
- what: recent items live in memory only; after a reload the empty palette never shows recents
- evidence: apps/wallet/src/widgets/shell/desktop/palette/registry.ts:194
- expected: up to the recent limit of item keys are kept in the device's storage (keys only, no amounts or addresses) and survive a reload
- change: apps/wallet/src/widgets/shell/desktop/palette/registry.ts
- proof: case: run an item, rebuild the registry from storage, the key is first in recents

## Proposed tasks

### T1 — Desktop overlay host, page region and settings split
- defects: DESK-4, DESK-12, DESK-13, DESK-14, DESK-18, DESK-35, DESK-37, DESK-38, DESK-39, DESK-40
- paths: apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx · apps/wallet/src/widgets/shell/desktop/presentation.ts · apps/wallet/src/widgets/shell/desktop/anchors.ts · apps/wallet/src/widgets/shell/desktop/DesktopPageRegion.tsx · apps/wallet/src/widgets/shell/desktop/SettingsSplit.tsx · apps/wallet/src/widgets/shell/desktop/ToastStack.tsx · apps/wallet/src/widgets/shell/desktop/copy.ts
- render views: shell-d-frame (settings-split, settings-pane, dialog, alert-dialog, toast), shell-d-receive, shell-d-accounts, shell-d-token

### T2 — Desktop header, footer and network control
- defects: DESK-3, DESK-6, DESK-15, DESK-16, DESK-19, DESK-20, DESK-21, DESK-22, DESK-31, DESK-32, DESK-33, DESK-34
- paths: apps/wallet/src/components/nav/DesktopHeader.tsx · apps/wallet/src/components/nav/PageLinks.tsx · apps/wallet/src/components/nav/AccountControl.tsx · apps/wallet/src/components/nav/NetworkControl.tsx · apps/wallet/src/components/nav/ThemeButton.tsx · apps/wallet/src/components/NetworkSwitcher.tsx · apps/wallet/src/widgets/shell/desktop/styles.ts · apps/wallet/src/widgets/shell/WindowLayer.tsx
- render views: shell-d-frame (frame, account-popover, network-popover, theme-next), shell-d-send, shell-d-accounts (d-account-setup-create)

### T3 — Command palette
- defects: DESK-1, DESK-11, DESK-17, DESK-24, DESK-25, DESK-41
- paths: apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx · apps/wallet/src/widgets/shell/desktop/palette/CommandPalette.tsx · apps/wallet/src/widgets/shell/desktop/palette/shortcuts.ts · apps/wallet/src/widgets/shell/desktop/palette/registry.ts
- render views: shell-d-palette (d-palette-open, d-palette-query, d-palette-none)

### T4 — What's New on desktop
- defects: DESK-23
- paths: apps/wallet/src/components/ui/WhatsNewModal.tsx
- render views: shell-d-frame (new state "whats-new"), shell-d-home

### for shell core
- defects: DESK-7, DESK-8, DESK-10, DESK-30
- paths: apps/wallet/src/widgets/shell/ShellProvider.tsx · apps/wallet/src/widgets/shell/navigator.ts · apps/wallet/src/widgets/shell/InterfaceGate.tsx
- render views: shell-d-home, shell-d-token, shell-d-frame

### for settings
- defects: DESK-2, DESK-9
- paths: apps/wallet/src/widgets/settings/settingsIndex.ts · apps/wallet/src/widgets/settings/shell-route.tsx
- render views: shell-d-frame (settings-split), shell-d-settings

### for names
- defects: DESK-26
- paths: apps/wallet/src/widgets/pns/palette.ts
- render views: shell-d-palette

### for discover
- defects: DESK-27
- paths: apps/wallet/src/widgets/discover/palette.ts
- render views: shell-d-palette

### for accounts
- defects: DESK-28
- paths: apps/wallet/src/widgets/accounts/AccountDetails.tsx
- render views: shell-d-accounts (d-account-details)

### for portfolio
- defects: DESK-29
- paths: apps/wallet/src/widgets/portfolio/TokenTable.tsx
- render views: shell-d-home (d-home at 1024)

### for render check
- defects: DESK-5, DESK-36
- paths: tools/ui-check/surfaces/wallet.json
- render views: shell-d-receive, shell-d-frame (toast)
