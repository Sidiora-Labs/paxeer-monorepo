# Wallet phone interface — settings, accounts, surface pages and security

This file specifies the accounts page sheet and everything pushed inside it: the accounts list, account details,
the Settings root with its search state, Preferences (with the Currency and Language lists), Appearance, Network and
RPC (with Custom RPC), Advanced, Notifications, About, the Security section with Change PIN, Auto-lock and Device
lock, Show recovery phrase, Show private key and the Remove wallet bottom sheet; and the pages outside the shell:
the unified account pages (Account, History, Plan) and the six surface pages (Exchange, Bridge, Launchpad, Fees,
Web data, Inference) with their shared frame. It is read together with `design-brief.md`: every section number
below ("row card, 6.11", "section 9.1") points into that brief, and every component, colour role, type style and
motion name is the brief's. Kit additions are named by their kit name (`SelectField`, `ListRow` kind `stacked`,
`ListRow` kind `action`, `DisclosureRow`, the `PinField` single-field variant, the `PinField` lockout line).
Contacts pages are specified in `views-discover-names-contacts.md`; this file specifies the Settings row that opens
them and the sheet host they live in.

Numbers are points at the 375 x 812 frame; W is the column width (section 1.1). Paths of pages outside the shell
are app paths; the app is served under the base path `/wallet`.

## Addresses

| View | Kind of surface | Address | Reached from | Left by |
|---|---|---|---|---|
| Accounts sheet | page sheet (root) | `?screen=accounts` | shell header button `header button[aria-label="Accounts"]` | X, drag down, history back |
| Account details | page-sheet page | `?screen=accounts&page=account` or `?screen=settings&page=account` | pencil or body of the account row; Settings profile row | back chevron |
| Settings root | page-sheet page (pushed in the accounts sheet) | `?screen=settings` | gear in the accounts sheet header; deep link | back chevron → accounts list; drag down closes the sheet |
| Settings search | search state of the Settings band | `?screen=settings` (unchanged) | focus on the Settings search field | "Cancel" |
| Preferences | page-sheet page | `?screen=settings&page=preferences` | Settings row "Preferences" | back chevron |
| Currency list | page-sheet page | `?screen=settings&page=preferences/currency` | Preferences row "Currency" | back chevron |
| Language list | page-sheet page | `?screen=settings&page=preferences/language` | Preferences row "Language" | back chevron |
| Appearance | page-sheet page | `?screen=settings&page=appearance` | Settings row "Appearance" | back chevron |
| Network and RPC | page-sheet page | `?screen=settings&page=network` | Settings row "Network & RPC" | back chevron |
| Custom RPC | page-sheet page | `?screen=settings&page=network/rpc` | Network row "Custom RPC" | back chevron |
| Advanced | page-sheet page | `?screen=settings&page=advanced` | Settings row "Advanced" | back chevron |
| Notifications | page-sheet page | `?screen=settings&page=notifications` | Settings row "Notifications" | back chevron |
| About | page-sheet page | `?screen=settings&page=about` | Settings row "About" | back chevron |
| Contacts (host only) | page-sheet page | `?screen=settings&page=contacts` (legacy `?screen=contacts` replaces to it) | Settings row "Contacts" | back chevron |
| Account | page outside the shell | `/account` | Account details row "Unified account" (hard load) | back chevron |
| History | page outside the shell | `/account/history` | Account page row "History" | back chevron |
| Plan | page outside the shell | `/account/plan` | Account page row "Move value" | back chevron |
| Exchange, Bridge, Launchpad, Fees, Web data, Inference | page outside the shell, one each | `/surfaces/exchange`, `/surfaces/bridge`, `/surfaces/launchpad`, `/surfaces/fees`, `/surfaces/web-data`, `/surfaces/inference` | Discover surface list (hard load); the surface chip row | back chevron |
| Security | page-sheet page | `?screen=settings&page=security` | Settings row "Security and privacy" | back chevron |
| Change PIN | page-sheet page | `?screen=settings&page=security/pin` | Security row "Change PIN" | back chevron; success pops to Security, then the wallet locks |
| Auto-lock | page-sheet page | `?screen=settings&page=security/auto-lock` | Security row "Auto-lock" | back chevron |
| Device lock | page-sheet page | `?screen=settings&page=security/device-lock` | Security toggle "Device lock" switched on | back chevron; success pops to Security |
| Show recovery phrase | page-sheet page | `?screen=settings&page=security/phrase` | Security or Account details row, after the proof prompt | back chevron or "Done" (content hides) |
| Show private key | page-sheet page | `?screen=settings&page=security/key` | Security or Account details row, after the proof prompt | back chevron or "Done" (content hides) |
| Proof prompt | bottom sheet over the page sheet | no address; overlay id `proof` (history `state = {overlay: "proof"}`) | Passkey toggle, Device lock toggle off, show phrase, show key, Remove | drag, X, Escape; resolves on proof |
| Remove wallet | bottom sheet over the page sheet | no address; overlay id `remove-wallet` (history `state = {overlay: "remove-wallet"}`) | destructive row "Remove wallet" | Cancel, drag, scrim, Escape; success → signed-out shell |
| Remove network | dialog over the page sheet | no address; overlay id `remove-network` (history `state = {overlay: "remove-network"}`) | trash button on a virtual network row (Network and RPC) | "Cancel", "Remove", Escape |

### Sheet host and stack (applies to Parts A, C and D)

| Item | Rule |
|---|---|
| Host | one page sheet `accounts` (section 5.3), hosted by the shell; this group supplies its pages and registers the Settings pages as `pages` of the `settings` route: `account`, `preferences`, `preferences/currency`, `preferences/language`, `appearance`, `network`, `network/rpc`, `advanced`, `notifications`, `about`, `contacts`, `contacts/<…>`, `security`, `security/pin`, `security/auto-lock`, `security/device-lock`, `security/phrase`, `security/key` |
| Stack | accounts root → Settings → up to 3 page frames below Settings; the accounts host frame does not count toward the depth of 3; a page path of 3 segments opens one frame per segment |
| URL per depth | accounts root `?screen=accounts`; account details from the list `?screen=accounts&page=account`; Settings `?screen=settings`; Settings pages `?screen=settings&page=<a>[/<b>]` (pattern of section 5.6) |
| Unknown `page` | dropped: the Settings root shows and the URL is replaced with `?screen=settings`; no error page |
| Cold deep link | `?screen=settings&page=security/auto-lock` builds accounts → Settings → Security → Auto-lock; back pops one level each (section 5.4 rule 1: with depth 0 it replaces to the parent level) |
| Tab bar | covered while the sheet is open (section 5.1) |
| Sheet header | page sheet header (6.50), band 56 on every pushed level; Settings root only: band 108 ("sheet root with search", section 5.2) with a back chevron in the leading slot, because Settings is pushed |
| Content start | first group 16 below the band; groups 24 apart (6.14); bottom pad 16 + bottom inset (48 + 16 + 16 + inset where a pinned area exists, 6.6) |
| Locked wallet | the lock screen (z 110, section 9.2) covers the sheet; the sheet stack stays as it was and shows again on unlock |

## Part A — Accounts sheet, account details, Settings and its pages, account pages

## Accounts sheet

**Purpose.** See the account, copy its address, open its details, open Settings, add or connect a wallet.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Peek and sheet top | page sheet (section 4) | top 54, top corners radius 10; page behind scaled 0.94 | — |
| Header band | page sheet header, sheet root (6.50) | 56 (y 54–110); X glyph 20 centred at x 28, 44 hit; gear glyph 20 centred at x W − 28, 44 hit | nav-title "Accounts" |
| Account list | account row card (6.11) | W − 32 x 72, pitch 80; first card 16 below the band (y 126–198) | one row per connected account (one today) |
| Row anatomy | account row card (6.11) | avatar 40 at inset 16; name body-strong 12 after it; sub row-sub; trailing pencil icon button (6.7), glyph 20, 44 hit, at right inset 4 (glyph 16 from the card edge); selected tick 20 `action.text` 8 left of the pencil hit area | name; sub = address in rows + " · " + custody word |
| Copy row | grouped list card (6.14) with one navigation row (6.15), 56 | 16 below the list (y 214–270) | leading copy icon 20; title "Copy address"; trailing copy icon that turns to a tick for 1500 ms (section 9.8) |
| Pinned area | pinned bottom action area (6.6) | primary button (6.1) 48, block; bottom edge 16 above the bottom inset (y 714–762) | "Add or connect wallet" |

Fixed: the band and the pinned area. Scrolls: the list and the copy row, under the band (band takes `overlay.glass`
once scrolled, 6.50). Safe areas: bottom pad 48 + 16 + 16 + inset with the pinned area, 16 + inset without it.
Keyboard: none on this view.

**Content.**

