# Wallet interface: open defects of the home view and the token page

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

### HOME-1
- severity: broken
- where: desktop, home (portfolio table), signed in, empty account (no token holdings)
- what: the whole table is replaced by a "No tokens yet" message with a Receive button; the native PAX row, its price and its zero balance are not shown, while the phone list for the same account shows the PAX row.
- evidence: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:169`, `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:199-207`, `apps/wallet/src/widgets/portfolio/TokenTable.tsx:135-142`
- expected: the desktop table always shows the native PAX row (icon, "PAX", price, balance "0 PAX", value "$0.00") once balances load, on both interfaces, built from the same `buildTokenRows` output; the region message is used only for the loading and "Balances did not load." states.
- change: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx`, `apps/wallet/src/widgets/portfolio/TokenTable.tsx`, `apps/wallet/src/widgets/portfolio/TokenList.test.tsx`
- proof: case "empty account: desktop table shows only the native row with price" in `TokenList.test.tsx`; render shell-d-home state d-home-empty at 1280 and 1920, dark and light: one PAX row, no "No tokens yet".

### HOME-2
- severity: broken
- where: phone, home (token list), empty account
- what: the list shows the PAX row and directly under it the text "No tokens yet", which contradicts the row above it.
- evidence: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:253-256`
- expected: no "No tokens yet" text under a list that has rows; when the native row is the only row (loaded, no token holdings) a quiet Receive action (ghost pill, label "Receive") follows the list on both interfaces; the hidden-tokens footnote and "Manage tokens" stay.
- change: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx`, `apps/wallet/src/widgets/portfolio/TokenList.tsx`, `apps/wallet/src/widgets/portfolio/TokenList.test.tsx`
- proof: case "empty account: phone list shows only the native row and price, no empty text, Receive pill present"; render shell-home state empty at 390 dark and light.

### HOME-3
- severity: broken
- where: desktop, home action row, loaded account holding nothing
- what: Send is the filled main action even when the account holds nothing, so the most prominent action cannot complete; Receive, the only useful action, is a secondary button.
- evidence: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:62`
- expected: exactly one filled action: Receive while the loaded account holds nothing (native balance 0 and no token with a balance > 0), otherwise Send; Send stays main before the data loads; the phone band is unchanged (only `desktop:` classes read `primary`); marks stay `data-role="home-action-receive|send|swap|bridge"`.
- change: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx`, `apps/wallet/src/widgets/portfolio/TokenList.test.tsx`
- proof: case "empty account: main action is Receive, Send otherwise, Send before load"; render shell-d-home d-home-empty at 1280: Receive filled, Send outlined.

### HOME-4
- severity: broken
- where: desktop, home side column, value card, every state
- what: the value card always says "Value history is not available yet"; it never asks for any data, although the wallet already has a value-chart fetch and a daily coin-balance history.
- evidence: `apps/wallet/src/widgets/portfolio/PortfolioSide.tsx:44-54`, `apps/wallet/src/lib/api.ts:238`, `apps/wallet/src/lib/data/facades/wallet.ts:607`, `apps/wallet/src/lib/api.ts:626`
- expected: the card reads a value-history query (portfolio value chart, or daily native balance × PAX daily close when the chart source is absent), draws a plot of height `plot-desktop-narrow` (220) with a range control "1D 1W 1M 1Y All", shows skeleton while loading, "Value history did not load." with Try again on error, and "No value history yet" only when the account has no history; `data-region-state` is `loading|ready|empty|error`.
- change: `apps/wallet/src/widgets/portfolio/PortfolioSide.tsx`, `apps/wallet/src/lib/queries/portfolioValue.ts` (new), `apps/wallet/src/lib/api.ts`, `apps/wallet/src/lib/data/facades/wallet.ts`
- proof: cases for the query (ready, empty, error states) and the card (each region state); render shell-d-home d-home at 1280 and 1920: a plot with the range control.

