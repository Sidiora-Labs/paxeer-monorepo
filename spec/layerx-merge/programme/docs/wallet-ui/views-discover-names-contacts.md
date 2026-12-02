# Wallet phone interface — discover, names and contacts

This file specifies ten views of the wallet's phone layout: the Discover tab root, its search state, the token
rankings page, the Names main page, the name registration progress and result, the name detail page, the Names
bottom sheets, the Contacts list, the contact add and edit form, and the delete-contact confirmation. It is read
together with `design-brief.md`; "section n" means a section of that brief, and its names are used for
components, colour roles, type styles and motion. All numbers are points at W = 375, H = 812 (top inset 44,
bottom inset 34) unless a formula in W is given. Paths are relative to `apps/wallet`. Kit components that this
group uses beyond the catalogue are named by their kit name: `RankMedal`, `FieldStatus`, `SectionHeader`,
`Badge`, and the row trailing slot (row cards accept a trailing `IconButton` before the chevron).

## Addresses

| View | Kind of surface | Address | Reached from | Left by |
|---|---|---|---|---|
| Discover | tab root, header "Root with search" (section 5.2) | `?screen=discover` (tab switch: replaceState; no other URL key) | tab bar Discover | tab bar (replace) |
| Discover search state | in-place state of the tab root (section 5.2 search state, 7.8) | URL unchanged; history entry `{overlay:"discover-search"}` | focus on the header search field | "Cancel", Escape, history back, a result tap |
| Token rankings | pushed page in the Discover stack | `?screen=discover-tokens` (pushState; cold link parent `discover`) | "See all" under Trending tokens; chip "Tokens" | back chevron, edge swipe from x < 20, history back |
| Names main (Register / My Names) | pushed page in the Discover stack | `?screen=pns` (pushState; cold link parent `discover`) | Discover: apps row "PNS", chip "Names", featured card, Names search result | back chevron → Discover root (cold link: replace to `?screen=discover`) |
| Names registration progress, success, failure | pushed page frame of the same route | `?screen=pns&page=register` | Confirm in the Confirm registration sheet; "Resume" | "Done" → leaves Names to Discover; back only on success or failure |
| Name detail | pushed page frame of the same route | `?screen=pns&page=name/<label>` (pushState) | a row of My Names; "View domain details"; the primary-name row | back chevron |
| Names sheets (confirm registration, renew, set website, transfer and its confirmation) | bottom sheets | URL unchanged; `{overlay:"pns-confirm"}`, `{overlay:"pns-renew"}`, `{overlay:"pns-website"}`, `{overlay:"pns-transfer"}` | buttons on Names main and Name detail | "Cancel", drag, scrim, Escape, history back |
| Contacts list | page-sheet page pushed in the Settings page sheet | `?screen=settings&page=contacts` (pushState); legacy `?screen=contacts` replaces to it | Settings row "Contacts"; legacy address | back chevron → Settings root; drag on the band or X on the Settings root closes the whole sheet |
| Contact add / edit | page-sheet page | `?screen=settings&page=contacts/new`, `?screen=settings&page=contacts/edit/<id>` (pushState) | "+" (Add Contact); empty-state button; a contact row | back chevron (Discard / Keep editing when dirty) |
| Delete contact confirmation | bottom sheet over the page sheet | URL unchanged; `{overlay:"delete-contact"}` | "Delete Contact" row on the edit form | "Cancel", drag, scrim, Escape |

Routes: `discover-tokens` is a pushed page in the Discover stack that recovers to `discover`; the `pns` pushed page
accepts `page` with the values `register` and `name/<label>` (page regex of section 5.6). Both are registered
through the shell's route registration (`registerShellRoute` in a routes file under the view's own widget
directory, plus `SHELL_ROUTE_NAMES`, `ROUTE_KIND`, `ROUTE_PARENT` in `src/domains/shell/index.ts`); the shell code
does not change. The Settings sheet host renders the contacts pages for `page=contacts`, `contacts/new` and
`contacts/edit/<id>`. Hard loads leaving the shell: `/surfaces/<id>` for the six surfaces (Next `<Link>`); new
tabs for the launchpad site, the explorer and token trade pages.

## Discover

**Purpose.** Find the wallet's apps, see token rankings from the wallet's market data, and find a token, an app
or a .pax name.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Status area | header band (section 4) | y 0–44; transparent at scroll 0, `overlay.glass` + blur 20 once scrolled (150 ms fade) | — |
| Header row | header "Root with search" (5.2), placed by the shell | y 44–96; avatar 20 centred at x 28 (44 hit); `SearchField` header variant (6.22) x 56 → W − 56 (263 wide), 36 drawn / 44 hit, radius 10; trailing `IconButton` (6.7) glyph 20 centred at W − 28 | placeholder "Search apps, tokens, names" (slot `discover.search.placeholder`); trailing glyph explorer cube |
| Category chips | `Chip` row (6.26), leading icon 16 | top 108 (12 below the header); 32 drawn / 44 hit; gap 8; inset 16; horizontal scroll, no scrollbar | "Tokens" (chart icon), "Apps" (grid icon), "Names" (at-sign icon); navigation chips, none selected |
| Featured carousel | `Carousel` (6.54) of featured app cards and image slides | top 160 (20 below the chips); card 319 x 124 (W − 32 − 24), radius 16, `surface.card`, gap 8, peek 16, snap start | 5 app cards, then 2 image slides |
| Featured app card | own markup inside a carousel card | padding 16; app icon 48 radius 12 at (16, 16); title body-strong and category row-sub stacked 12 right of the icon; compact secondary pill "Open" (6.2 compact) 36 drawn / 44 hit, top-right at 16, centred on the icon; description callout, 2 lines, 12 below the icon | see Content |
| Image slide | own markup inside a carousel card | same size as the app card; image `object-fit: cover`, radius 16; no text; not focusable; fallback fill `surface.card` | banner images |
| Dot pager | `DotPager` (6.52) | 16 below the card: y 300–308; dots 8, gap 8, centred; `aria-hidden` | 7 dots |
| Section header "Trending tokens" | `SectionHeader` | top 332 (24 below the dots); 28 tall; title-3 left at 16; trailing text button (6.4) "See all" at right inset 16 (44 hit), baseline aligned | slots `discover.tokens.title`, `discover.tokens.more` |
| Category filter | Filter pill (6.27) | top 372 (12 below the section header); 32 drawn / 44 hit; left 16 | selected category label + chevron-down 12 |
| Ranking rows | Ranking row (6.13) with `RankMedal` | first row top 416 (12 below the pill); 64 tall; no card; no separators; inset 16; 10 rows → y 416–1056 | ranks 1–10 of the selected category |
| Section header "Apps" | `SectionHeader` | 24 below the last row; no trailing control | "Apps" |
| Apps group | Grouped list card (6.14) of navigation rows 72 | 16 below the header; W − 32; rows 72; separators 1 in the page colour | 9 rows (see Content) |
| Disclaimer | footnote (14/18 `text.tertiary`) | 28 below the apps group; inset 16; centred | slot `discover.disclaimer`: "Market data from Paxeer pools. Prices are indicative." |
| Bottom pad | — | tab bar 52 + inset 34 + 24 | — |
| Tab bar | shell (5.1) | visible; Discover active | — |