| Element | Shows | Format and truncation |
|---|---|---|
| Avatar | `account-avatar-art` from `getAvatarPath(address)` in the avatar (6.33), size 40 | — |
| Name | `useWalletState().activeAccount.name`, fallback "Account 1" | one line, end ellipsis; the name yields first (section 8) |
| Address | `activeAccount.address` | address in rows (section 8: first 6 + "..." + last 4) |
| Custody word | `useWallet().mode`: `embedded` → "Managed"; `local` → "Self-custody"; `injected` → `wallet.info.name`, fallback "Browser wallet" | row-sub, end ellipsis |
| Copy | `navigator.clipboard.writeText(address)` | toast (6.49), wording slot `toast.address-copied` |
| Add or connect | shown exactly when `useWallet().localAvailable && !useWallet().hasLocalWallet`; pushes the add-or-connect option list (section 9.14, `?screen=accounts&page=add`) | — |

**States.**

| State | What is shown where |
|---|---|
| Loading (`status` is `loading` or `connecting`) | one skeleton account row (6.45): circle 40, bars 120 x 12 and 80 x 12 |
| Signed out | the sheet never opens: the shell hides the header account button |
| Locked | the lock screen covers (z 110) |
| Copied | copy icon → tick `status.success` for 1500 ms + toast |
| Add hidden | pinned area absent; list bottom pad 16 + inset |

**Interactions.**

| Target | Action | Accessible name |
|---|---|---|
| X | dismiss the sheet | "Close accounts" |
| Gear | push Settings, URL `?screen=settings` | "Settings" |
| Row body (the selected account) | push Account details, `page=account` | "{name}, {address in rows}, selected" |
| Pencil | push Account details, `page=account` | "Edit {name}" |
| Copy row | copy the address | "Copy address" |
| Primary | push the option list | "Add or connect wallet" |

Focus order: X, row, pencil, copy row, gear (the gear sits after the X in the DOM with its `aria-label`, read after
the content), primary. Focus on open: the X. Escape dismisses. Drag down from the band more than 120 or faster than
800 pt/s dismisses (section 4.1).

**Acceptance.**
1. The header account button opens a page sheet with its top at y 54, X centred at x 28, gear centred at x 347; URL `?screen=accounts`.
2. The account row is 72 tall at y 126; the copy row is 56 tall, 16 below it.
3. Copy turns the icon into a tick for 1500 ms and shows the toast.
4. The pinned "Add or connect wallet" is shown exactly when `localAvailable && !hasLocalWallet`; otherwise absent (case: `hasLocalWallet` true). The button and its page are delivered with part C of `views-first.md` (see Preconditions); until then the sheet is in its "Add hidden" state and this line is checked there.
5. The pencil pushes Account details with `page=account`; the gear writes `?screen=settings`.
6. Every control has a 44 hit area; no horizontal scroll at 320.

## Account details

**Purpose.** One account's facts and its account-level actions.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | page sheet header, sheet pushed (6.50) | 56 | back chevron; nav-title = account name |
| Avatar | avatar (6.33) | 64, centred, 16 below the band | `account-avatar-art` |
| Group 1 | grouped list card (6.14), 32 below the avatar | value row "Name" 56 (read-only, no chevron); `ListRow` kind `stacked` "Address" 72; navigation row "Unified account" 56 | name; address; leading globe icon 20, row opens `/account` (hard load) |
| Group 2 | grouped list card | navigation row 56 | "View on explorer", leading external icon 20, trailing external mark in place of the chevron |
| Group 3 (self-custody, phrase wallet) | grouped list card | navigation row 56 | "Show recovery phrase" |
| Group 3 (self-custody, single-key wallet) | grouped list card | navigation row 56 | "Show private key" |
| Group 4 (self-custody) | grouped list card | destructive row (6.20) 56, last on the page | "Remove wallet" |
| Group 4 (managed custody, browser wallet) | grouped list card | `ListRow` kind `action` 56 | "Sign out" |

`ListRow` kind `stacked` (72): label row-sub `text.secondary` at top inset 14, value row-sub-strong `text.primary`
tabular 4 below, one line in the address short form (section 8, middle shortened); trailing copy icon button 20
(44 hit) at right inset 4; tick for 1500 ms on copy. `ListRow` kind `action` (56, 72 with a sub): optional icon 20
`action.text` at 16, title body-strong `action.text` at 48 or 16, no chevron, trailing spinner 20 while loading.
Fixed: the band. Scrolls: everything below it. No pinned area; bottom pad 16 + inset. Keyboard: none.

**Content.**

| Element | Shows | Format and truncation |
|---|---|---|
| Name | as the accounts sheet | one line, end ellipsis (header title max width W − 2·72) |
| Address | `activeAccount.address` | address short form (first 8 + "..." + last 6) |
| Explorer | the shell's `openExplorer('/address/{address}')` | opens outside the wallet |
| Group 3 | by `useWallet().localState.kind`: `phrase` → phrase row, `single-key` → key row; never both | — |
| Sign out | `handleSignOut`: `await wallet.signOut(); resetStorageForLifecycle('logout')` | — |

**States.**

| State | What is shown where |
|---|---|
| Loading | avatar circle 64 + 3 skeleton rows (6.45) |
| Copied | tick 1500 ms + toast `toast.address-copied` |
| Sign-out busy (`useWallet().busy`) | the action row label replaced by spinner 20; other rows `aria-disabled` |
| Sign-out error (`WalletNotReadyError`) | error box (6.41) above group 4, wording slot `error.sign-out.body`, `role="alert"` |
| Locked | lock screen covers |

**Interactions.** Each row as listed in Layout. Accessible names: "Copy address", "Unified account", "View on
explorer, opens outside the wallet", "Show recovery phrase", "Show private key", "Remove wallet", "Sign out". The
phrase and key rows open the proof prompt first (see "Proof prompt use"); "Remove wallet" opens the Remove wallet
sheet. Focus on push: the back chevron.

**Acceptance.**
1. Avatar 64 centred 16 below the band; group 1 starts 32 below the avatar.
2. A phrase wallet shows "Show recovery phrase" and no key row; a single-key wallet the reverse (cases `phrase`, `single-key`).
3. Self-custody shows "Remove wallet" last in `status.danger`; managed custody and a browser wallet show "Sign out" as an action row instead.
4. "Unified account" loads `/account`; "View on explorer" opens the explorer address page.
5. The address row copies with a 1500 ms tick.

## Settings root

**Purpose.** All settings in grouped cards, with a search.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Band | page sheet header + search field header variant (6.50, 6.22; section 5.2 "sheet root with search") | 56 + 36 + 16 = 108 (y 54–162); field x 16 to W − 16, radius 10 | back chevron centred at x 28; nav-title "Settings"; placeholder wording slot `settings.search.placeholder` |
| Profile card | grouped list card with `ListRow` size 80 | 80; first group 16 below the band | avatar 40 at inset 16; name body-strong 12 after it; sub row-sub "{address in rows} · {custody word}"; chevron 16 `text.tertiary` at right inset 16 |
| General | grouped list card, navigation rows with icons (6.15) | 4 x 56 | Preferences (value: currency code, for example "USD"); Appearance (value: theme name); Notifications; Security and privacy (value: see Security) |
| Wallet | grouped list card | 2 x 56 | Network & RPC (value: active network name); Contacts (value: count) |
| Developer | grouped list card | 1 x 56 | Advanced (value "On" in developer mode) |
| About | grouped list card | 1 x 56 | About (value "v0.1.0") |
| Last group | grouped list card, `ListRow` kind `action` with a sub | 72 | "Sign out", sub from `t.settings.signOutSubtitle` |
| Footnote | grouped list card footnote (6.14) | 14/18 `text.tertiary`, 8 below the last group, centred | "Chain {PAXEER_CONFIG.chainId}" |

Groups carry no eyebrow and are 24 apart. Row icons 20 `action.text`, in order: sliders, palette, bell, shield,
network, people, code, info. Fixed: the band. Scrolls: the groups, under the band; the band takes `overlay.glass`
once scrolled (6.50). No pinned area; bottom pad 16 + inset. Keyboard: the search state (next section).

**Content.**

| Element | Shows | Format and truncation |
|---|---|---|
| Profile | `useWalletState().activeAccount`, `useThemeAccount(activeAccount.address)`; custody word from `useWallet().mode` (`t.settings.managedCustody`) | name end ellipsis; address in rows |
| Currency value | `preferencesRepository` `currency` | ISO code |
| Theme value | the `AppearanceSettings` selection | "System", "Light" or "Dark" |
| Security value | self-custody "PIN"; managed custody "Device lock on" / "Off"; browser wallet none | row-sub |
| Network value | `useActiveNetwork().name` | end ellipsis, max 140 wide |
| Contacts count | the contacts repository length | numeral; hidden when 0 |
| Developer value | `preferencesRepository.developerMode` | "On" or none |
| About value | the app version, "v0.1.0" today | row-sub |
| Chain footnote | `PAXEER_CONFIG.chainId` | numeral |

**States.**

| State | What is shown where |
|---|---|
| Not ready (`ready === false`) | profile card skeleton: circle 40, bars 140 x 12 and 100 x 12; the other groups render |
| Sign-out busy | action row spinner 20; every row `aria-disabled` |
| Sign-out error | error box (6.41) above the last group, `role="alert"` |
| Sign-out done | the sheet closes; the shell shows the signed-out welcome |
| Search active | see "Settings search" |
| Locked | lock screen covers |