### HOME-5
- severity: broken
- where: phone and desktop, home token list, desktop token table, manage-tokens sheet, token page header; every token
- what: every token shows the same default picture (`default_icon.webp`); bundled token icons, the token-icon route and the letter disc are never tried, because the logo component is given only `src` with the default picture as fallback and no `token`.
- evidence: `apps/wallet/src/widgets/portfolio/TokenList.tsx:467`, `apps/wallet/src/widgets/portfolio/TokenTable.tsx:172`, `apps/wallet/src/widgets/portfolio/ManageTokensSheet.tsx:131`, `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx:265-267`, `apps/wallet/src/widgets/portfolio/tokenRows.ts:319`, `apps/wallet/src/widgets/portfolio/holdingTypes.ts:13`
- expected: every token logo is rendered as `TokenLogo token={{ address, symbol, icon_url }}` so it tries, in order, the bundled icon, `icon_url` through the media route, the token-icon route, and finally the letter disc (first letter of the symbol on the token's tint); `DEFAULT_TOKEN_ICON` is not used as a row logo; a failed load falls back to the disc, never to a picture.
- change: `apps/wallet/src/widgets/portfolio/TokenList.tsx`, `apps/wallet/src/widgets/portfolio/TokenTable.tsx`, `apps/wallet/src/widgets/portfolio/ManageTokensSheet.tsx`, `apps/wallet/src/widgets/portfolio/tokenRows.ts`, `apps/wallet/src/widgets/portfolio/holdingTypes.ts`, `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx`
- proof: case "row logo: bundled icon for a known address, disc for an unknown token with no icon_url, disc after an image error"; render shell-home populated and shell-d-home d-home: distinct icons or letter discs, no cartoon picture.

### HOME-6
- severity: broken
- where: phone and desktop, every list or page showing a token icon from token metadata
- what: any `icon_url` whose origin is not one of two allowed image hosts is silently rewritten to the default picture, so real token icons from other hosts never show.
- evidence: `apps/wallet/src/lib/security/media-policy.ts:3-6`, `apps/wallet/src/lib/security/media-policy.ts:21`, `apps/wallet/src/lib/security/media-policy.ts:29`
- expected: a disallowed `icon_url` yields no source (undefined) so the logo moves to the next candidate (token-icon route, then letter disc); the allowed origins cover the origins the token metadata source actually serves, read from one list shared by `safeMediaPath` and `app/api/media/route.ts`.
- change: `apps/wallet/src/lib/security/media-policy.ts`, `apps/wallet/src/app/api/media/route.ts`
- proof: case "disallowed icon_url gives no source; allowed gives /wallet/api/media?…"; render shell-home populated with fixtures holding icons from an allowed and a disallowed origin.

### HOME-7
- severity: broken
- where: phone and desktop, every token icon that falls through to the token-icon route
- what: the token-icon route answers 503 for every request when any of the four object-store settings is missing, so every icon fetch through it fails with a server error.
- evidence: `apps/wallet/src/app/api/token-icon/[address]/route.ts:18-20`
- expected: with the store unset the route answers 404 with `cache-control: public, max-age=3600` (no icon, not a server fault) and the client falls back to the letter disc without retrying; the deployment check reports the missing settings once at start, not per request.
- change: `apps/wallet/src/app/api/token-icon/[address]/route.ts`, `apps/wallet/src/lib/token-icons/icons.ts`
- proof: route case "store unset → 404 with cache header; store set and key missing → 404; key present → 200 image/png"; render shell-home populated with the route stubbed to 404: letter discs.

### HOME-8
- severity: broken
- where: phone and desktop, home total (change row) and desktop token table (24h column)
- what: the day change under the total is never shown and the 24h column is "—" for every row, because the daily profit fields are hard-coded to null in the wallet data mapping.
- evidence: `apps/wallet/src/lib/data/facades/wallet.ts:451-452`, `apps/wallet/src/widgets/portfolio/HeroBalance.tsx:86`, `apps/wallet/src/widgets/portfolio/TokenTable.tsx:182`
- expected: the PAX row's 24h change is computed from the PAX price 24 h ago (from the candle history) and the total's day change from the priced holdings; the change row under the total shows "+$12.34 (+1.2%)" in the positive colour, "−…" in the negative colour, and "$0.00" with no sign in secondary text for zero; a token with no 24h price shows "—".
- change: `apps/wallet/src/lib/data/facades/wallet.ts`, `apps/wallet/src/lib/api.ts`, `apps/wallet/src/widgets/portfolio/HeroBalance.tsx`, `apps/wallet/src/widgets/portfolio/TokenTable.tsx`
- proof: facade case "daily change from price 24 h ago"; render shell-home populated and shell-d-home d-home: a change row and filled 24h cells for PAX.

### HOME-9
- severity: broken
- where: desktop, home token table, 24h column header
- what: the 24h header is offered as a sort control but sorting by it does nothing (the sort function returns null for that key).
- evidence: `apps/wallet/src/widgets/portfolio/TokenTable.tsx:150`
- expected: sorting by 24h orders rows by change percent with rows lacking a change last; until change data exists the header is plain text, not a button.
- change: `apps/wallet/src/widgets/portfolio/TokenTable.tsx`, `apps/wallet/src/widgets/portfolio/useTokenFilters.ts`
- proof: case "sort by change orders rows, nulls last"; render shell-d-home d-home with the 24h sort active.

### HOME-10
- severity: broken
- where: phone and desktop, home rows, manage sheet, token page; a token whose decimals are unknown
- what: unknown decimals are mapped to 0, so the balance is shown as raw base units (e.g. a 1-token balance shows as 1000000000000000000) and the token page computes value and offers Send with that wrong amount.
- evidence: `apps/wallet/src/lib/data/facades/wallet.ts:238-254`, `apps/wallet/src/widgets/portfolio/holdingBalance.ts:5-6`, `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx:150-152`
- expected: when `decimals_known` is false, rows show "Amount unavailable" in secondary text instead of a number, the value cell shows "—", the token is left out of the total, and the token page disables Send with the note "This token's precision is unknown"; words come from the catalogue.
- change: `apps/wallet/src/widgets/portfolio/holdingBalance.ts`, `apps/wallet/src/widgets/portfolio/tokenRows.ts`, `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx`, `apps/wallet/src/widgets/tokenDetail/TokenActions.tsx`
- proof: case "decimals unknown: no raw number, value —, Send disabled"; render shell-token with a fixture of unknown decimals.

### HOME-11
- severity: broken
- where: phone and desktop, token page, price chart, chart source failing
- what: a failed candle fetch is swallowed and returned as an empty list, so the "Chart unavailable" state with Try again can never appear; the user sees an empty plot. Pool data errors are swallowed the same way.
- evidence: `apps/wallet/src/lib/queries/tokenDetail.ts:207-210`, `apps/wallet/src/lib/queries/tokenDetail.ts:160-161`
- expected: fetch errors propagate so `candlesQuery.isError` is true and the chart card shows "Chart unavailable" with "Try again"; an empty successful answer shows "No price data"; pool errors show the pool card's error state.
- change: `apps/wallet/src/lib/queries/tokenDetail.ts`, `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx`
- proof: query case "candle fetch rejects → isError"; render shell-token with the chart source failing: "Chart unavailable" + Try again.

### HOME-12
- severity: broken
- where: phone (390) at 200 % text size, token page, sections 1, 2 and 4 (chart card, position, market facts)
- what: section content is wider than the card and is cut off at the right edge; the hidden measuring span of the price figure asks for the full text width and the section clips with `overflow-hidden`; fact values and activity amounts do not wrap.
- evidence: `apps/wallet/src/widgets/tokenDetail/Figure.tsx:39-44`, `apps/wallet/src/widgets/tokenDetail/Section.tsx:473`, `apps/wallet/src/widgets/tokenDetail/Facts.tsx:510-513`, `apps/wallet/src/widgets/tokenDetail/ActivityFeed.tsx:135-142`
- expected: at 200 % no section's `scrollWidth` exceeds its box at 390 wide; the measuring span is absolutely positioned with `max-width: 100%` so it cannot widen the box; fact rows stack label over value when they do not fit; activity amounts may wrap (`min-w-0`, `break-words`).
- change: `apps/wallet/src/widgets/tokenDetail/Figure.tsx`, `apps/wallet/src/widgets/tokenDetail/Section.tsx`, `apps/wallet/src/widgets/tokenDetail/Facts.tsx`, `apps/wallet/src/widgets/tokenDetail/ActivityFeed.tsx`
- proof: render shell-token asset detail at 390 dark and light, 200 %: no cut finding; also render shell-d-token at 200 % (not yet rendered).

### HOME-13
- severity: broken
- where: phone at 200 % text size, manage-tokens sheet (portfolio filters)
- what: token rows keep a fixed row height, so names are cut to two letters ("Su…") and the balance line is clipped.
- evidence: `apps/wallet/src/widgets/portfolio/ManageTokensSheet.tsx:127`
- expected: rows use `min-h-row` (not `h-row`), the name wraps to two lines before truncating, the switch stays aligned to the first line; no text is cut at 390 wide and 200 %.
- change: `apps/wallet/src/widgets/portfolio/ManageTokensSheet.tsx`
- proof: render shell-home filters state at 390 dark and light, 200 %: full names visible, no cut finding.

### HOME-14
- severity: broken
- where: phone at 200 % text size, home token list
- what: the name column is held to half the row and truncates while the value column does not shrink, so names and balances are cut to a few letters.
- evidence: `apps/wallet/src/widgets/portfolio/TokenList.tsx:471-485`
- expected: name column `min-w-0 flex-1`, value column `max-w-[50%] min-w-0` with the figure fitted; at 200 % the row grows in height and the balance moves under the name instead of being cut.
- change: `apps/wallet/src/widgets/portfolio/TokenList.tsx`
- proof: render shell-home populated at 390 dark and light, 200 %: names and amounts readable, no cut finding.

### HOME-15
- severity: wrong-flow
- where: phone and desktop, home total and PAX row, PAX price failing or loading
- what: when the PAX price fails or is still pending the price becomes 0, so the total and the PAX row show "$0.00" as if the account were worth nothing, with no note.
- evidence: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:91-95`, `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:102`, `apps/wallet/src/widgets/portfolio/tokenRows.ts:340`
- expected: pending price: total and PAX value are skeletons; failed price: total shows "—" with the note "Price unavailable" and Try again, the PAX row shows its balance and "—" as value.
- change: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx`, `apps/wallet/src/widgets/portfolio/tokenRows.ts`
- proof: case "PAX price error: total —, no $0.00"; render shell-home with the price source failing.

### HOME-16
- severity: wrong-flow
- where: phone and desktop, home total
- what: tokens without a price are counted as $0 in the total with nothing telling the user the total is partial.
- evidence: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:91-102`
- expected: when at least one held token has no price, a secondary line under the total reads "Excludes N tokens without a price".
- change: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx`, `apps/wallet/src/widgets/portfolio/HeroBalance.tsx`
- proof: case "unpriced holding → exclusion note"; render shell-home populated with one unpriced token.

### HOME-17
- severity: wrong-flow
- where: phone and desktop, home list with "Hide small balances" on
- what: a token with no price (value null) is treated as worth $0 and hidden as dust, so a large holding of an unpriced token disappears.
- evidence: `apps/wallet/src/widgets/portfolio/useTokenFilters.ts:237-240`
- expected: the small-balance filter hides only tokens with a known value below the threshold; unpriced tokens stay visible.
- change: `apps/wallet/src/widgets/portfolio/useTokenFilters.ts`
- proof: case "hide dust keeps value_usd null rows".

### HOME-18
- severity: wrong-flow
- where: phone and desktop, token page position card, token without a price
- what: the value is computed as balance × 0 and shown as "$0.00".
- evidence: `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx:161-176`, `apps/wallet/src/widgets/tokenDetail/PositionCard.tsx:129-133`
- expected: with no price the value shows "—" and the chart card shows "No price data".
- change: `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx`, `apps/wallet/src/widgets/tokenDetail/PositionCard.tsx`
- proof: case "no price: value —, chart No price data"; render shell-token with an unpriced token.

### HOME-19
- severity: wrong-flow
- where: phone and desktop, home, balance query failing
- what: the balance summary query is fetched although all its profit fields are null and none of its numbers are shown; its error still marks the whole home as stale and its loading delays the first paint.
- evidence: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:87-97`, `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:123-125`
- expected: `stale` and `firstLoad` depend only on the queries whose data is shown (holdings, native balance, PAX price); the balance summary query is removed or used for the day change (HOME-8).
- change: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx`
- proof: case "balance summary error does not mark home stale".

### HOME-20
- severity: wrong-flow
- where: desktop, token page
- what: there is no explorer link: the phone header's explorer action is dropped on desktop for pages with a hidden heading, and the desktop identity row has none.
- evidence: `apps/wallet/src/widgets/tokenDetail/shell-route.tsx:537-542`, `apps/wallet/src/widgets/shell/desktop/DesktopPageRegion.tsx:44-47`, `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx:376-383`
- expected: the desktop identity row ends with a text button "Explorer ↗" (opens the token's explorer page in a new tab, `rel="noopener noreferrer"`).
- change: `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx`
- proof: case "desktop identity row has the explorer link"; render shell-d-token d-token at 1280: button at the row end.

### HOME-21
- severity: wrong-flow
- where: phone, token page opened as the wrapped-PAX route (route token "wpax")
- what: the explorer link uses the raw route word, giving an explorer address ending in "/token/wpax", which is not a token address.
- evidence: `apps/wallet/src/widgets/tokenDetail/shell-route.tsx:537-542`
- expected: the link uses the resolved contract address of the token; the native PAX page links to the explorer home of the chain's coin, not to "/token/pax".
- change: `apps/wallet/src/widgets/tokenDetail/shell-route.tsx`
- proof: case "explorer href for wpax is the contract address".

### HOME-22
- severity: wrong-flow
- where: phone and desktop, token page actions
- what: Swap and Receive open without the token, so the user has to pick the token again.
- evidence: `apps/wallet/src/widgets/tokenDetail/TokenActions.tsx:174-195`
- expected: Swap opens with this token as the "from" asset and Receive opens with this token selected, as Send already does.
- change: `apps/wallet/src/widgets/tokenDetail/TokenActions.tsx`
- proof: case "Swap and Receive carry the token".

### HOME-23
- severity: inconsistent
- where: phone and desktop, home rows
- what: token balances use 4 decimals without trimming ("250.0000") while the PAX row uses 6 trimmed decimals ("250").
- evidence: `apps/wallet/src/widgets/portfolio/tokenRows.ts:311`, `apps/wallet/src/widgets/portfolio/tokenRows.ts:339`
- expected: one amount formatter for every row: up to 6 significant decimals, trailing zeros trimmed, followed by the symbol.
- change: `apps/wallet/src/widgets/portfolio/tokenRows.ts`, `apps/wallet/src/widgets/portfolio/holdingBalance.ts`
- proof: case "same formatting for native and token rows".

### HOME-24
- severity: inconsistent
- where: phone and desktop, token page balance and home amounts
- what: large amounts are shown without digit grouping ("123456789.012345 PAX") while fiat values are grouped.
- evidence: `apps/wallet/src/widgets/portfolio/figures.ts:536-541`
- expected: amounts are grouped in the user's locale ("123,456,789.012345 PAX").
- change: `apps/wallet/src/widgets/portfolio/figures.ts`
- proof: case "tokenAmount groups digits"; render shell-token asset detail.

### HOME-25
- severity: inconsistent
- where: desktop, home total
- what: the total is not fitted to its box on desktop and shows the full figure ("$12,345,679,013,888,889,000.00"), while the phone compacts it.
- evidence: `apps/wallet/src/widgets/portfolio/HeroBalance.tsx:78-79`
- expected: the desktop total is fitted the same way as the phone (compact form when it does not fit its column, full value in the accessible name and on hover).
- change: `apps/wallet/src/widgets/portfolio/HeroBalance.tsx`
- proof: render shell-d-home d-home long-values state at 1280.

### HOME-26
- severity: inconsistent
- where: desktop, home
- what: the total is rendered as a second level-1 heading beside the shell's hidden page heading.
- evidence: `apps/wallet/src/widgets/portfolio/HeroBalance.tsx:74`
- expected: one `h1` per page; the total is a `p` (or `div`) with an accessible label "Total balance".
- change: `apps/wallet/src/widgets/portfolio/HeroBalance.tsx`
- proof: case "home has one h1".

### HOME-27
- severity: inconsistent
- where: phone and desktop, token page action row versus home action row
- what: the token page orders actions Send, Receive, Swap while home orders Receive, Send, Swap, Bridge.
- evidence: `apps/wallet/src/widgets/tokenDetail/TokenActions.tsx:174-195`
- expected: the same order on both: Receive, Send, Swap (Bridge where offered).
- change: `apps/wallet/src/widgets/tokenDetail/TokenActions.tsx`
- proof: render shell-token and shell-home side by side.

### HOME-28
- severity: inconsistent
- where: phone and desktop, PAX icon on home and token page versus Receive and Send
- what: home and the token page show a remote brand image for PAX, Receive and Send show the bundled `/wallet/tokens/PAX.png`; the two differ in look.
- evidence: `apps/wallet/src/widgets/portfolio/tokenRows.ts:342`, `apps/wallet/src/widgets/receive/ReceiveWidget.tsx:66`
- expected: PAX uses the bundled `/wallet/tokens/PAX.png` everywhere (through `tokenIconCandidates`).
- change: `apps/wallet/src/widgets/portfolio/tokenRows.ts`, `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx`
- proof: render shell-home and shell-token: the same PAX mark as Receive.

### HOME-29
- severity: inconsistent
- where: phone and desktop, token page cards
- what: labels and notes are hard-coded English (info, security, performance, social, market and precision notes) and the date is fixed to the British format, so they ignore the chosen language and locale.
- evidence: `apps/wallet/src/widgets/tokenDetail/InfoCard.tsx:330-365`, `apps/wallet/src/widgets/tokenDetail/SecurityCard.tsx:398-410`, `apps/wallet/src/widgets/tokenDetail/PerformanceCard.tsx:435-442`, `apps/wallet/src/widgets/tokenDetail/SocialLinks.tsx:201-208`, `apps/wallet/src/widgets/tokenDetail/MarketStatsCard.tsx:262-275`, `apps/wallet/src/widgets/tokenDetail/TokenActions.tsx:201`, `apps/wallet/src/widgets/portfolio/holdingBalance.ts:5-6`
- expected: every label comes from the word catalogue; dates use the user's locale.
- change: the listed files, `apps/wallet/src/widgets/tokenDetail/words.ts`
- proof: case "token page renders in a second locale without English literals".

### HOME-30
- severity: inconsistent
- where: phone and desktop, token page info card
- what: "Network" always reads "Paxeer" whatever the token's chain.
- evidence: `apps/wallet/src/widgets/tokenDetail/InfoCard.tsx:335`
- expected: the network name comes from the token's chain record.
- change: `apps/wallet/src/widgets/tokenDetail/InfoCard.tsx`
- proof: case "network from chain record".

### HOME-31
- severity: inconsistent
- where: phone and desktop, token page market card, PAX
- what: market cap uses a hard-coded circulating supply of 500,000,000 and is shown in full with cents ("$2,229,493,172.86").
- evidence: `apps/wallet/src/widgets/tokenDetail/MarketStatsCard.tsx:220`, `apps/wallet/src/widgets/tokenDetail/MarketStatsCard.tsx:272-273`
- expected: circulating supply from the data source (row hidden when absent); market cap in compact form ("$2.23B").
- change: `apps/wallet/src/widgets/tokenDetail/MarketStatsCard.tsx`
- proof: case "market cap compact, hidden without supply"; render shell-token asset detail.

### HOME-32
- severity: inconsistent
- where: phone and desktop, token page market card
- what: the 24h range reads "24h range unavailable: incomplete coverage" whenever any candle bucket is missing.
- evidence: `apps/wallet/src/widgets/tokenDetail/MarketStatsCard.tsx:246-259`
- expected: the range is computed from the candles that exist when they span at least 20 of the 24 hours; otherwise the row shows "—".
- change: `apps/wallet/src/widgets/tokenDetail/MarketStatsCard.tsx`
- proof: case "range with sparse buckets".

### HOME-33
- severity: inconsistent
- where: phone and desktop, token page position card, zero change
- what: a zero change shows "+$0.00".
- evidence: `apps/wallet/src/widgets/tokenDetail/PositionCard.tsx:113`
- expected: "$0.00" with no sign in secondary text.
- change: `apps/wallet/src/widgets/tokenDetail/PositionCard.tsx`
- proof: case "zero change has no sign".

### HOME-34
- severity: inconsistent
- where: phone and desktop, token page chart card
- what: the change figure next to the price ("+$4,938,271.56") has no period label.
- evidence: `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx:276`
- expected: the change is followed by the selected range ("+$4.94M · 1D").
- change: `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx`
- proof: render shell-token asset detail.

### HOME-35
- severity: inconsistent
- where: desktop, token page chart
- what: the plot keeps the phone height (160) and leaves a large blank area under the chart; the comment says no desktop token exists, but `plot-desktop` (320) and `plot-desktop-narrow` (220) do exist.
- evidence: `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx:285-286`, `apps/wallet/src/theme/tokens.ts:232-234`
- expected: `h-plot desktop:h-plot-desktop-narrow lg:h-plot-desktop` (320 from 1024 wide, 220 below).
- change: `apps/wallet/src/widgets/tokenDetail/TokenDetailWidget.tsx`
- proof: render shell-d-token d-token at 1280 and 1920.

### HOME-36
- severity: polish
- where: phone and desktop, home rows
- what: tokens with no symbol or name show "???" and "Unknown".
- evidence: `apps/wallet/src/widgets/portfolio/tokenRows.ts:313-315`
- expected: the name falls back to the shortened contract address and the symbol is left empty; words from the catalogue.
- change: `apps/wallet/src/widgets/portfolio/tokenRows.ts`
- proof: case "unnamed token row".

### HOME-37
- severity: polish
- where: phone and desktop, home list
- what: only ERC-20 holdings are kept; other token kinds the account holds are dropped without a note.
- evidence: `apps/wallet/src/lib/data/facades/wallet.ts:234`
- expected: kept as is for the list, plus a footnote "Collectibles are not shown here" when the account holds other kinds.
- change: `apps/wallet/src/lib/data/facades/wallet.ts`, `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx`
- proof: case "non-ERC-20 holdings produce the footnote".

## Proposed tasks

### Task A — home token list and empty account
- defects: HOME-1, HOME-2, HOME-3, HOME-5 (home parts), HOME-9, HOME-10 (home rows), HOME-29 (holdingBalance literal), HOME-13, HOME-14, HOME-15, HOME-16 (count), HOME-17, HOME-19, HOME-23, HOME-24, HOME-28 (home), HOME-36, HOME-37 (footnote)
- paths: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx`, `apps/wallet/src/widgets/portfolio/TokenList.tsx`, `apps/wallet/src/widgets/portfolio/TokenTable.tsx`, `apps/wallet/src/widgets/portfolio/tokenRows.ts`, `apps/wallet/src/widgets/portfolio/ManageTokensSheet.tsx`, `apps/wallet/src/widgets/portfolio/holdingBalance.ts`, `apps/wallet/src/widgets/portfolio/holdingTypes.ts`, `apps/wallet/src/widgets/portfolio/useTokenFilters.ts`, `apps/wallet/src/widgets/portfolio/figures.ts`, `apps/wallet/src/widgets/portfolio/words.ts`, `apps/wallet/src/widgets/portfolio/TokenList.test.tsx`
- render views: shell-home, shell-d-home

### Task B — home total, day change and value history
- defects: HOME-4, HOME-8, HOME-16 (note), HOME-25, HOME-26, HOME-37 (data)
- paths: `apps/wallet/src/widgets/portfolio/HeroBalance.tsx`, `apps/wallet/src/widgets/portfolio/PortfolioSide.tsx`, `apps/wallet/src/lib/queries/portfolioValue.ts` (new), `apps/wallet/src/lib/api.ts`, `apps/wallet/src/lib/data/facades/wallet.ts`
- render views: shell-home, shell-d-home

### Task C — token page data, layout and large text
- defects: HOME-5 (token page), HOME-10 (token page), HOME-11, HOME-12, HOME-18, HOME-20, HOME-21, HOME-22, HOME-27, HOME-28 (token page), HOME-29 (token page files), HOME-30, HOME-31, HOME-32, HOME-33, HOME-34, HOME-35
- paths: `apps/wallet/src/widgets/tokenDetail/**`, `apps/wallet/src/lib/queries/tokenDetail.ts`
- render views: shell-token, shell-d-token (including 200 %)

### Task D — token icon sources
- defects: HOME-6, HOME-7
- paths: `apps/wallet/src/lib/security/media-policy.ts`, `apps/wallet/src/app/api/media/route.ts`, `apps/wallet/src/app/api/token-icon/[address]/route.ts`, `apps/wallet/src/lib/token-icons/icons.ts`
- render views: shell-home, shell-d-home

### for kit
- defect: the range control on the token page breaks its labels at 200 % text size ("1/H", "A/LL") (part of HOME-12).
- path: `apps/wallet/src/components/ui/primitives.tsx` (`SegmentedControl`, line 403): labels `whitespace-nowrap`, segments may scroll horizontally inside the control or the control wraps to two rows; never break a label inside a word.
- render views: shell-token asset detail at 390, 200 %.