`RankMedal` (inside the 24 rank column): ranks 1–3 draw a disc 22 centred in the column with the numeral 13/600
(badge style): rank 1 `--color-status-warning-muted` fill / `status.warning` numeral; rank 2 `surface.control` /
`text.primary`; rank 3 `action.primary-muted` / `action.text`. Ranks 4 and above draw the plain numeral
row-sub-strong `text.secondary`.

- Fixed: status area, header row, tab bar. Everything from the chips down scrolls under the header and the tab bar.
- No pinned action area. Safe areas: the header covers the top inset; the bottom pad clears the tab bar and inset.
- Keyboard: only in the search state.

**Content.**

| Element | Shows | Format and truncation |
|---|---|---|
| Featured card 1 "Launchpad" | the launchpad logo artwork, title "Launchpad", category "Launch and trade tokens", "Open" | title body-strong 1 line, end ellipsis; description callout 2 lines max, end ellipsis |
| Featured card 2 "Exchange" | surface icon (`IconDisc` 48 radius 12 slot), label and description of the `exchange` entry of `SURFACE_ROUTES` (`src/surfaces/routes.ts`) | as card 1 |
| Featured card 3 "Bridge" | `SURFACE_ROUTES` entry `bridge` | as card 1 |
| Featured card 4 "PaxScan" | the explorer logo artwork, "Explorer for the Paxeer network" | as card 1 |
| Featured card 5 "Paxeer Name Service" | the names logo artwork, ".pax names on Paxeer Network" | as card 1; the card title never contains the text "PNS" (the apps row owns that text) |
| Image slides 6–7 | the two banner images, alts "Paxeer Banner 1", "Paxeer Banner 2" | `object-fit: cover`, radius 16, no text over them |
| Category filter label | the selected ranking category: Trending (`trending`, flame icon), Breakout (`breakout`, zap), New (`new`, sparkles), Volume (`top_volume`, bar chart), Movers (`movers`, trending-up) | default Trending; held in component state (not the URL) and shared with the rankings page through the module store of `useDiscoverTokens` |
| Ranking row | rank; logo 40 (`token-logo`; on load error the default icon `/wallet/default_icon.webp`); name; symbol; price; 24 h change; market cap | name body-strong, 1 line, end ellipsis; sub: market cap compact fiat "$1.2M" (section 8), or the symbol when the market cap is 0; price: `formatPrice` full significant digits, never truncates; change: percent, 2 decimals, sign always, U+2212 for minus, colour by sign (section 8); a row without a 24 h change shows "—" in `text.tertiary` |
| Apps rows | icon 40 (artwork or `IconDisc` 40 accent with the surface glyph), title body-strong, sub row-sub (description); trailing external-link glyph 16 `text.tertiary` on rows that leave the shell, chevron 16 on "PNS" | sub 1 line, end ellipsis |
| Apps row titles, in order | "Launchpad" (external), "PaxScan", "PNS", then the six `SURFACE_ROUTES` labels in their order (Exchange, Bridge, Launchpad trading surface, Fees, Web data, Inference) | the row "PNS" keeps exactly that text |

Token data: the views read rows from the single hook `useDiscoverTokens(category, limit)`, which returns
`{rows, status, updatedAt, refetch}` with rows `{key, rank, logoUrl, name, symbol, price, change24h, marketCap,
tokenAddress, poolAddress | null}`. A row comes from either source: the ranking source (`useRankingsQuery`) or the
explorer source (`useDiscoverListQuery`, `source: 'explorer'`). An explorer-source row has `poolAddress` null,
`change24h` null (change line "—") and rank = list index + 1. Discover shows the first 10 rows of a request for 20.

**States.**

| State | What is shown where |
|---|---|
| Loaded | 10 ranking rows; medals on ranks 1–3 |
| Loading (no rows yet) | 10 skeleton rows 64 (6.45, `overlay.shimmer`): bar 16 x 12 in the rank column, circle 40, bars 120 x 12 and 72 x 12 left, bars 64 x 12 and 40 x 12 right-aligned |
| Refreshing with rows | rows stay; no spinner; refetch every 60 s, stale after 30 s |
| Empty (request ok, 0 rows) | Empty state (6.48) replaces the rows: disc 80 accent with chart glyph 40, title-3 "No tokens to show" (`empty.discover.tokens`), callout "Rankings appear when pools trade.", inline secondary button "Refresh" → `refetch()` |
| Category with 0 rows | the Empty state above with the title "No tokens in this list yet" |
| Failed, no cached rows | failed list (9.11): error box (6.41) W − 32, title "Could not load token rankings", trailing text button "Retry" → `refetch()` |
| Failed, cached rows | rows stay; error box with "Retry" above them; footnote "Last updated HH:MM" (query update time, 24 h clock of the locale) 8 below the last row |
| Offline (`navigator.onLine === false`) | as Failed with the body "You are offline" (`error.discover.offline`); "Retry" disabled until online, then the list refetches on its own |
| Image slide fails to load | the slide shows the `surface.card` fill only (no broken-image glyph) and stays in the pager |
| Category switch, not cached | rows show the skeleton until the new list arrives |
| Not signed in | Discover is not reachable (no tab bar on welcome) |

**Interactions.**

| Target | Action |
|---|---|
| Header avatar | opens the accounts page sheet (shell) |
| Header search field | enters the Discover search state |
| Header explorer button | `openExplorerPath('')` (`src/lib/security/navigation.ts`), new tab |
| Chip "Tokens" | push `?screen=discover-tokens` |
| Chip "Apps" | smooth scroll (300 ms) so the "Apps" section header sits 12 below the header band |
| Chip "Names" | push `?screen=pns`, field autofocus |
| Featured card or its "Open" pill | Launchpad: `openExternalUrl(<launchpad site constant>)`, new tab, noopener; Exchange, Bridge: Next `<Link href="/surfaces/<id>">` hard navigation; PaxScan: `openExplorerPath('')`; Names: push `?screen=pns` |
| Image slide | no action; not focusable |
| Carousel | horizontal swipe, snap per card; autoplay every 4500 ms, paused while touched, focused or hovered, off under reduced motion; after the last slide it returns to the first |
| Category filter pill | opens a Popover menu (6.57) under the pill, history `{overlay:"discover-category"}`: 5 rows 52, label 17/600, trailing icon 20 (flame, zap, sparkles, bar chart, trending-up); the selected row shows a trailing tick 20 `action.text`; a choice closes the menu and switches the category |
| Ranking row (ranking source) | shell `openTrade(poolAddress)`: the token's trade page in a new tab |
| Ranking row (explorer source) | `openExplorerPath('/token/<tokenAddress>')`, new tab |
| "See all" | push `?screen=discover-tokens` with the current category |
| Apps rows | same targets as the featured cards; "PNS" pushes `?screen=pns` |
| Tab bar re-tap Discover | scroll to top (300 ms); a second tap closes the search state if open |
| Pull | no pull-to-refresh |