**Interactions.** Each navigation row pushes `page=<slug>` (preferences, appearance, notifications, security,
network, contacts, advanced, about); the profile row pushes `page=account`; focus in the search field enters the
search state. Accessible names = row titles; profile "Account details, {name}"; back "Back to accounts". Back
returns to the accounts list; drag down from the band closes the whole sheet. On return from a page the root scroll
position is restored (section 5.7).

**Acceptance.**
1. The gear pushes Settings: band 108 (y 54–162), back chevron at x 28, URL `?screen=settings`; no tab bar visible.
2. Profile row 80, then groups of 4, 2, 1 and 1 rows of 56 with 24 gaps; Sign out (72) last; no tiles.
3. Each row pushes with URL `page=<slug>`; back returns with the root scroll position kept.
4. The Contacts row pushes `?screen=settings&page=contacts`; its value is hidden at 0 contacts.
5. Footnote "Chain {id}" 8 below the last group, centred.
6. All controls ≥ 44; no horizontal scroll at 320.

## Settings search

**Purpose.** Find any settings page or row by name.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Band, search state | section 5.2 search state | field W − 32 − 60; "Cancel" text button (6.4) trailing; back chevron and title stay | typed query |
| Results | one grouped list card of `ListRow` size 72 rows, 16 below the band | 72: icon 20, title body, sub row-sub `text.secondary`, chevron | title = page or row name; sub = parent page name |
| No results | empty state (6.48) without disc, 32 below the band | title-3 + callout | wording slot `empty.settings-search.title`; callout repeats the query |

Fixed: the band. Scrolls: the results. Keyboard: open; the band stays; results scroll above the keyboard.

**Content.** The index (module `widgets/settings/settingsIndex.ts`) holds `{slug, title, keywords[], icon}` for every
page and row of Parts A and C: Preferences, Currency, Language, Appearance, Notifications and its five categories,
Security and privacy, Change PIN, Auto-lock, Passkey, Device lock, Show recovery phrase, Show private key, Remove
wallet, Network & RPC, Custom RPC, Add network, Contacts, Advanced, Developer mode, Transaction fee, Custom nonce,
About, Install app, Sign out. A row hidden in the current custody mode (Security table) is filtered by the same
predicate. Titles one line, end ellipsis.

**States.**

| State | What is shown where |
|---|---|
| Empty query | the idle root list |
| Matching | results card; the count announced through `role="status"` |
| No results | the empty state |

**Interactions.** Match: case-insensitive prefix of any word of the title or keywords; debounce 250 ms (section 7.8).
A tap on a page result pushes that page; a tap on a row result pushes its page and scrolls the row into view with a
1200 ms `surface.control` highlight. "Cancel" clears, blurs and returns to the idle root (200 ms). Names: field
`aria-label="Search settings"`; results list `aria-label="Search results"`.

**Acceptance.**
1. Typing "noti" lists Notifications and its five categories.
2. Typing "zzz" shows the no-results title 32 below the band.
3. In managed custody "Change PIN" and "Passkey" are not found; in self-custody "Device lock" is not found.
4. "Cancel" returns to the idle root and hides the keyboard.

## Preferences

**Purpose.** Currency, language and the exchange-rate state; the Currency and Language lists are its child pages.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | page sheet header, sheet pushed | 56 | "Preferences" (rendered as the page's heading, h2) |
| Group 1 | grouped list card, navigation rows without icons | 2 x 56 | "Currency" with the code as value; "Language" with `LOCALE_DISPLAY_NAMES[locale]` as value |
| Group 2 | grouped list card, value row with a sub + footnote | 72 | "Exchange rates" with `rateStatus` as value; footnote "Live USD conversion rates: {rateStatus}"; trailing "Retry" text button (6.4) when stale or failed |
| Currency page | page sheet header "Currency"; grouped list card of tick rows (6.19) | 56 each | `FIAT_CURRENCIES`, title "{code}", tick on the current one |
| Language page | page sheet header "Language"; grouped list card of tick rows | 56 each | `SUPPORTED_LOCALES` named by `LOCALE_DISPLAY_NAMES` |

Fixed: band. Scrolls: groups and lists. No pinned area. Keyboard: none.

**Content.** Currency saves with `preferencesRepository.update({currency})`, then `announceCurrencyChanged()` and a
rate refresh (`ensureRates`, `getRatesFreshness`). Language saves with `useLocale().setLocale`. Both save on tap,
fire toast `toast.saved` and stay on the list (back is explicit).

**States.**

| State | What is shown where |
|---|---|
| Rates loading | spinner 20 in place of the value |
| Rates failed or stale | value in `status.danger` + "Retry" |
| Retry loading | "Retry" disabled + spinner 20 |
| Choice made | the tick moves at once; toast |

**Interactions.** Rows push their list. Tick rows are `role="radio"` inside `role="radiogroup"` named "Currency" /
"Language", with `aria-checked`. Retry `aria-label="Retry exchange rates"`.

**Acceptance.**
1. Currency and Language are tick lists on their own pages (`preferences/currency`, `preferences/language`).
2. Tapping a row moves the tick and shows the toast; the page stays.
3. A failed rate shows the danger value and a working "Retry".

## Appearance

**Purpose.** Choose the colour theme.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | page sheet header, sheet pushed | 56 | "Appearance" |
| Preview | card (section 4), `ThemePreview` | W − 32, radius 16, `surface.card`, 16 below the band | `data-testid="theme-preview"` |
| Choices | grouped list card of radio rows (6.18), 24 below the preview | 3 x 56 | System, Light, Dark |

The container keeps `data-testid="appearance-settings"`; the group keeps `role="radiogroup"`, `data-group="theme"`;
each row keeps `data-option` (`system`, `light`, `dark`). Fixed: band. No pinned area. Keyboard: none.

**Content.** `theme/AppearanceSettings.tsx` `setSelection({theme})`. The selection applies at once; nothing to save.
Exactly three choices: System, Light and Dark.

**States.** Selected: radio on (6.30). The light scheme uses the complete light values of section 10.2: every token
resolves, every text is legible. The dark scheme is the specified design and the one the render check pins.

**Interactions.** Tap a row selects; arrow keys move within the group with roving focus; group name "Colour theme".

**Acceptance.**
1. Three radio rows: System, Light, Dark; `[data-group="theme"] [data-option="system"]` present.
2. Choosing Light renders a legible page with no missing token; choosing Dark renders the specified colours.

## Network and RPC

**Purpose.** See the active network, switch, add or remove a virtual network, and set a custom RPC endpoint.

**Layout (`page=network`).**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | page sheet header, sheet pushed | 56 | "Network & RPC" |
| Active | grouped list card of value rows (6.16) | 2 x 56 | "Network" → `useActiveNetwork().name`; "Chain ID" → id, tabular |
| Networks | eyebrow "Networks"; `section aria-label="Wallet networks"`; tick rows with a sub | 72 each | title network name, sub "Chain ID N", tick on the active one; a virtual network carries a trailing trash icon button 20 (44 hit) left of the tick slot; list `[rootNetwork(), ...prefs.networks]` |
| Add a network | eyebrow "Add a network"; text field (6.21) `#virtual-chain-id` + secondary button (6.2) 48 | field 56, 16 between | label "Virtual chain ID or explorer chain URL"; button "Add network", loading "Checking network…" |
| Custom RPC | grouped list card, navigation row | 56 | "Custom RPC", value "Default" or "Custom" |

**Layout (`page=network/rpc`).**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | page sheet header, sheet pushed | 56 | "Custom RPC" |
| Field | text field (6.21) `#custom-rpc`, 16 below the band | 56 | placeholder `t.settings.rpcPlaceholder`; `aria-describedby="custom-rpc-hint"` |
| Helper | field helper line (6.25) `#custom-rpc-hint` | 8 below | `t.settings.rpcHint` |
| Status | footnote, `role="status"` | 8 below the helper | "Connected to chain X in N ms" / "Using the default Paxeer RPC" |
| Pinned area | pinned bottom action area (6.6) | primary 48 (y 714–762); text button (6.4) 8 below the primary's hit area | primary "Save" (`t.settings.saveRpc`; loading `p.testingRpc`; then `t.settings.saved` for 2 s); text button "Use default" (`p.defaultRpc`) |

Fixed: band, pinned area. Scrolls: the groups. Keyboard: the pinned area rides 8 above the keyboard (section 4.3);
the focused field stays 16 above it.

**Content.** Logic of `components/NetworkSwitcher.tsx` as it is: `parseVirtualId`, an `eth_chainId` probe with a
10 s limit, at most 32 networks; status texts "Network switched.", "Network removed.", "{name} added. Select it to
switch networks."; RPC: `validateRpcEndpoint`, `customRpc`, `announceRpcChanged`. Names one line, end ellipsis.

**States.**

| State | What is shown where |
|---|---|
| Add checking | "Add network" loading |
| Add error (including a mismatched chain id) | field error state + error line `role="alert"` |
| Maximum reached | field disabled + helper line |
| Switch | the tick moves; toast `toast.network-switched`; the live `role="status"` text stays |
| Remove | alert dialog (6.43), overlay id `remove-network`, "Remove {name}?" with a destructive pair (6.5) "Cancel" / "Remove"; on confirm the network goes and a toast fires |
| RPC testing | "Save" loading |
| RPC error | field error state + `role="alert"` line |
| RPC saved | "Save" label "Saved" for 2 s |

**Interactions.** A tick row switches (the row button keeps `aria-pressed` and `data-chain-id`); trash
`aria-label="Remove {name}"`; field labels as listed. The dialog's buttons are the only way out (no scrim dismiss);
Escape cancels.

**Acceptance.**
1. Network rows are tick rows of 72 with "Chain ID N" subs; virtual networks carry a trash button.
2. Trash opens the "Remove {name}?" dialog; Cancel keeps the network.
3. Custom RPC is its own page with "Save" pinned at y 714–762.
4. The add, switch, remove and RPC save/reset cases keep their outcomes (cases: add, mismatched chain id refusal, switch, remove, RPC save, RPC reset).

## Advanced

**Purpose.** Developer mode and its fee, data and nonce options.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | page sheet header, sheet pushed | 56 | "Advanced" (page heading) |
| Group 1 | toggle row with a sub (6.17) | 72 | "Developer mode", sub `t.settings.debugInformation` |
| Group 2 (developer mode on) | toggle row | 56 | "Show hex data" |
| Group 3 (on) | eyebrow "Transaction fee"; radio rows (6.18) | 4 x 56 | Auto, Economy, Priority, Custom; footnote "The selected fee policy is used by the self-custody signer…" |
| Custom fee fields (Custom selected) | 2 text fields (6.21), 16 between, 16 below the group | 56 each | "Max fee (Gwei)", "Priority fee (Gwei)", `inputmode="decimal"`, valid `^\d+(?:\.\d{1,9})?$`; error line on blur |
| Group 4 (on) | eyebrow "Nonce"; segmented control (6.28) 36 | W − 32 | Auto / Manual; helper footnote per mode |
| Manual nonce | text field (6.21) + warning box (6.41) | 56; box 16 below | `parseCustomNonce`; error line `#custom-nonce-error`; warning `t.settings.customNonceWarning` |

Fixed: band. Scrolls: groups. Keyboard: the focused field stays 16 above the keyboard (section 9.18).

**Content.** `preferencesRepository` fields `developerMode`, hex data, fee mode, fees, nonce; each saves on change.

**States.** Off: groups 2 to 4 are removed (not disabled). Invalid fee or nonce: field error state + error line on
blur. Custom not selected: the fee fields are absent.

**Interactions.** The whole toggle row toggles; radios one per group; the segmented selection moves in 200 ms.
Names = the visible labels.

**Acceptance.**
1. Heading "Advanced"; with developer mode off only group 1 shows.
2. Turning it on shows hex data, fee radios and the nonce selector, 24 apart.
3. "1.0000000001" in a fee field shows the error line on blur.

## Notifications

**Purpose.** The push master switch and the five notification categories.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | page sheet header, sheet pushed | 56 | "Notifications" |
| Group 1 | toggle row with a sub (6.17), alone | 72 | "Push notifications" (`NotificationToggle`) |
| Group 2 (24 below) | toggle rows with subs | 5 x 72 | `tx_received`, `tx_sent`, `price_alert`, `security`, `news`, with their current labels and subs |
| Footnote | grouped list card footnote | 8 below group 2 | "Applies when push is on" |

Fixed: band. Scrolls: groups. Keyboard: none.

**Content.** Master switch through `subscribePush` / `unsubscribePush`; categories persist in
`preferencesRepository.notifications`.

**States.**

| State | What is shown where |
|---|---|
| Unsupported | master row disabled, sub "Push not supported in this browser" |
| Denied | master row disabled, sub "Notifications blocked — enable in browser settings" |
| Loading | master switch replaced by spinner 20 |
| Push off | group 2 stays enabled; its choices persist |

**Interactions.** Whole row toggles; names = row titles.

**Acceptance.**
1. One master row of 72, then a group of five rows of 72, 24 below.
2. An unsupported browser shows the master row disabled with its sub.

## About

**Purpose.** The wallet's name and version, installation and chain.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | page sheet header, sheet pushed | 56 | "About" |
| Wordmark | `wordmark` slot (6.58) | 24 tall, centred, 32 below the band | wallet wordmark |
| Version | callout, centred | 8 below | "Paxeer Wallet v0.1.0" |
| Install group | grouped list card, 32 below | 56 or 72 | the install row (`pwa/InstallPrompt.tsx`, `data-install-state` kept) |
| Footnote | grouped list card footnote | 8 below | "Chain {id}" |

No legal or link rows. Fixed: band. Scrolls: content. Keyboard: none.

**Content and States.**

| `data-install-state` | Row |
|---|---|
| `installed` | value row 72 "Installed", sub "Paxeer Wallet is installed on this device." |
| `available` | navigation row 56 "Install app"; loading "Installing…" |
| `ios` | value row 72 with sub "Tap Share in Safari, then Add to Home Screen…" |
| `unavailable` | row 72 with the current message as sub |

**Interactions.** "Install app" starts the install prompt. Names = row titles.

**Acceptance.**
1. Wordmark 24 tall centred 32 below the band; version 8 below it.
2. The install row shows the state that `data-install-state` names.

## Account pages: shared frame

**Purpose.** The frame of the three unified-account pages outside the shell: Account, History, Plan.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Column | section 1.1 column | max 480, centred; page fill `surface.raised` | — |
| Header | `ShellHeader` (`components/nav/ShellHeader.tsx`) `variant="pushed"`, standalone (section 5.2 pushed) | 44 status + 44 bar = 88, fixed; `overlay.glass` once scrolled | back chevron 24 at x 16 (44 hit), `aria-label="Back"`; `header h1` nav-title "Account" / "History" / "Move value" |
| Main | scroll region | content 16 below the bar; sides 16; bottom pad 16 + inset (Plan: pinned area) | page content |
| Config error | error box (6.41), `role="alert"` | W − 32 | wording slot `account.error.message` |
| Signed out (all three) | empty state (6.48) | disc 80 accent with account glyph 40, 32 below the bar | title-3: "Sign in to see the unified account." / "Sign in to see your chain history." / "Sign in to move value across the network."; inline primary as a link "Sign in to wallet" → `/` |

No tab bar. The header pads the top inset itself.

**Content.** Back: `history.back()` when `history.length > 1` and `document.referrer` is same-origin (or
`history.state.paxportSession` exists); otherwise `location.replace` to the parent: `/account` →
`/wallet/?screen=settings&page=account`; `/account/history` and `/account/plan` → `/wallet/account`.

**States.**

| State | What is shown where |
|---|---|
| Loading | Account: a skeleton group of 4 value rows (bars 80 x 12 left, 120 x 12 right); History: 3 skeleton rows of 72; Plan: fields render, primary disabled |
| Error | error box with a trailing "Retry" text button (section 9.11 failed list): "The account could not be resolved", "Balances could not be read", "History could not be read", each + `errorMessage` |
| Kernel unavailable | info box (6.41) with `gate.reason`; Plan primary disabled |
| Offline | the errors above; no offline banner on these pages |
| Signed out | the empty state |

**Interactions.** Back chevron; rows navigate with Next `Link`; copy icons copy (tick 1500 ms + toast); names: back
"Back", copy "Copy {field label}". Focus on load: the h1.

**Acceptance.**
1. `/account` shows an 88 header with `header button[aria-label="Back"]` and `header h1` "Account".
2. Signed out: disc 80, the title line and `main a` "Sign in to wallet".
3. Back with no same-origin history replaces to the parent named above.

## Account

**Purpose.** The unified chain account, its kernel state and its bank assets.

**Layout (16 below the bar).**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Chain account | eyebrow "Chain account"; `section aria-label="Chain account"`; grouped list card | `ListRow` kind `stacked` 72; value rows 56 | stacked: Address, Paxeer address, LayerX identity, Main account, Paxeer chain address (`dd data-field` kept: `address`, `pax-address`, `did`, `main-account`, `paxeer-address`); value rows: Binding, Paxeer balance, Paxeer nonce, Paxeer height (`data-field` `binding`, `paxeer-balance`, `paxeer-nonce`, `paxeer-height`) |
| Kernel line | footnote (6.14) when available (`data-kernel="available"`), info box (6.41) `role="status"` when checking or unavailable | — | `KernelNotice` gate |
| Assets | `section aria-label="Assets"`, `ul aria-label="Bank balances"`; grouped list card of rows 72 | 72 | title symbol body-strong; sub denom row-sub; trailing `AmountText` `units(amount, decimals)` body-strong tabular; `li data-denom` kept |
| Account nav | `nav aria-label="Account"`; grouped list card, navigation rows | 2 x 56 | "History" → `/account/history`; "Move value" → `/account/plan` |

**Content.** `useAccountDocument(account)`, `useKernelState()`, `endpoint.getBankBalances` + `listBankAssets`.
Addresses in the short form (section 8), the identity in the hash short form; fallbacks "Not derived", "No LayerX
identity yet", "No main account yet" in `text.secondary`. Amounts never truncate.

**States.** As the shared frame; empty assets: the group shows the footnote of `listBankAssets` (no rows).

**Interactions.** Copy icons on the stacked rows; nav rows navigate.

**Acceptance.**
1. Grouped cards only; no section with a 24 radius or a fixed minimum height.
2. Every `data-field` listed is present on its row.
3. "History" and "Move value" are navigation rows of 56.

## History

**Purpose.** The chain history of the unified account.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| List | `section aria-label="History"`, `ul aria-label="History items"`; grouped list card of `DisclosureRow` rows | 72 each; expanded content inside the row, 12 padding | title "Received {symbol}" / "Sent {symbol}" body-strong; sub "{kind words} · {counterparty in rows}" row-sub; trailing signed amount tabular (`+` `status.success`, U+2212 `text.primary`); text button "Status" (44 hit) under the title column; `li data-item` kept |
| Footer | secondary button (6.2) 48, 16 below | block | "Load more" (spinner while loading) |
| End marker | footnote centred | 16 below | "End of history" (`data-history="end"`) |

**Content.** "Status" expands `TransactionLadder hash={tx_id}` inside the row.

**States.** Empty: empty state without disc, title-3 "No activity yet."; loading more: "Load more" loading; end:
the end marker replaces the button.

**Interactions.** "Status" toggles with `aria-expanded`; "Load more" appends.

**Acceptance.**
1. Rows of 72 in one card; "Status" expands the ladder inside the row and sets `aria-expanded="true"`.
2. With no items: "No activity yet."

## Plan

**Purpose.** Plan and submit a kernel move of value, then follow its journey.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Kind | segmented control (6.28) 36 | W − 32 | "Destination kind": Agent, Person, Budget |
| Fields | form (section 7.2): text fields (6.21) 56, label 8 above, 16 apart | — | "Destination account", "Asset id", "Amount in base units", "Currency", "Maximum fee", "Valid for minutes" (`inputMode` as today) |
| Plan summary | facts card (6.42), `data-plan` digest on the card | rows 48 | `ol aria-label="Plan legs"` rows `data-leg`; fee `data-fee`; signer `data-signer`; total `data-total-fee` |
| Journey | grouped list card of step rows | 56 each | `ol aria-label="Journey stages"`, `data-stage`, `data-state` shown as a dot 8 in the `status.*` colour |
| Pinned area | pinned bottom action area (6.6) | 48, bottom edge 16 above the bottom inset | "Plan" (`name="plan"`, label "Planning" while planning) → after a plan "Submit" (`name="submit"`) → while tracking secondary "Refresh journey" (`name="track"`) |

Keyboard: the pinned area rides 8 above the keyboard (section 4.3).

**States.** Submitting: primary loading. Refused: error box `role="alert"` `data-plan-refused` above the pinned
area. Kernel unavailable: primary disabled + info box. Invalid fields: error lines on blur (section 7.2).

**Interactions.** Names = labels; buttons keep their `name` attributes.

**Acceptance.**
1. Six fields 56 tall, 16 apart, under a 36 segmented control.
2. "Plan" pinned with its bottom edge at y 762; after a plan the same slot reads "Submit".

## Part B — Surface pages

## Surface pages: shared frame

**Purpose.** The frame of six module surfaces of the chain: Exchange, Bridge, Launchpad, Fees, Web data, Inference.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Column | section 1.1 column | max 480 centred; `min-h-dvh`; page fill `surface.raised` | — |
| Header | `ShellHeader` `variant="pushed"`, `header` element | 88, fixed | back chevron `aria-label="Back"` at x 16–60; `h1` nav-title = route label |
| Surface chips | `nav aria-label="Paxeer X"`; chip row (6.26), horizontal scroll inside itself, no scrollbar | chips 32 drawn / 44 hit, 8 gap, inset 16, 12 below the header (y 100–132) | the six labels of `SURFACE_ROUTES`; the current chip selected with `aria-current="page"` |
| Sub line | callout `text.secondary` | 12 below the chips, one line, end ellipsis | `route.description` |
| Surface region | `section aria-label={title}` (`SurfaceFrame`), 24 below | sides 16 | the surface form; no visible h1 inside (the header carries it) |
| Not connected | empty state (6.48) | 32 below the chips | disc 80 accent, wallet glyph 40; title-3 `data-role="not-connected"` "Connect a wallet to use {title}"; inline primary link "Go to wallet" → `/` |
| Action selector | segmented control (6.28) 36, first element of the region | W − 32 | per surface |
| Fields | form (section 7.2): text field (6.21) 56, label 8 above, 16 between; choices in `SelectField` | — | per surface |
| Build error | field helper line (6.25) in `status.danger`, `data-role="build-error"` | 8 above the pinned area | `BuildError` |
| Fee block | `FeeChoice` (see Fees) | 24 below the fields | where the surface uses it |
| Preview | facts card (6.42), `data-role="preview"` | rows 48 | "To" (address in rows), "Method" (first 10 characters), "Value" (`{wei} wei {symbol}`, emphasis) |
| Approve step | info box (6.41), `data-role="approve-step"` | 8 above the pinned area | Exchange, Launchpad |
| Result | facts card with transaction-hash row (section 9.8, `data-role="hash"`), status value (`data-role="status"`), rung (`data-role="rung"`); events as a grouped list card per event (`ul aria-label="Events"`, `li data-event`, value rows with `data-field`) | — | `SentResult` |
| Send error | error box `role="alert"`, `data-role="send-error"` | above the pinned area | — |
| Pinned area | pinned bottom action area (6.6) with `SendButton` (`data-action="send"`) primary 48 | bottom edge 16 above the inset (y 762) | label per surface; "Approving" / "Sending" in the loading state |

`SelectField`: the text-field shape (56, radius 14, `surface.control`, inset 16, label 8 above) over a native
`<select>` (opacity 0 overlay keeps the platform picker); trailing chevron-down 16 `text.tertiary` at right inset 16;
states as 6.21. Scroll pad: 48 + 16 + 16 + 34. No tab bar. Keyboard: the pinned area rides above the keyboard
(section 4.3).

**Content.** `WalletProvider`, `processSidRate()`, the per-surface hooks of `surfaces/useSurface.ts` (`ModuleSend`,
`useWebDataCaps`), `useKernelState()`; every builder, hook, label and `data-role` of the surfaces stays.

**States.**

| State | What is shown where |
|---|---|
| Not connected | the empty state in place of the region |
| Kernel unavailable (read unavailable) | info box at the top of the region with the reason |
| Building | fields only |
| Build error | helper line + primary disabled |
| Approving, sending | primary loading |
| Sent | result card above the pinned area; the page scrolls it into view |
| Send error | error box |
| Disabled | primary disabled while no transaction is built, blocked or sending |

**Interactions.** Back: `history.back()` with same-origin history, else replace to `/wallet/?screen=discover`. Chips
navigate (Next `Link`, hard load); the chip row keeps its scroll-into-view on focus. Focus on load: the h1
(`tabIndex=-1`).

**Acceptance.**
1. `/surfaces/exchange`: 88 header, Back at x 16–60, h1 "Exchange" centred.
2. Chip row y 100–132 with six chips, Exchange selected, no chip leading back to the wallet; the row scrolls sideways inside itself only.
3. Not connected: disc 80, "Connect a wallet to use Exchange" and "Go to wallet".
4. Connected: segmented control 36 at the region top; fields 56 tall, 16 apart.
5. The primary's bottom edge at y 762, disabled until a transaction builds.
6. After a send the result card shows a hash row with copy and external icons.
7. No control under 44; no horizontal page scroll at 320.

## Exchange

**Purpose.** Open, close and cancel positions and move collateral on the perps venue.

**Layout.** Segmented control "Exchange action" over `ACTIONS` (open, close, cancel, deposit, withdraw). Open:
"Market id", "Side" (segmented control), "Collateral asset" (`SelectField`, `aria-label="Collateral asset"`),
"Collateral amount ({symbol})", "Leverage (x)". Deposit and withdraw: "Amount ({symbol})". Collateral status footnote
`role="status"` `data-role="collateral-status"`. Approve-step info box. Pinned "Send to the perps venue".

**Content.** As the shared frame; amounts tabular.

**States.** As the shared frame; the render-check states connected, filled, validation, read unavailable, and close,
cancel, deposit and withdraw filled stay reachable.

**Interactions.** As the shared frame; the segmented control switches the field set.

**Acceptance.**
1. Pinned "Send to the perps venue" disabled until the open form builds a transaction.
2. "Collateral asset" opens the platform picker.

## Bridge

**Purpose.** Bridge an asset out to another chain.

**Layout.** Fields "Destination chain id", "Asset address", "Asset decimals", "Amount", "Recipient"
(`inputmode="numeric"` for the ids and decimals, `inputmode="decimal"` for the amount); pinned "Bridge out".

**Content, States, Interactions.** As the shared frame.

**Acceptance.**
1. Five fields 56 tall, 16 apart; pinned "Bridge out".

## Launchpad

**Purpose.** Create, buy, sell and claim on the launchpad.

**Layout.** Segmented control "Launchpad action"; fields "Fee NFT id", "Pool address", "Deadline (minutes)"; create:
"Name", "Symbol", "Fee strategy" (`SelectField`); approve-step info box; pinned "Send to the launchpad". A created
market shows a facts card (`data-role="created-market"`) with the market address in rows and a copy icon.

**Content, Interactions.** As the shared frame.

**States.** As the shared frame; sell, create and claim filled stay reachable.

**Acceptance.**
1. Create shows "Fee strategy" as a select field; a created market shows its card with copy.

## Fees

**Purpose.** Choose the fee path and read the sponsored quote and the LayerX fees.

**Layout.** `FeeChoice` (`section aria-label="Fee choice"`):

| Region | Component (brief section) | Size | Content |
|---|---|---|---|
| Chain gas | eyebrow "Chain gas"; grouped list card of radio rows (6.18) with subs, `role="radiogroup" aria-label="Fee path"` | 72 each | title `data-role="label"`; sub "{denomination} · {path}" (`data-role="denomination"`, `path`); trailing gas row-sub-strong (`data-role="gas"`, `fee-denom`) |
| Blocked path | disabled radio row | 72 | sub `data-role="fee-blocked"` in `status.danger` |
| Sponsored quote | `section aria-label="SID sponsored quote"`: text field "Maximum SID"; facts card rows phase, construction, SID, maximum, PAX, digest (`data-role` kept); error box `data-role="sponsored-reason"`; secondary "Cancel" (`data-action="sponsored-cancel"`); hash row (section 9.8, `data-role="sponsored-hash"`) | — | — |
| LayerX fees | eyebrow "LayerX fees"; value rows per leg (`ul aria-label="LayerX fee per leg"`) or footnote "none" (`data-role="layerx-none"`) | 56 | — |

`FeeChoice` appears with the same look inside Exchange, Bridge, Launchpad, Web data and Inference.

**Content, Interactions.** As the shared frame; one radio selected per group.

**States.** Blocked path: disabled with its reason; sponsored error: error box.

**Acceptance.**
1. Fee paths are radio rows of 72 in one card; a blocked path shows its reason in `status.danger`.

## Web data

**Purpose.** Search and refund web-data requests against the 402 draw caps.

**Layout.** Segmented control "Web data action"; group "402 draws" (`aria-label="402 draws"`) of value rows for the
caps (`data-role` caps-observation, caps-height, caps-state-root, caps-principal, caps-expiry, caps-account,
budget-cap, draw-cap, allowance-cap); footnotes `role="status"` for budgets-unavailable and caps-discovery; empty
footnote `caps-empty`; history rows `caps-history`; fields "Request id", "Callback gas"; value row "call value"
(`data-role="call-value"`).

**Content, Interactions.** As the shared frame.

**States.** As the shared frame; search filled and refund filled stay reachable.

**Acceptance.**
1. The caps read as value rows of 56 in one card; no caps → the `caps-empty` footnote.

## Inference

**Purpose.** Fund an inference ask and read asks and peer earnings.

**Layout.** Form `aria-label="Fund an ask"`: "Settlement wallet address", "Price cap per thousand tokens (PAX)",
"Total cap (PAX)"; pinned "Fund ask"; group "Asks" (`section aria-label="Inference asks"`) of rows 72 (room, caps);
group "Peer earnings" (`aria-label="Peer earnings"`) of value rows; status footnotes `role="status"`; error box
`role="alert"`.

**Content, Interactions.** As the shared frame.

**States.** As the shared frame.

**Acceptance.**
1. Three fields, pinned "Fund ask"; asks as rows of 72 in one card.

## Part C — Security section

## Security

**Purpose.** Lock, PIN, passkey, idle time, secret export and removal, by custody mode. Page title "Security and
privacy".

**Layout — self-custody (`mode === 'local'`).**

| Group | Row (brief section), height | Function |
|---|---|---|
| 1 | toggle row with a sub (6.17) 72 "Passkey", sub "Unlock and confirm with a passkey"; shown when the device supports passkeys; value `localState.hasPasskey` | on: proof prompt (PIN) → `addLocalPasskey(proof)`; off: proof prompt (PIN or passkey) → `removeLocalPasskey(proof)` |
| 1 | navigation row (6.15) 56 "Change PIN" | → `security/pin` → `changeLocalPin(proof, nextPin)` |
| 1 | navigation row 56 "Auto-lock", value "{n} minutes" ("1 minute" for 1) from `localIdleMinutes` | → `security/auto-lock` → `setLocalIdleMinutes(m)` |
| 2 | `ListRow` kind `action` 56 "Lock now", icon lock 20 | `lockLocal()` |
| 3 | navigation row 56 "Show recovery phrase" (only `localState.kind === 'phrase'`) | → proof prompt → `security/phrase`, `showLocalPhrase(proof, view)` |
| 3 | navigation row 56 "Show private key" (only `localState.kind === 'single-key'`) | → proof prompt → `security/key`, `showLocalKey(proof, view)` |
| 4 (last) | destructive row (6.20) 56 "Remove wallet" | → Remove wallet sheet, `removeLocalWallet(proof)` |

**Layout — managed custody (`mode === 'embedded'`).**

| Group | Row, height | Function |
|---|---|---|
| 1 | value row (6.16) 56 "Signed in as" → `identity.email` (`t.settings.signedInAs`), end ellipsis | — |
| 2 | toggle row with a sub 72 "Device lock", sub "Ask for a PIN on this device"; value `embeddedLock !== null` | on → `security/device-lock` → `setEmbeddedLock(pin)`; off → proof prompt, PIN only (existing PIN entry, see "Proof prompt use") → `removeEmbeddedLock({kind: 'pin', pin})`, then the six-digit marker is cleared |
| 2 | `ListRow` kind `action` 56 "Lock now" (only when `embeddedLock` is set) | `lockEmbedded()` |
| footnote under group 2 | grouped list card footnote | wording slot `security.managed-note`: the sign-in provider keeps the keys of a managed wallet; there is no phrase or key to show |

**Layout — browser wallet (`mode === 'injected'`).** One info box (6.41) 16 below the band, wording slot
`security.browser-note`: "Your browser wallet manages locking and keys."; no rows.

Groups 24 apart, first 16 below the band. Fixed: band. Scrolls: groups. No pinned area. Keyboard: none.

**Content.** `useWallet()`: `mode`, `localState {hasWallet, address, kind, hasPasskey, locked, waitSeconds}`,
`localIdleMinutes`, `embeddedLock`, `identity`, `busy`, `error`. The Settings root row value: self-custody "PIN";
managed custody "Device lock on" / "Off"; browser wallet none.

**States.**

| State | What is shown where |
|---|---|
| Busy (`busy`) | the toggling row's switch replaced by spinner 20; other rows `aria-disabled` |
| Passkey added or removed | toast `toast.passkey-added` / `toast.passkey-removed`; the session locks (the function calls `session.lock()`), the lock screen covers within 300 ms; after unlock this page shows again |
| Proof refused (`PIN_REFUSED`) | proof prompt PIN field error (shake + error line, section 9.1) |
| Waiting (`PIN_WAITING`) | proof prompt keypad disabled; the `PinField` lockout line in `status.danger` "Try again in m:ss" (h:mm:ss from one hour) counting down `localState.waitSeconds` |
| Passkey missing (`PASSKEY_MISSING`) or cancelled | proof prompt returns to its PIN state with a footnote |
| Device storage unavailable (`WalletUnavailableError`) | error box at the page top |
| Not ready on setting the lock (`WalletNotReadyError`) | toggle returns off + error box |
| Device lock on (after Device lock) | toast `toast.device-lock-on`; toggle on; "Lock now" appears |

PIN wait ladder (from the vault, `pinWaitSeconds`): the 5th wrong PIN starts a 30 s wait, the 6th 60 s, the 7th
5 min, the 8th 15 min, the 9th and every later one 1 h; a right PIN resets the count. The view shows the remaining
seconds it receives and never computes a wait itself.

**Interactions.** Toggle rows toggle on the whole row and open the proof prompt (or the Device lock page) first; the
switch shows the new value only after success. Names: "Passkey", "Change PIN", "Auto-lock, {n} minutes", "Lock now",
"Device lock", "Show recovery phrase", "Show private key", "Remove wallet".

**Acceptance.**
1. Self-custody: Passkey (72), Change PIN and Auto-lock "5 minutes" in one card; Lock now alone; the phrase or key row; Remove wallet last in `status.danger`.
2. Managed custody: "Signed in as" with the email; the Device lock toggle; no phrase, key or PIN rows; no other destructive row.
3. Browser wallet: only the info box.
4. The Passkey toggle opens the proof prompt bottom sheet over the page sheet; the switch flips only after success.
5. Turning Device lock off opens the proof prompt with the existing PIN entry (6 cells with the marker, the single field with "Done" without it) and no passkey button; success clears the marker.
6. Five wrong PINs disable the keypad with "Try again in 0:30" counting in `status.danger`; the next wrong PIN after the wait shows 1:00.

## Change PIN

**Purpose.** Replace the self-custody PIN.

**Layout.** Placement of section 9.1 inside the sheet: title title-2 40 below the band; sub callout 8 below; PIN
field 32 below; keypad (6.59) with its bottom 16 above the bottom inset.

| Step | Title | Field | Function |
|---|---|---|---|
| 1 Current | "Enter current PIN" | the existing PIN entry (see "Proof prompt use"): six-digit marker present → PIN field of 6 cells (6.60), submit on the 6th digit, biometric key = passkey when `hasPasskey`; marker absent → `PinField` single-field variant (6 to 12 digits) with the "Done" keypad, passkey as a text button "Use passkey" under the field when `hasPasskey` | proof `{kind: 'pin', pin}` or `{kind: 'passkey'}`; checked by step 3's call |
| 2 New | "Choose a new PIN" | PIN field of 6 cells (6.60), 44 x 56, gap 8, centred | on the 6th digit `isValidPin`; refused → error line "Use 6 digits, not all the same and not a sequence" |
| 3 Confirm | "Confirm new PIN" | PIN field of 6 cells | mismatch → error and an empty confirm step (section 9.1); match → `changeLocalPin(proof, nextPin)` |

A new PIN has exactly 6 digits. No pinned button: steps 2 and 3 submit on the 6th digit; step 1 submits on the 6th digit with the marker and on "Done" without it. Keypad
keys (W − 48)/3 x 54 (109 x 54 at 375), gap 8, radius 12. Fixed: band, field and keypad (no scroll). Keyboard: no
system keyboard (section 4.3).

**Content.** Digits drawn as dots; the error lines are wording slots in the wallet's copy.

**States.**

| State | What is shown where |
|---|---|
| Invalid new PIN (for example 111111, 123456) | error line under the field; stays on step 2 |
| Mismatch | error + empty confirm step |
| Busy | keypad disabled while `changeLocalPin` runs |
| Success | the six-digit marker is written; toast `toast.pin-changed`; pop to Security; the session locks (lock screen) |
| `PIN_REFUSED` | back to step 1 with the field error |
| `PIN_WAITING` | step 1 with the keypad disabled and the lockout line counting (ladder in Security) |

**Interactions.** Back on steps 2 and 3 returns one step; back on step 1 pops. A long press on delete clears.
Field name "PIN, {n} of 6 digits" on steps 2 and 3 and on step 1 with the marker; "Current PIN" on step 1 without it.

**Acceptance.**
1. Steps 2 and 3 show 6 cells of 44 x 56 with 8 gaps, centred; keypad keys 109 x 54 at 375.
2. Step 1 with the marker shows 6 cells and submits on the 6th digit; without the marker it shows the single field, accepts up to 12 digits, and "Done" (bottom-left) is disabled below 6 digits, with delete bottom-right.
3. "123456" as a new PIN shows the error line and stays on step 2.
4. A mismatch empties the confirm step with an error.
5. Success calls `changeLocalPin` once, shows the toast, pops to Security and locks.
6. `PIN_WAITING` disables the keypad with the counting line.
7. After success the six-digit marker is present (case: a PIN set before this design is entered through the single field, then changed; the next entry shows 6 cells).

## Auto-lock

**Purpose.** Choose how long the wallet stays unlocked without use (section 9.3).

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | page sheet header, sheet pushed | 56 | "Auto-lock" |
| Choices | grouped list card of tick rows (6.19), `role="radiogroup"` named "Auto-lock" | 4 x 56, 16 below the band | "1 minute", "5 minutes", "15 minutes", "30 minutes" (`IdleMinutes`); tick on `localIdleMinutes` |
| Footnote | grouped list card footnote | 8 below | "Locks after this long without use" |

**Content.** `setLocalIdleMinutes(m)` on tap; default 5.

**States.** Selected: the tick moves at once; toast `toast.saved`. Busy: rows `aria-disabled`.

**Interactions.** Tap selects; rows `role="radio"` with `aria-checked`.

**Acceptance.**
1. Four tick rows; tapping "15 minutes" moves the tick, calls `setLocalIdleMinutes(15)` and shows the toast.
2. A cold load of `?screen=settings&page=security/auto-lock` builds accounts → Settings → Security → Auto-lock.

## Device lock

**Purpose.** Set a PIN that locks the managed-custody wallet on this device.

**Layout.** The set-PIN steps of section 9.1, placed as in Change PIN: step 1 "Choose a PIN", step 2 "Confirm PIN";
PIN field of 6 cells (44 x 56, gap 8); keypad. No pinned button.

**Content.** On the 6th digit of step 1 `isValidPin`; on a match `setEmbeddedLock(pin)`.

**States.**

| State | What is shown where |
|---|---|
| Invalid PIN | error line, stays on step 1 |
| Mismatch | error + empty confirm step |
| Success | the six-digit marker is written; toast `toast.device-lock-on`; pop to Security with the toggle on |
| `EMBEDDED_LOCK_EXISTS` | pop to Security with the toggle on (state read again) |
| Other errors | error box (6.41) on the confirm step |

**Interactions.** Back on step 2 returns to step 1; back on step 1 pops with the toggle off.

**Acceptance.**
1. Two steps of 6 cells; success writes the six-digit marker and returns to Security with "Device lock" on and "Lock now" shown.

## Proof prompt use (Parts C and D)

The proof prompt (section 9.2) is the bottom sheet over the page sheet (z 70), history `state = {overlay: "proof"}`.

| Item | Rule |
|---|---|
| Method order | passkey first when `localState.hasPasskey`: primary "Confirm with passkey", text button "Use PIN"; otherwise the PIN entry directly |
| Existing PIN entry, marker present | the device records a non-secret marker, outside the vault, that its PIN has six digits; with it present: PIN field of 6 cells (6.60), 44 x 56, gap 8, automatic submit on the 6th digit; keypad bottom row biometric (passkey where available) / 0 / delete |
| Existing PIN entry, marker absent | `PinField` single-field variant: one field 56 tall, radius 14, `surface.control`, dots 14 with gap 16, 6 to 12 digits; keypad bottom row "Done" (text key, keypad-digit size, `action.text`, bottom-left, enabled from 6 digits) / 0 / delete (bottom-right, a long press clears); a passkey proof, where available, is a text button (6.4) "Use passkey" 16 under the field; the 6-cell field is never shown without the marker |
| Marker | written when a PIN is set or changed through Change PIN or Device lock; cleared when the wallet or the device lock is removed |
| Failures | a wrong PIN counts as a failure in both variants alike; the same `PinField` lockout line and wait ladder (Security) |
| Used by | this prompt, Change PIN step 1, turning the device lock off |
| Device lock off | PIN only: no passkey button |
| Reason line | wording slots `proof.<action>`: "to add a passkey", "to remove the passkey", "to show your recovery phrase", "to show your private key", "to remove this wallet", "to turn off device lock" |
| Result | the prompt resolves a `VaultProof`; the caller runs the function; errors return into the prompt (Security states) |
| Dismiss | drag, X, Escape; the caller's state does not change |

## Part D — Show phrase, show key, remove wallet

## Show recovery phrase

**Purpose.** Read the self-custody recovery phrase (section 9.16).

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | page sheet header, sheet pushed | 56 | "Recovery phrase" |
| Warning | warning box (6.41) | W − 32, 16 below the band (y 126) | wording slot `security.never-share` (title + callout) |
| Phrase | phrase word grid, read-only (section 9.4 layout) | 2 columns, gap 8, inset 16; cells 44 tall, radius 12; index micro, word body 17; 16 below the warning | 12 or 24 words |
| Cover | over the grid | blur 12 + `overlay.glass` + eye icon 24 + "Tap to reveal" body-strong, centred | until tapped |
| Copy | secondary button (6.2) 48 block | 16 below the grid | "Copy" |
| Pinned area | pinned bottom action area (6.6) | primary 48, y 714–762 | "Done" → pops to the page that opened it |

Fixed: band, pinned area. Scrolls: warning, grid, copy. Keyboard: none.

**Content.** `showLocalPhrase(proof, view)`: the words live only inside `view`; the page's `view` callback places
them in component state, cleared on hide, on unmount and 60 s after reveal. The phrase never enters the URL, logs or
any query cache. "Copy" writes the phrase to the clipboard and clears it after 60 s where
`navigator.clipboard.writeText('')` is allowed.

**States.**

| State | What is shown where |
|---|---|
| Covered (default) | the cover over the grid; "Copy" disabled |
| Revealed | reveal transition (300 ms, section 5.5); "Copy" enabled |
| Auto-hidden after 60 s | the cover returns; "Copy" disabled |
| `PHRASE_UNAVAILABLE` | error box, no grid |
| `SESSION_LOCKED` | the lock screen covers; after unlock the page pops to Security, the phrase is not kept |
| Copied | toast `toast.copied-secret` |
| Direct URL load without a proof | the proof prompt opens over Security; cancel replaces the URL with `page=security` |

**Interactions.** Tap the cover reveals (`button aria-label="Reveal recovery phrase"`); revealed words read "Word
{n}, {word}". Leaving (back, "Done", sheet dismiss, `visibilitychange` to hidden) clears the state; returning asks
for proof again.

**Acceptance.**
1. The row asks for proof first; then the warning box at y 126 and a 2-column grid under the blur with "Tap to reveal".
2. A tap reveals in 300 ms; after 60 s the cover returns (case with fake timers).
3. Back and return shows the proof prompt again; nothing is cached (case: state cleared on unmount).
4. A single-key wallet has no phrase row.

## Show private key

**Purpose.** Read the self-custody private key (section 9.16).

**Layout.** As Show recovery phrase, with header "Private key" and, in place of the grid, the key card: `surface.base`
well, radius 14, padding 16, body 15 tabular, `word-break: break-all`, 16 below the warning; the same cover, "Copy"
secondary button and pinned "Done".

**Content.** `showLocalKey(proof, view)`, under the same rules as the phrase (state only, cleared on hide, unmount
and after 60 s; never in the URL, logs or cache; clipboard cleared after 60 s where allowed).

**States.** As Show recovery phrase, with `KEY_UNAVAILABLE` in place of `PHRASE_UNAVAILABLE`.

**Interactions.** Cover `button aria-label="Reveal private key"`; copy control of section 9.8 (tick 1500 ms); leaving
clears the state.

**Acceptance.**
1. A single key card shows in place of the grid; never both.
2. Covered by default; reveal, auto-hide after 60 s and proof on return as for the phrase.

## Remove wallet

**Purpose.** Delete the self-custody vault from this device (sections 7.5 and 9.17).

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Grabber and header | bottom sheet header and grabber (6.51) | 24 + 56 | no title in the header |
| Disc | tinted icon disc (6.35), danger | 56, trash glyph 32, centred | — |
| Title | title-3, centred | 24 below the disc | "Remove {name}?" (wording slot) |
| Callout | callout `text.secondary`, centred, max W − 64 | 8 below | account name + address in rows; phrase wallet: "Only your recovery phrase can restore it"; single-key: "Only your private key can restore it" |
| Checkbox row | checkbox (6.32) + label body | row 44, 24 below | "I have my recovery phrase" (phrase) / "I have my private key" (single-key) |
| Pair | button pair, destructive (6.5) | 48, gap 12, 24 below; bottom 16 above the bottom inset | "Cancel" secondary / "Remove" destructive (6.3) |

Detent: content height (section 4.1). Fixed: the whole sheet. Keyboard: none.

**Content.** Remove → proof prompt "to remove this wallet" → `removeLocalWallet(proof)` (removes the vault and the
idle setting, signs out) → the six-digit marker is cleared → `resetStorageForLifecycle('logout')` → toast `toast.wallet-removed` → the sheet stack
closes; with no wallet left the shell shows the signed-out welcome; when another account remains, the accounts sheet
root shows.

**States.**

| State | What is shown where |
|---|---|
| Unchecked | "Remove" disabled |
| Checked | "Remove" enabled |
| Proof refused or waiting | inside the proof prompt |
| Busy | "Remove" loading |
| Remove failed (`VAULT_REFUSED` or other) | the prompt closes; error box (6.41) in this sheet above the pair |

**Interactions.** Drag, scrim and Escape act as Cancel; the checkbox row toggles on the whole row; focus on open:
"Cancel". Names: "Cancel", "Remove", the checkbox label.

**Acceptance.**
1. The sheet shows disc 56, title, callout, checkbox and a Cancel / Remove pair with gap 12, pair bottom at y 762.
2. "Remove" is disabled until the checkbox is on.
3. After proof `removeLocalWallet` is called once and the six-digit marker is cleared; the signed-out welcome shows.
4. A refusal shows the error box above the pair.

## Parts

| Part | Views | What a task that builds this part must deliver |
|---|---|---|
| A | Sheet host and stack, Accounts sheet, Account details, Settings root, Settings search, Preferences (Currency, Language), Appearance, Network and RPC (Custom RPC), Advanced, Notifications, About, Contacts row and host, Account, History, Plan | the accounts sheet pages and the Settings pages registered as `pages` of `settings`; the Settings root with search and its index; every Settings page above with its current functions kept; the account pages in the pushed frame; tests for root groups, each page, search (prefix, mode filter, no results, Cancel), the accounts sheet (copy, pencil push, gear URL, add hidden when `hasLocalWallet`); render-check steps opening Settings through `header button[aria-label="Accounts"]` then `button[aria-label="Settings"]`, a "settings search" step ("noti" → "Notifications") and a "settings security" step |
| B | Surface pages shared frame, Exchange, Bridge, Launchpad, Fees, Web data, Inference | the shared frame (header, chip row, sub line, empty state, pinned send, result card) and the layout of the six surfaces with every builder, hook, label and `data-role` kept; tests for Back present, no chip back to the wallet, current chip `aria-current="page"`; render-check part `header` and the Back selector in each surface entry |
| C | Security, Change PIN, Auto-lock, Device lock, proof prompt use | the Security page per custody mode, the three child pages and the proof hook (`useProof`, returning a `VaultProof` and mapping vault error codes to prompt states); tests for rows per mode (phrase, single-key, managed with and without lock, browser wallet), passkey toggle with a PIN proof, `setLocalIdleMinutes(15)`, Lock now, invalid new PINs, mismatch, `changeLocalPin`, `PIN_WAITING`; a render-check step for Auto-lock when the fixture has a self-custody wallet |
| D | Show recovery phrase, Show private key, Remove wallet | the reveal page for both kinds with the read-only phrase grid, and the Remove wallet sheet; tests for covered default, reveal, 60 s auto-hide, state cleared on unmount, phrase row hidden for single-key, Remove disabled until checked, proof then one `removeLocalWallet` call, error on refusal; no render-check step shows a secret |

## Preconditions

- The shell's route registration and host: the `accounts` page sheet with the gear, `registerShellRoute` with `pages` for `settings`, the URL rules of section 5.6 and `?screen=contacts` replacing to `?screen=settings&page=contacts`.
- The shell's standalone `ShellHeader` `variant="pushed"` with `{title, trailing?, backTarget}` for `/account` and `/surfaces/<id>`.
- The kit: `ListGroup`, `ListRow` (kinds nav, value, toggle, radio, tick, destructive, `stacked`, `action`; sizes 72 and 80), `SelectField`, `DisclosureRow`, `SearchField`, `SheetHeader`, `PinnedActions`, `Notice`, `FactsCard`, `Avatar`, `AccountRow`, `IconDisc`, `Checkbox`, `ButtonPair`, `Button` danger and text variants, `Toast`, `Dialog`, `EmptyState`, `Skeleton`, `Spinner`, `SegmentedControl`, `Chip`, `TextField`.
- The security primitives: `PinField` (6 cells, the single-field variant for 6 to 12 digits, the lockout line taking the wait in seconds), `Keypad` (with the "Done" bottom row: Done / 0 / delete), `ProofPrompt` and `LockScreen` of sections 9.1 and 9.2; this group uses them and does not change them.
- The six-digit marker's read and write functions, exported by the lock screen task; this group calls them and does not store the marker itself.
- The read-only phrase grid of section 9.4 (`PhraseGrid` read-only mode), shared with onboarding.
- The add-or-connect entry: the accounts sheet's pinned "Add or connect wallet", the page `?screen=accounts&page=add` and its option list (section 9.14) are delivered with part C of `views-first.md`. Part A delivers the accounts sheet without the pinned area (state "Add hidden") and does not register the page `add`.
- The wallet provider's replace path for a wallet imported from a key, delivered before Part C is built; Part C does not change the provider's vault logic.
- The contacts pages at `page=contacts` and `contacts/<…>` (`views-discover-names-contacts.md`).

## Slots for the wallet's own assets and wording

| Slot | Size | What fills it |
|---|---|---|
| `account-avatar-art` | 40 (accounts row, profile row), 64 (account details) | the wallet's own account artwork from `getAvatarPath(address)` |
| Selected account mark | tick 20 `action.text` | the wallet's tick glyph (no fill change on the card) |
| Profile identity | row 80 | account name + address in rows + custody word |
| Settings row icons | 20 | `SvgIcon` set: sliders, palette, bell, shield, network, people, code, info; copy, globe, external, lock, trash, eye in the other views |
| `wordmark` | 24 tall | the wallet's wordmark on About |
| Remove-wallet disc | disc 56, glyph 32 | danger tinted disc with the wallet's trash glyph |
| Signed-out and not-connected discs | disc 80, glyph 40 | accent disc with the wallet's account glyph (account pages) or wallet glyph (surfaces) |
| Settings rows | 56 | the rows of this file only: no further rows for accounts management, connected apps, help or invitations |
| About links | — | none |
| Preferences rows | 56 | Currency, Language |
| Security rows | 56 / 72 | Passkey, Change PIN, Auto-lock, Lock now, Show recovery phrase or Show private key, Remove wallet (self-custody); Signed in as, Device lock, Lock now (managed custody) |
| Wording | — | the wallet's copy: `security.*`, `proof.*`, `toast.*` (`address-copied`, `saved`, `network-switched`, `passkey-added`, `passkey-removed`, `pin-changed`, `device-lock-on`, `copied-secret`, `wallet-removed`), `empty.settings-search.*`, `error.sign-out.body`, `account.error.message`, `settings.search.placeholder` |