- Focus order: avatar → search field → explorer button → chips → carousel cards (each card one button: "Open
  Launchpad", …) → "See all" → category pill → ranking rows → apps rows → tab bar.
- Accessible names: avatar `aria-label="Accounts"`; explorer button `aria-label="Open explorer"`; ranking row
  `aria-label="<rank>. <name>, <symbol>, price <price>, <signed change> in 24 hours"`; the medal is decorative;
  carousel `role="region" aria-roledescription="carousel" aria-label="Featured apps"`, each card
  `aria-roledescription="slide" aria-label="<n> of 7"`; category pill `aria-haspopup="menu"`.

**Acceptance.**
1. Header row y 44–96 with the search field x 56–319, 36 tall.
2. Three chips at y 108, 32 drawn, labels Tokens, Apps, Names.
3. First carousel card x 16–335, y 160–284; the next card peeks 16 at the right.
4. Seven dots 8 at y 300–308.
5. "Trending tokens" title-3 with "See all" at right inset 16; the filter pill reads "Trending".
6. Ranking rows 64 tall, no card, no separators; ranks 1–3 show medals in their three colour roles.
7. Percent changes show 2 decimals with + or U+2212; an explorer-source row shows "—" and opens the explorer token page.
8. Case: ranking stub empty → Empty state with "Refresh"; ranking stub failing → error box with "Retry".
9. The apps group contains a row with text "PNS" that pushes the names page.
10. The disclaimer footnote ends the page; nothing scrolls sideways at 320.

## Discover search state

**Purpose.** Find an app, a ranked token or a .pax name from the Discover header.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header row | header search state (5.2) | field x 16 → W − 16 − 60 (299 wide), 36 tall; "Cancel" text button trailing; avatar and explorer button fade out in 200 ms | the query; clear 20 inside when text exists |
| Empty query: "Recent" | `SectionHeader` + `Chip` row (6.26) | header top 108; chips 32, 12 below; trailing muted text button "Clear" | up to 6 recent queries of this session, chips with a search glyph 16 |
| Empty query: "Trending tokens" | `SectionHeader` + 5 Ranking rows (6.13) | 24 below the recents (top 108 when there are none) | top 5 of `trending` |
| Typed query: result groups, in order Names, Apps, Tokens | search group: `SectionHeader` with a muted trailing text button "Show more" / "Show less"; result rows 64 (logo or icon 40, two lines, trailing slot), no separators | group header 28 + 12; 3 rows collapsed; 24 between groups | see Content |
| No results | one-line empty: row-sub-strong `text.secondary` centred in the free area above the keyboard | — | "No results for “<query>”" (`empty.discover.search`) |
| Keyboard | 4.3, 9.18 | tab bar hidden while open | return key `enterkeyhint="search"` |

- Fixed: header row. The results scroll under it. No pinned area. When the keyboard is dismissed, the tab bar returns.

**Content.**

| Group | Matches | Source | Row |
|---|---|---|---|
| Names | shown when `pnsConfigured()` and the query, lowercased with ".pax" removed, passes `isValidLabel` (`src/lib/pns.ts`) | `usePnsSearch(configuredPnsController(), label, REGISTRATION_DURATION_1Y)` (own 500 ms debounce) | 1 row: `Avatar` 40 initials, "<label>.pax" body-strong; sub status: spinner 16 + "Checking…" / "Available · <total> PAX" `status.success` / "Taken" `text.secondary` / "Search failed" `status.danger` |
| Apps | title and sub of the Discover apps list, case-insensitive substring | the Discover apps list | icon 40, title, sub; trailing external-link or chevron 16 |
| Tokens | name and symbol (substring), token or pool address (prefix, at least 4 characters after 0x), over every category already loaded; entering the search state prefetches `trending` with limit 50 | `useDiscoverTokens` and its query cache | Ranking row without the rank column: logo 40, name / symbol, price / change; a pool shown once |

- Debounce 250 ms for apps and tokens (7.8). Names text truncates with an end ellipsis; prices never truncate.
- Recent searches: kept in memory for the session only (no store), at most 6, newest first; added on a result
  tap or the return key.

**States.**

| State | What is shown where |
|---|---|
| Focused, empty, no recents | only "Trending tokens", 5 rows |
| Focused, empty, with recents | "Recent" chips, then "Trending tokens" |
| Typing (< 250 ms) | the previous results stay |
| Tokens loading | the Tokens group shows 2 skeleton rows 64 |
| Tokens read failed | Tokens group header with an error box "Could not load tokens" + "Retry" |
| Names: invalid label or name service not configured | Names group hidden |
| Names checking / available / taken / failed | the Names row sub as in Content |
| No results in any group | the one-line empty |
| Keyboard dismissed (scroll or return) | results stay; the field keeps the query and "Cancel"; tab bar returns |
| Offline | Tokens group shows the failed state; Names row "Search failed" |

**Interactions.**
- "Cancel", Escape, history back: clear the query, blur, restore the Discover root at its previous scrollTop.
- Recent chip: fills the query. "Clear": empties the recents.
- Names row: push `?screen=pns` with the label handed over as the initial query (held in shell memory for one
  push, not in the URL); the name field autofocuses.
- Apps row, token row: same targets as on the Discover root.
- "Show more" / "Show less": expands or collapses that group (all matches, at most 50).
- Focus order: field → "Cancel" → group headers → rows. Results container `role="region"
  aria-label="Search results"`; group counts announced `aria-live="polite"` ("3 apps, 5 tokens").

**Acceptance.**
1. Focus shows the field x 16–315 and "Cancel" at the right; the avatar is gone.
2. Typing "pns" shows an Apps group containing "PNS".
3. Typing "abc" shows a Names row "abc.pax" with a status.
4. Typing "zzzzqq" shows only "No results for “zzzzqq”".
5. "Cancel" restores the root at the same scroll position.
6. Case: recents survive leaving and re-entering the search state within the session and are gone after a reload.
7. Render-check state "discover search": focus `header input[type=search]`, fill "pa", wait "Apps".

## Token rankings

**Purpose.** The full ranked list with category and sort choices.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | Pushed (5.2) | 44 + 44 (y 0–88); back chevron at x 16 | nav-title "Tokens" |
| Filter row | 2 Filter pills (6.27) | top 96 (8 below the header); 32 drawn / 44 hit; gap 12; left 16 | pill 1 category ("Trending" + chevron); pill 2 sort ("Rank" + chevron) |
| Column header row | own markup | top 140 (12 below the pills); 32 tall; no fill; inset 16; footnote `text.secondary` | "#" centred on the 24 rank column; "Token" at x 96; "Price / 24h" right-aligned at inset 16, with a sort arrow 12 when the sort is Price or Price change |
| Rows | Ranking row (6.13) with `RankMedal` | from y 172; 64 tall | up to 50 rows |
| Footer | footnote disclaimer | 28 below the last row | `discover.disclaimer` |
| Bottom pad | — | tab bar + 24 | — |
| Tab bar | shell | visible; Discover active | — |

- Fixed: header and tab bar; the filter row, column header and rows scroll. No pinned area. No keyboard.

**Content.**
- Rows from `useDiscoverTokens(category, 50)`; fields and formats as on Discover. The category comes from the
  shared store (default Trending).
- Sort, client side over the fetched rows: Rank (list order, default), Volume (24 h volume, descending), Price
  (descending), Price change (24 h change, descending), Market cap (descending). Tapping the column label of the
  active sort flips the direction (arrow up / down 12). Rank numbers always show the list rank, never the row index.

**States.**
- Loading: 10 skeleton rows 64. Empty: the Discover Empty state. Failed: failed list (9.11) with cached rows and
  "Last updated HH:MM". Offline: as on Discover.
- Explorer-source rows: the category pill is disabled (`text.disabled`); the sort menu offers Price and Market cap
  only; until one is chosen the rows keep list order; change lines show "—".

**Interactions.**
- Pill 1 → Popover menu (6.57): 5 categories, tick on the selected one, history `{overlay:"discover-tokens-category"}`.
  Pill 2 → Popover menu: 5 sorts, tick on the selected one, history `{overlay:"discover-tokens-sort"}`. Popover
  258 wide, rows 52; scrim 0.4 covers the tab bar.
- Row → same target as on Discover (trade page for a ranking row, explorer token page for an explorer row).
- Back → Discover root at its scrollTop. Edge swipe from x < 20 pops. Tab re-tap Discover: scroll to top, second
  tap pops to the root.
- Accessible names: pills `aria-haspopup="menu"`, `aria-label="Category: <category>"`, `aria-label="Sort: <sort>"`;
  rows as on Discover.

**Acceptance.**
1. Header y 44–88 with "Tokens"; back chevron at x 16.
2. Two pills at y 96, gap 12.
3. Column header at y 140; rows 64 from y 172.
4. Sort menu 258 wide, rows 52, 5 items, tick on "Rank".
5. Tab bar visible with Discover active.
6. Case: sort orders and direction flip; the category chosen here shows on the Discover filter pill.
7. Render-check state "discover tokens": Discover tab → `button:has-text("See all")`, wait "Tokens".

## Names main (Register / My Names)

**Purpose.** Search, price and register a .pax name; list the account's names and its primary name.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | Pushed (5.2) | 44 + 44; back `aria-label="Back"` | nav-title "Paxeer Name Service" (truncates in W − 144) |
| Tabs | Underline tabs (6.56) | y 96–140 (8 below the header); gap 24; inset 16 | "Register", "My Names (n)" (n only when > 0) |
| Register tab: saved-intent notice | info box (6.41) | 16 below the tabs; only when an intent exists and the frame is not `register` | "Registration of <label>.pax is in progress" + text button "Resume" |
| Register tab: registration error | error box (6.41) | 16 below the tabs or the notice above | the registration error text |
| Register tab: intro (query empty) | `IconDisc` 56 accent (at-sign 32) + title-3 + callout, centred | disc 24 below the tabs; title 16 below; callout 8 below, max 311 | "Find your .pax name" / "Names are 3–64 characters: lowercase letters, numbers and hyphens." |
| Register tab: name field | Text field (6.21) | 56 tall, W − 32, radius 14; label "Name" row-sub 8 above; 16 below the previous region | `#pns-search`, placeholder "Search for a name"; trailing: suffix ".pax" row-sub-strong `text.secondary`, then clear 20 when text exists |
| Register tab: status line | `FieldStatus` | 8 below the field; inset 4; 20 tall | leading glyph 16 + text row-sub-strong 15/20 in the role colour; optional trailing inline text button |
| Register tab: taken details | Grouped list card, one navigation row 56 | 16 below the status line | "View domain details" |
| Register tab: duration | eyebrow "Duration" + Segmented control (6.28) | eyebrow 24 below the status line; control 36 tall, 12 below the eyebrow | "1 yr", "2 yrs", "3 yrs", "5 yrs" |
| Register tab: cost | Facts card compact (6.42) | 16 below the control | "Name" <label>.pax; "Duration" N years; "Base" <base> PAX; "Premium" <premium> PAX in `status.warning` (only when > 0); "Total" <total> PAX row-sub-strong |
| Register tab: cost footnote | footnote | 8 below the card; inset 4 | "Registration takes two steps, about 60 seconds, to prevent front-running." |
| Register tab: pinned action | Pinned bottom action area (6.6), primary 48 | bottom 16 above the inset (y 714–762); rides 8 above the keyboard | "Register <label>.pax"; optional footnote 12 above with the disabled reason |
| My Names tab: primary name | eyebrow "Primary name" + Grouped list card, navigation row 72 | 24 below the tabs | `Avatar` 40 initials, name body-strong, sub "Shown for your address"; chevron 16 |
| My Names tab: names list | eyebrow "Your names" + Grouped list card, navigation rows 72 | 24 below | per name: `Avatar` 40 initials, name body-strong, sub expiry, trailing `Badge` "Primary" on the primary name, chevron 16 |
| My Names tab: refresh | muted text button (6.4), centred | 24 below the list | "Refresh" (spinner 20 while loading) |
| Bottom pad | — | Register: pinned area + 16; My Names: tab bar + 24 | — |
| Tab bar | shell | visible; Discover active | — |

`Badge`: pill, badge style 13/600 `action.text` on `action.primary-muted`, 20 tall, padding 8, radius full.

- Fixed: header, pinned action (Register tab), tab bar. Tabs and content scroll.
- Keyboard: the tab bar hides; the pinned button rides 8 above the keyboard; the focused field stays 16 above the
  pinned area (9.18).

**Content.**

| Element | Shows | Format |
|---|---|---|
| Account, signer, chain | the active account, its signer, the chain and its write state (`useWalletState`, `useWalletActions`, `useWallet`) | — |
| Name service | `configuredPnsController()`; `pnsConfigured()` | — |
| Query | the input lowercased and stripped to `[a-z0-9-]` on change; the ".pax" suffix is never typed | top-level domain `pax` |
| Availability and price | `usePnsSearch(client, query, duration.seconds)` → availability, price `{base, premium, total}`, searching, error | `formatPaxPrice` ("< 0.001", else 4/3/2 decimals) + " PAX" |
| Registration | `usePnsRegistration({account, chainId, client, getSigner, isCurrent})` → intent, error, busy, enabled, start, resume, acknowledge | — |
| My names | the account's names and its primary name (`fetchOwnedDomains`, `fetchAddressName` in `loadMyNames`) | name 1 line, end ellipsis; sub "Expires in " + `formatExpiry` ("1y 20d", "3mo 2d", "12d"); "No expiry" when none; "Expired" `status.danger`; `status.warning` under 30 days |

**States.**

| State | What is shown where |
|---|---|
| Name service not configured | header + Empty state (6.48): disc 80 at-sign, title-3 "Paxeer Name Service", callout "Name service not configured"; no tabs |
| Query empty | intro; status line empty; primary disabled with the label "Register" |
| Invalid label | status line danger: cross 16 + "3-64 chars, lowercase alphanumeric and hyphens only"; field stroke 1.5 `status.danger` |
| Checking (debounce or search running) | status line `text.secondary`: spinner 16 + "Checking <label>.pax…" |
| Available | status line success: tick 16 + "Available"; duration, cost card, footnote; primary enabled |
| Price loading | cost values show skeleton bars 64 x 12; primary disabled |
| Premium | the Premium row in `status.warning` |
| Taken | status line danger: cross 16 + "Taken"; "View domain details" row |
| Search error | status line danger: alert 16 + "PNS search failed" + inline text button "Retry" (invalidates the search, then re-runs the same query) |
| Signed out or no account | primary disabled; pinned footnote "Sign in to register a name" |
| Wrong chain (registration not enabled) | primary disabled; pinned footnote "Registration is available on the Paxeer network" |
| Intent exists | info box with "Resume"; primary disabled |
| Busy | primary loading (spinner 20) |
| Registration error | error box with the registration error text |
| My Names loading | 3 skeleton rows 72 in a grouped list card |
| My Names empty | Empty state: disc 80 at-sign, title-3 "No names yet", callout "Register a .pax name to use it as your address.", inline primary "Register a .pax name" → Register tab |
| My Names read failed | the last loaded list stays; no error shown |
| No primary name | the primary-name group is hidden |
| Offline | Register: the search error state; My Names keeps the last list |

**Interactions.**
- Name field: autofocus only when the page opens from the "Names" chip, a search result or the "Register a .pax
  name" button; never on a cold load.
- Duration segment: re-prices through `usePnsSearch` with the chosen duration; selection moves in 200 ms.
- "Register <label>.pax" → Confirm registration sheet. The registration starts only from that sheet's "Confirm".
- "Resume" → resumes the saved registration and pushes `&page=register`.
- Tabs: a tap switches content (cross-fade 120). The My Names tab loads its list on first show and on "Refresh".
- "View domain details", primary-name row, names rows → push `&page=name/<label>` and load that name's detail.
- Back → Discover root at its scrollTop (cold link: replace to `?screen=discover`).
- Accessible names: field `aria-describedby` → status line (`aria-live="polite"`); tabs `role="tablist"`;
  primary-name row `aria-label="Primary name <name>"`.

**Acceptance.**
1. Header y 44–88 "Paxeer Name Service"; tabs at y 96–140; tab bar visible.
2. Field 56 tall, radius 14, with the ".pax" suffix.
3. Typing "a" → danger line "3-64 chars, lowercase alphanumeric and hyphens only" 8 below the field.
4. Available stub → "Available" in `status.success`, 4 segments, cost card with Total.
5. Pinned "Register <label>.pax" with its bottom at y 762.
6. Case: tapping "Register <label>.pax" opens the Confirm registration sheet and does not start the registration.
7. My Names with fixture rows: rows 72, `Badge` "Primary" on one.
8. Empty My Names: disc 80 + "No names yet" + button.
9. Render-check states "names", "names owned", "names search" (waits "Available"), "names validation" (waits "3-64 chars") keep their steps and texts.

## Names registration progress, success, failure

**Purpose.** Follow the two-step registration (commitment, then registration) and land on success or failure.
Shown at `?screen=pns&page=register` whenever a registration intent exists and is not acknowledged. A cold load
with a saved intent resumes it; without an intent, `page=register` replaces to `?screen=pns`.

**Layout** (pattern 7.4).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | Pushed (5.2) | 44 + 44; back chevron disabled (`aria-disabled`, `text.disabled`) while in progress; enabled on success and failure | nav-title "Register" |
| Status disc | `IconDisc` 80 (6.35) | 40 below the header, centred | progress: accent + spinner 32; success: success soft + tick 40; failure: danger soft + cross 40 |
| Title | title-2, centred | 24 below the disc | progress "Registering <label>.pax"; success "Name registered"; failure "Registration failed" |
| Sub | callout, centred, max 311 | 8 below | progress "Keep this page open or come back later. The wallet resumes on its own."; success "<label>.pax is now yours" |
| Steps (progress and failure) | Grouped list card, 3 rows 72 | 32 below the sub | 1 "Requesting name" / "Sending commitment to the network"; 2 "Waiting <n>s" or "Commitment matured" / "Prevents front-running"; 3 "Completing registration" / "Securing your name on-chain"; leading state glyph 20: to do circle `text.tertiary`, active spinner 20, done tick `status.success`, error cross `status.danger` |
| Countdown bar | Progress bar (6.47) | inside row 2 under its sub; width W − 32 − 32 − 48; 4 tall | elapsed / initial countdown, only while waiting |
| Failure reason | error box (6.41) | 16 below the steps | the registration error, or "The original commitment expired.", or "The original transaction reverted." |
| Success facts | Facts card (6.42) | 32 below the sub | "Name" <label>.pax; "Duration" N years; "Owner" account 6...4 (address in rows, section 8); "Transaction" hash row (9.8: hash 10...8, copy, external link) |
| Success follow-ups | Grouped list card, navigation rows 56 | 24 below the facts | "Set as primary name", "My Names" |
| Pinned | Pinned bottom action area (6.6) | buttons 48, bottom 16 above the inset | progress: secondary "Resume registration" (only when the intent is not done, expired or reverted and not running on its own; disabled while busy); success: primary "Done" + text button "View on explorer"; failure: Button pair (6.5) "Back to search" / "Try again" |

- Fixed: header and pinned area; the content scrolls between them. Tab bar visible. No keyboard.

**Content.**
- Step mapping: error when there is a registration error; done when the status is `done`; step 2 for `waiting`
  and `ready`; step 3 for `registering`; else step 1 (committing). The countdown comes from the intent. The success
  hash is the hash of the registration transaction. After done, the My Names list reloads.
- The transaction, its parameters and its error paths are those of `usePnsRegistration` and its journal; this
  view only presents them. With a self-custody wallet, each of the two transactions is signed through the
  wallet's approval interface (see Preconditions).

**States.**

| State | What is shown where |
|---|---|
| committing | step 1 active, steps 2–3 to do |
| waiting | step 1 done; step 2 active "Waiting 42s" + countdown bar |
| ready | step 2 "Commitment matured" done; step 3 to do; it advances on its own or through "Resume registration" |
| registering | step 3 active |
| done (success) | success layout; toast "Name registered" (`toast.pns.registered`, 6.49) |
| expired, reverted, error (failure) | failure layout; the steps show where it stopped |
| Busy | "Resume registration" loading |
| Approval pending (self-custody) | the active step stays active while the approval prompt is open; a rejection shows the failure layout with the error text the registration returns |
| Offline | the active step stays active; the registration retries on its 1 s interval when automatic |

**Interactions.**
- "Done" → leaves the names page to the Discover root. "View on explorer" → explorer `/tx/<hash>` in a new tab;
  the hash row's external icon does the same; copy swaps to a tick 20 `status.success` for 1500 ms + toast "Copied".
- "Set as primary name" → sets the primary name (one transaction; toast "Primary name set").
- "My Names" → acknowledges the intent, invalidates the search, clears the query and shows the My Names tab.
- "Back to search" → acknowledges the intent when expired or reverted, then replaces to `?screen=pns` with the
  query kept.
- "Try again" → expired or reverted: acknowledge, then the Confirm registration sheet for the same label and
  duration; other errors: resume the registration.
- Leaving through the tab bar during progress is allowed; the journal keeps the intent; returning to Names shows
  the "in progress" info box.
- Live region: title and step changes are announced `aria-live="polite"`.

**Acceptance.**
1. Disc 80 centred, 40 below the header.
2. Three step rows of 72; the active row shows a spinner 20.
3. Back chevron disabled during progress.
4. Success shows "Name registered", a facts card with a transaction row, pinned "Done".
5. Failure shows the error box and the pair "Back to search" / "Try again".
6. Case: each registration status renders its step glyphs; "Try again" on expired opens the Confirm registration sheet.

## Name detail

**Purpose.** See one name's records and manage it when the active account owns it. Cold load of
`?screen=pns&page=name/<label>` loads the detail of "<label>.pax".

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | Pushed (5.2) | 44 + 44 | nav-title "<label>.pax" (end ellipsis) |
| Hero | `Avatar` 64 initials (6.33) centred + title-3 + `Badge` | avatar 24 below the header; name 12 below; badge 8 below | the name; `Badge` "Primary" when it is the primary name |
| Records | Facts card of value rows 56 (6.16) | 24 below the hero | "Owner" 6...4 + copy; "Resolves to" 6...4 + copy; "Registered" locale date; "Expires" `formatExpiry` (`status.warning` under 30 days, `status.danger` when expired); "Resolver" 6...4 (only when set); "Website" digest 10...8 + external-link glyph (only when a record exists) |
| Website error | error box (6.41) | 16 below the records | the website read error |
| Owner actions (only when the active account owns the name) | Grouped list card, navigation rows 56 | 24 below | "Set as primary name" (hidden when already primary), "Renew for 1 year", "Set website", "Transfer" (title `status.danger`, no chevron) |
| Action error | error box | 16 below the group | the action error ("Failed", "Renewal failed", "Transfer failed", "Failed to set website") |
| Bottom pad | — | tab bar + 24 | — |

- Fixed: header and tab bar; the rest scrolls. No pinned area. No keyboard.

**Content.**
- Detail data: owner, registrant, resolved address, registration date, expiry date, resolver address (name
  detail read); the website record and its address (`getWebsite(label)`, `websiteUrl(label)`).
- The active account owns the name when its address equals the name's owner or registrant (case-insensitive).
- Addresses in the row form 6...4 (section 8); the digest in the hash short form 10...8; dates in the locale's
  date format.

**States.**
- Loading: hero skeleton (circle 64, bar 140 x 12) + a facts card of 5 skeleton rows; nav-title "Loading…".
- Not found: Empty state (6.48), disc 80 search glyph, title-3 "Domain not found", inline secondary "Back".
- Not owned by the active account: no actions group.
- Action pending: the tapped row shows a spinner 20 in place of the chevron; the other rows are disabled.
- Action success: toast "Primary name set" (`toast.pns.primary`) / "Renewed for 1 year" (`toast.pns.renewed`) /
  "Website set" (`toast.pns.website`); the detail and My Names reload. Transfer success: pop to Names main on the
  My Names tab + toast "Name transferred".
- Action failure: the action error box.
- Copied: the copy glyph becomes a tick 20 `status.success` for 1500 ms + toast "Copied" (9.8).

**Interactions.**
- Copy icons: glyph 20, 44 hit, `aria-label="Copy owner address"` / `aria-label="Copy resolved address"`.
- Website row → opens the website address in a new tab (`target="_blank"`, noopener).
- "Set as primary name" → sets it directly (no review step; the only cost is the network fee).
- "Renew for 1 year" → Renew sheet. "Set website" → Set website sheet. "Transfer" → Transfer sheet.
- Back → Names main; edge swipe pops.

**Acceptance.**
1. Avatar 64 centred, 24 below the header.
2. Records card rows 56 with "Owner" first.
3. Fixture owned by the active account shows 4 action rows, "Transfer" in `status.danger`.
4. Fixture not owned by the active account shows no actions group.
5. Case: expiry under 30 days shows `status.warning`; expired shows `status.danger`.

## Names sheets

**Purpose.** Review a paid name action, enter a website digest, and transfer a name with a destructive
confirmation.

**Layout.** Every sheet is a bottom sheet (section 4): fill `surface.base`, radius 16 top corners, grabber
28 x 4 at top 10 (6.51), title title-3, content 24 below the title, pinned button pair (6.5) with its bottom 16
above the bottom inset; content-height detent.

| Sheet | Content, top to bottom | Pinned |
|---|---|---|
| 1 Confirm registration (`pns-confirm`) | `IconDisc` 56 accent (at-sign 32); title-3 "Register <label>.pax"; compact Facts card (6.42): "Name" <label>.pax, "Duration" N years, "Total" <total> PAX, "Network fee" "Paid in PAX at each step"; callout "You sign two transactions: a commitment now and the registration about 60 seconds later." | "Cancel" / "Confirm" |
| 2 Renew (`pns-renew`) | `IconDisc` 56 accent (clock 32); title-3 "Renew <label>.pax"; Facts card: "Adds" "1 year", "New expiry" (current expiry + 365 days, locale date), "Cost" <cost> PAX (`formatPaxPrice` of the one-year rent price) | "Cancel" / "Renew" |
| 3 Set website (`pns-website`) | title-3 "Set website"; Text field (6.21) label "Manifest digest", `#pns-website-digest`, placeholder "0x…", helper (6.25) "Enter 0x followed by exactly 64 hexadecimal characters." | "Cancel" / "Set website" |
| 4a Transfer (`pns-transfer`) | title-3 "Transfer <label>.pax"; Text field label "Recipient address", `#pns-transfer-recipient`, placeholder "Recipient address (0x...)", trailing Paste pill (6.24) | "Cancel" / "Continue" |
| 4b Transfer confirmation (content swap in the same sheet, cross-fade 200) | destructive confirmation (7.5): `IconDisc` 56 danger (arrow-right 32); title-3 "Transfer <label>.pax?"; callout "<recipient 8...6> becomes the owner. You cannot undo this." | destructive pair, gap 12: "Cancel" / "Transfer" (`status.danger` fill) |

- Keyboard (sheets 3 and 4a): the pair rides 8 above the keyboard; the field stays 16 above it.

**Content.**
- Sheet 1: Total is the current search price for the chosen duration; Network fee is the fixed text above.
- Sheet 2: cost from the name's one-year rent price; new expiry = current expiry + 365 days.
- Sheet 3: digest rule `/^0x[0-9a-fA-F]{64}$/`.
- Sheet 4a: address rule `/^0x[a-fA-F0-9]{40}$/`. Sheet 4b: the recipient in the short form 8...6.
- The transactions behind Confirm, Renew, Set website and Transfer, their parameters and their error paths are
  those of the names hooks; the sheets only review and start them. With a self-custody wallet each transaction
  is signed through the wallet's approval interface.

**States.**

| Sheet | States |
|---|---|
| 1 | price changed since open: Total updates live; Confirm disabled while a search runs, or when the name is no longer available, there is no account, registration is not enabled, or an intent exists |
| 2 | price loading: Cost skeleton bar 64 x 12, Renew disabled; price failed: error box "Could not get the price", Renew disabled; pending: Renew loading; error: error box with the action error |
| 3 | invalid on blur or submit: the error line (6.25) replaces the helper; pending: "Set website" loading; error: error box with the action error |
| 4a | "Continue" enabled only when the field matches the address rule; invalid on blur: error line "Invalid address" |
| 4b | pending: "Transfer" loading; error: error box in the sheet with the action error |

**Interactions.**
- Sheet 1 "Confirm" → starts the registration, closes the sheet and pushes `&page=register`.
- Sheet 2 "Renew" → renews the name for one year; success closes the sheet (toast in Name detail).
- Sheet 3 "Set website" → sets the website record; success closes the sheet.
- Sheet 4a "Continue" → content swaps to 4b. Sheet 4b "Transfer" → transfers the name; success closes the sheet
  and pops to Names main (My Names tab).
- Every sheet: history `{overlay:"pns-<sheet>"}`; dismissed by drag (more than 25 % of its height or 800 pt/s),
  scrim tap, "Cancel", Escape, history back. A sheet with typed input asks "Discard" (destructive) / "Keep
  editing" (action sheet, 5.4 rule 2). Focus moves to the title on open and back to the trigger on close.
- Accessible names: sheets `role="dialog"`, `aria-modal="true"`, labelled by the title; the Paste pill
  `aria-label="Paste"`.

**Acceptance.**
1. Confirm registration: disc 56, title "Register <label>.pax", facts with Total and Network fee, pair "Cancel" / "Confirm".
2. Case: "Confirm" starts the registration once; "Cancel" starts nothing.
3. Renew: facts "Adds", "New expiry", "Cost"; "Renew" disabled while the cost loads or failed.
4. Set website: an invalid digest shows the error line in place of the helper on blur.
5. Transfer: "Continue" disabled until a valid address; 4b shows the destructive pair with "Transfer" in `status.danger`.
6. Pair bottom 16 above the bottom inset; sheet radius 16 with grabber 28 x 4.

## Contacts list

**Purpose.** The address book: browse, search, copy, add and edit contacts. A page inside the Settings page
sheet; the send flow's contact picker reads the same store.

**Layout** (page sheet top at y 54).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Sheet header | Sheet pushed (5.2, 6.50) | band 56 (y 54–110); back chevron centred at x 28; trailing `IconButton` "+" glyph 20 centred at W − 28 | nav-title "Contacts" |
| Search | Search field sheet variant (6.22) | 48 tall, W − 32, 8 below the band (y 118–166); only when at least 1 contact exists | `#contacts-search`, placeholder "Search contacts…", clear 20 |
| Rows | Contact row card (6.12) with the row trailing slot | first row 16 below the search (y 182); 72 tall, pitch 80 | avatar 40 initials, name, address short form; trailing copy `IconButton` glyph 20 (44 hit) 8 before the chevron 16 |
| Count footnote | footnote, centred | 28 below the last row | "<n> contacts" |
| Bottom pad | — | bottom inset + 24 | — |

- The page sheet covers the tab bar. Fixed: the sheet header band (takes `overlay.glass` when content scrolls
  under it). The search field and rows scroll. No pinned area. Keyboard: opens only for the search field.

**Content.**

| Element | Shows | Format |
|---|---|---|
| List | `useContacts().contacts`, or `search(query)` while a query exists (`src/hooks/useContacts.ts`) | search over name, address and note: substring, case-insensitive; order as stored |
| Initials | first letter of the name, upper case | `Avatar` 40 (6.33): 17/600 `action.text` on `action.primary-muted` |
| Name | the contact name | body-strong, 1 line, end ellipsis |
| Address | the contact address | short form 8...6 (section 8) |
| Note | not on the row; shown on the edit form and matched by search | — |
| Strings | `useLocale().t.contacts.*` (`src/lib/locale/messages.ts`) | — |

**States.**

| State | What is shown where |
|---|---|
| Empty (0 contacts) | no search field; Empty state (6.48) 32 below the band: disc 80 accent with user glyph 40, title-3 "No contacts yet" (`noContacts`), callout "Save wallet addresses for quick sending" (`noContactsHint`), inline primary "Add contact" |
| With rows | rows as above, count footnote |
| No search results | Empty state with search glyph, title-3 "<noResults> “<query>”" |
| Copied | the copy glyph becomes a tick 20 `status.success` for 1500 ms + toast "Copied" |
| Saved (back from the form) | toast "<name> added" / "<name> updated" (6.49, 3000 ms) |
| Deleted | toast "<name> deleted" (`t.contacts.contactDeleted`) |
| Loading, error | none: the store is local and synchronous; a stored list that fails to parse yields an empty list |

**Interactions.**
- Row (the whole card except the copy button) → push `&page=contacts/edit/<id>`; row button
  `aria-label="Edit Contact: <name>"`.
- Copy button `aria-label={t.a11y.copyAddress}` → copies the address to the clipboard.
- "+" (`aria-label="Add Contact"`) and the empty-state button → push `&page=contacts/new`.
- Back (`aria-label="Back"`) → Settings root. Drag down on the band, or X on the Settings root, closes the whole
  sheet. Escape = back.
- `?screen=contacts` (legacy) replaces to `?screen=settings&page=contacts`.
- Focus order: back → title → add → search → rows (row, copy) in order.

**Acceptance.**
1. Band y 54–110 with "Contacts", back at x 28, "+" at W − 28.
2. Search 48 tall at y 118 when contacts exist; hidden when none.
3. Rows 72 tall, pitch 80, avatar 40 initials on the accent soft fill.
4. Address shows as 8...6.
5. Empty: disc 80, "No contacts yet", "Add contact".
6. Case: loading `?screen=contacts` lands on `?screen=settings&page=contacts` with no extra history entry.
7. Render-check contacts states reach the page by loading `?screen=settings` (or header `Accounts` → gear) and `button:has-text("Contacts")`; the edit selector is the prefix match `[aria-label^="Edit Contact"]`.

## Contact add / edit

**Purpose.** Create or change a contact. An unknown id on a cold load replaces to `page=contacts`.

**Layout** (pattern 7.2).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Sheet header | Sheet pushed (5.2, 6.50) | band 56 | nav-title "New Contact" (`newContact`) / "Edit Contact" (`editContact`); back `aria-label="Back"` |
| Name | Text field (6.21) | label 8 above; field 56; first group 24 below the band | label `t.contacts.name`; `#contact-name`, maxLength 50, `autocomplete="name"`, placeholder "e.g. Alice" |
| Address | Text field + Paste pill (6.24) | 16 below the name group | label "Wallet Address" (`walletAddress`); `#contact-address`, placeholder "0x...", `autocapitalize="none"`, `spellcheck="false"` |
| Note | Text field | 16 below | label "Note (optional)"; `#contact-note`, maxLength 100, placeholder "e.g. Team multisig" |
| Form error | error box (6.41) | 16 below the note | errors that are not field errors |
| Delete (edit only) | Grouped list card with a Destructive row (6.20) | 32 below the last field group; last on the page | "Delete Contact", trash 20 `status.danger`, `aria-label="Delete Contact"` |
| Pinned | Pinned bottom action area (6.6), primary 48 | bottom 16 above the inset of the sheet; rides 8 above the keyboard | "Save Contact" (`saveContact`) / "Update Contact" (`updateContact`) |

- Fixed: sheet header band and pinned button; the fields scroll between them. The page sheet covers the tab bar.
- Keyboard: the pinned button rides 8 above the keyboard; the focused field stays 16 above it (9.18).

**Content.**
- Edit prefill from the stored contact with that id. Save: add (name, address, note) or update (id, {name,
  address, note}) through `useContacts`.
- Validation order: name required → `nameRequired`; address required → `addressRequired`; address rule
  `/^0x[a-fA-F0-9]{40}$/` → `invalidAddress` "Invalid Ethereum address". Store errors "A contact with this address
  already exists" and "Another contact already uses this address" show on the address error line; "Contact not
  found" shows in the form error box.
- Values are shown in full in the fields; the fields scroll their text horizontally.

**States.**

| State | What is shown where |
|---|---|
| Pristine new | name autofocused (opened by an explicit add); Save disabled |
| Typing | Save enabled once name and address are non-empty; no errors while the first value is typed |
| Field error (blur or submit) | stroke 1.5 `status.danger` + error line 8 below with alert 16, `aria-live="polite"`, linked by `aria-describedby` |
| Duplicate address | error line under the address field |
| Saving | Save loading (instant; local store) |
| Saved | pop to the list + toast "<name> added" / "<name> updated" |
| Dirty + dismiss | action sheet (6.44) "Discard" (destructive) / "Keep editing" |
| Form error | error box under the note |

**Interactions.**
- Return in name → address; in address → note; in note → submit.
- Paste pill → reads the clipboard into the address field, then hides (clear 20 shown).
- Save submits even with an invalid address so that the validation errors appear.
- "Delete Contact" → Delete contact confirmation.
- Back with unchanged values → pop without asking; with changes → "Discard" / "Keep editing".
- Focus order: back → title → name → address → paste → note → delete row → Save.

**Acceptance.**
1. Three fields 56 tall, 16 between groups, labels 8 above.
2. Pinned "Save Contact" with its bottom 16 above the inset.
3. Invalid address + Save → line "Invalid Ethereum address" in `status.danger` under the address field.
4. Edit shows "Delete Contact" as the last row in `status.danger`.
5. Case: validation order; duplicate address error under the address field; dirty dismiss asks "Discard" / "Keep editing".
6. Render-check states "contact form", "contacts with rows", "contact edit", "contact validation" keep the ids and "Save Contact"; "contact validation" still waits "address".

## Delete contact confirmation

**Purpose.** Confirm the removal of a contact.

**Layout** (pattern 7.5).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Grabber | 6.51 | 28 x 4, top 10 | — |
| Disc | `IconDisc` 56 danger (6.35) | centred, 24 below the grabber area | trash 32 |
| Title | title-3, centred | 16 below the disc | "Delete Contact?" (`deleteContact` + "?") |
| Body | callout `text.secondary`, centred, max 311 | 8 below | "This will permanently remove this contact from your address book." (`deleteConfirm`), then the name and the 8...6 address on a second line |
| Error | error box (6.41) | 16 below the body | the delete failure message |
| Pinned | destructive Button pair (6.5), gap 12 | bottom inset + 16 | "Cancel" (secondary) / "Delete" (`status.danger` fill) |

- Bottom sheet over the page sheet: fill `surface.base`, radius 16 top corners, content-height detent, scrim
  `overlay.scrim`. No keyboard.

**Content.** The name truncates on one line with an end ellipsis; the address in the short form 8...6.

**States.**
- Default: both buttons enabled. Pending: "Delete" loading.
- Success: the sheet closes, the form pops to the list, toast "<name> deleted".
- Failure: error box with the error; the sheet stays.

**Interactions.**
- "Delete" → removes the contact. "Cancel", drag down, scrim tap, Escape, history back → close.
- Focus starts on "Cancel"; on close it returns to the "Delete Contact" row.
- `role="dialog"`, `aria-modal="true"`, labelled by the title.

**Acceptance.**
1. Sheet radius 16 with grabber; disc 56 danger.
2. Pair "Cancel" / "Delete" with gap 12, "Delete" filled `status.danger`.
3. Case: "Delete" removes the contact, pops to the list and shows "<name> deleted"; a failing store keeps the sheet with the error box.
4. Render-check state "contact delete dialog": steps unchanged; it now shows a bottom sheet.

## Preconditions

- Token list data path: the token rankings read returns rows from the ranking source, or from the explorer
  source as fallback; `useDiscoverTokens` maps both and the views never change the data path.
- Shell route registration: `registerShellRoute` and the route tables in `src/domains/shell/index.ts` register
  `discover-tokens` and the `pns` page values; header variants "Root with search" and "Pushed"; `openTrade`,
  `openExplorer`, `openOverlay`, `toast`, `setDirty`.
- Settings page sheet host and its "Contacts" row: the Settings sheet renders the contacts pages for
  `page=contacts`, `contacts/new`, `contacts/edit/<id>`, and the shell's URL parse replaces `?screen=contacts` to
  `?screen=settings&page=contacts`.
- Approval interface for self-custody signing: name registration (both transactions), renew, set primary, set
  website and transfer, when the wallet is self-custody, are signed through the wallet's approval interface; the
  views write no approval or matching logic.
- Kit: `RankMedal`, `FieldStatus`, `SectionHeader`, `Badge`, the row trailing slot, and the catalogue components
  of section 6 (`Chip`, `Carousel`, `DotPager`, `RankingRow`, `ListGroup`, `ListRow`, `Notice`, `EmptyState`,
  `Menu`, `SearchField`, `TextField`, `PastePill`, `SegmentedControl`, `FactsCard`, `PinnedActions`, `ButtonPair`,
  `UnderlineTabs`, `Avatar`, `IconDisc`, `Spinner`, `Progress`, `Skeleton`, `ContactRow`, `ActionSheet`, `Sheet`).
- Toast region and its "Copied" slot (6.49, 9.8).

## Slots for the wallet's own assets and wording

| Slot | Size | What fills it |
|---|---|---|
| Discover header trailing button | glyph 20, 44 hit | the explorer cube glyph |
| Category chip icons | 16 | chart, grid, at-sign glyphs in the chip label colour |
| Featured app icon | 48, radius 12 | the launchpad logo, the explorer logo, the names logo, or `IconDisc` 48 with the surface glyph (Exchange, Bridge) |
| Featured card action | compact pill 36 drawn / 44 hit | secondary "Open" |
| Image slides | 319 x 124, radius 16 | the two banner images ("Paxeer Banner 1", "Paxeer Banner 2") |
| Rank medal | disc 22 | `RankMedal` with the numeral in the three colour roles |
| Token logo | 40 | `token-logo`; fallback `/wallet/default_icon.webp`; no network badge (single network) |
| Apps row icon | 40 | artwork or `IconDisc` 40 accent with the surface glyph |
| Discover empty disc | 80 | `IconDisc` accent, chart glyph 40 |
| Names intro disc | 56 | `IconDisc` accent, at-sign 32 |
| Names success | disc 80 | `IconDisc` success, tick 40 |
| Names and contacts avatars | 40, 64 | `Avatar` initials |
| Names sheet discs | 56 | at-sign (register), clock (renew), arrow-right on danger (transfer) |
| Contacts empty disc | 80 | `IconDisc` accent, user glyph 40 |
| Wording | — | `discover.search.placeholder`, `discover.tokens.title` ("Trending tokens"), `discover.tokens.more` ("See all"), `discover.disclaimer`, `empty.discover.tokens`, `empty.discover.search`, `error.discover.offline`, `toast.pns.registered`, `toast.pns.primary`, `toast.pns.renewed`, `toast.pns.website`, `t.contacts.contactDeleted` ("<name> deleted"); name status words "Available", "Taken"; actions "See all", "Open" |
