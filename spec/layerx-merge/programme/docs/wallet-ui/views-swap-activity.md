# Wallet phone interface — swap, activity and transaction detail

This file specifies seven views of the wallet's phone layout: Swap (tab root), the token chooser (bottom sheet),
the slippage sheet, the quote explanation sheet, swap review with its progress and result page, Activity (tab
root) and transaction detail (page sheet). It is read together with `design-brief.md`: every component, colour
role, type style, motion name and pattern cited by section number is defined there, and the brief's rules apply
wherever this file is silent. All sizes are points at the 375 x 812 frame (top inset 44, bottom inset 34, W = 375);
every rule is written against W.

## Addresses

| View | Kind of surface | Address | Reached from | Left by |
|---|---|---|---|---|
| Swap | tab root | `?screen=swap` (replaceState); no further parameters | tab bar "Swap"; Wallet action tile "Swap"; token detail action tile "Swap" | tab bar (replaceState) |
| Token chooser | bottom sheet, large detent | URL unchanged; history state `{overlay: "token-chooser"}` | Swap pay token button or receive token button; "Change token" in the no-route notice | row or chip tap, X, drag, scrim, Escape, back |
| Slippage | bottom sheet, content height | URL unchanged; history state `{overlay: "slippage"}` | Swap header slippage chip; Swap "Slippage" quote row | "Confirm", X, drag, scrim, Escape, back |
| Quote explanation | bottom sheet, content height | URL unchanged; history state `{overlay: "explain"}` | info mark 16 after a quote label (Swap and swap review) | "Got it", drag, scrim, Escape, back |
| Swap review | page-sheet page (root) | `?screen=swap-review` (pushState) | Swap pinned "Review" or "Swap anyway" | X, "Cancel", drag, back → Swap; Confirm → swap result (replaceState) |
| Swap result (progress, success, failure) | page-sheet page | `?screen=swap-review&page=result` (replaceState of the review entry) | swap review "Confirm swap" | "Done", "Close", X where shown, back → Swap; "Try again" → swap review (replaceState) |
| Activity | tab root | `?screen=transactions` (replaceState) | tab bar "Activity" | tab bar |
| Transaction detail | page-sheet page (root) | `?screen=tx-detail&hash=<hash>` (pushState) | Activity row; swap result "View details"; token detail activity row; send result | X, drag, back; on a cold link back replaces to `?screen=transactions` |

Cold links: `?screen=swap-review` with no frozen quote replaces to `?screen=swap`; `?screen=swap-review&page=result`
with no swap of this session in the journal replaces to `?screen=swap`. Bottom sheets keep the URL of the view
under them (section 5.6). Swap review and transaction detail cover the tab bar; the bottom sheets cover it too
(z 70, section 4.2).

## Swap

**Purpose.** Trade one token for another on the wallet's chain: choose the pair and the amount, read the quote,
then review and sign.

**Layout.** Keyboard closed, 375 x 812.

| Region | Component (brief section) | Size and spacing in points | Content |
|---|---|---|---|
| header band, y 0–100, fixed, z 10 | root header, account switcher (5.2) | row y 44–88, avatar 40 at x 16; trailing node right edge at W − 16 | account button (`aria-label="Accounts"`); trailing slippage chip |
| slippage chip | `Chip` (6.26) with its leading icon slot | 32 drawn, 44 hit; leading sliders icon 16, gap 8, label row-sub-strong | active slippage, "1.50%"; `aria-label="Slippage 1.50%"` |
| pay card, y 112–256, scrolls | swap field card, own markup on the card shape (6.14) | W − 32 x 144, radius 16, `surface.card`, padding 20; rows 20 / 48 / 20 with gaps 8 | row 1: label "You pay" row-sub `text.secondary`. row 2: amount input left, token button right. row 3: fiat row-sub `text.secondary` left, balance text button row-sub `text.secondary` right ("Balance 12.5 PAX") |
| gap, y 256–268 | — | 12 | flip control centred on it |
| flip control, y 244–280, z above both cards | `IconButton` (6.7) disc variant on `action.primary` | disc 36, centre (W / 2, 262); glyph 20 arrows-up-down in `action.on-primary`; hit 44 | `aria-label="Flip tokens"` |
| receive card, y 268–412 | swap field card | as the pay card | label "You receive"; amount read-only; token button; row 3: fiat left, balance right (only when the token is held) |
| notice slot, 24 below the receive card (y 436) | `Notice` (6.41) | W − 32, radius 14, padding 16; 0 or 1 box | price impact warning or danger, no route, quote error, unsupported token |
| quote group, 24 below the notice slot (or the receive card) | `ListGroup` (6.14) of value rows (6.16) | rows 56, separators 1 in the page colour, radius 16; 6 x 56 + 5 = 341 | Route · Rate · Fee · Price impact · Slippage · Minimum received |
| quote footnote, 8 below the group | footnote (6.14) | 14/18 `text.tertiary`, inset 20 | "Quote refreshes in 24 s"; at 10 s or less a text button (6.4) "Refresh quote" in row-sub-strong `action.text` |
| error line, 8 below the group | field error line (6.25) | footnote `status.danger`, leading alert 16 | preflight error ("Not enough PAX for network fees") |
| pinned gradient, y 638–662 | `PinnedActions` (6.6) | 24 tall, transparent → `surface.raised` | — |
| pinned primary, y 662–710, z 30 | `PinnedActions` variant over a tab root + `Button` primary (6.1) block | 48, W − 32; bottom edge 16 above the tab bar top | label per the states table |
| tab bar, y 726–812, z 20 | tab bar (5.1) | 52 + 34 | Swap active |

- Token button (inside the 48 amount row): pill, full radius, height 48, fill `surface.control`; `TokenLogo` (6.34)
  48 flush left (network badge 20, hidden on the default network), 8, symbol body-strong `text.primary`, 4,
  chevron-down 16 `text.secondary`, 12 to the right edge. Pressed `surface.pressed`. Maximum width 50 % of the card's
  inner width; the symbol truncates with an end ellipsis; the amount column never yields.
- Amount input: id `#pax-swap-amount`, `inputmode="decimal"`, accepts `^[0-9]*\.?[0-9]*$`, caret `action.primary`,
  placeholder "0" `text.tertiary`, `aria-label="Amount to pay"`. Type swap-amount 32/38, shrinking to 24 above 8
  characters and to 20 above 11 (section 3); never below 20.
- Receive amount: swap-amount, read-only, animated number change, at most 8 decimals; container `aria-live="polite"`.
- Fixed: header band, pinned area, tab bar. Scrolls: everything from the pay card down, under the header band
  (glass once scrolled, section 4) and behind the pinned button (the gradient clips it). Scroll container fill
  `surface.raised`, padding-top 112, padding-bottom 48 + 16 + 16 + 86 = 166.
- Safe areas: the header pads the top inset; the tab bar pads the bottom inset; the pinned area sits above the tab bar.
- Keyboard open (pay amount focused): tab bar hidden; pinned button bottom 8 above the `visualViewport` bottom
  (ios-keyboard 250); an amount chip row sits 12 above the button: four `Chip`s (6.26) of 32 drawn, 44 hit, "25%",
  "50%", "Max", "Clear", gap 8, inset 16, shown only while the amount field is focused; the focused pay card stays
  16 above the chip row (section 9.18).
- The pinned area is not rendered while a bottom sheet or the review sheet covers the tab.

**Content.**

| Element | Shows | Format and truncation |
|---|---|---|
| Pair | pay and receive tokens; defaults: the first and the third entry of the wallet's swap token list | symbol, end ellipsis |
| Balance | spendable balance of the token on that side | token amount (section 8), up to 6 significant decimals, then the symbol |
| Fiat line | PAX price × amount for PAX; the stablecoin value for a stablecoin side | fiat (section 8), "<$0.01" below one cent, "$0.00" when empty |
| Route | the best quote's protocol label | one line, end ellipsis |
| Rate | output ÷ input of the best quote | "1 PAX ≈ 1.25 USDC"; an invert glyph 16 after the value swaps the direction |
| Fee | quote fee in basis points ÷ 100 | percent, 2 decimals, no sign ("0.30%") |
| Price impact | the quote's price impact | percent, 2 decimals, no sign; above 1 % `status.warning`, above 3 % `status.danger` |
| Slippage | active slippage | percent, 2 decimals ("1.50%") |
| Minimum received | minimum output at the active slippage | token amount + symbol |
| Quote footnote | seconds until the quote refreshes (quotes debounce 600 ms after typing, live 30 s, refresh by themselves) | "Quote refreshes in 24 s" |
| Recovery legs | the swap journal's open intent, one row per leg ("Approval", "Swap leg 1", …) | hash short form (section 8) or "Result unknown" |

Price impact presentation, both on Swap and on swap review: up to 1 % plain; above 1 % the warning notice, value
`status.warning`, pinned "Review"; above 3 % the danger notice, value `status.danger`, pinned destructive "Swap
anyway", and the review needs the "I understand" checkbox.

**States.** The pinned label follows section 9.12 with the thresholds above; one pure function maps the inputs to
the pinned state (`swapButtonState`).

| State | What is shown where |
|---|---|
| Loading (network not ready) | header normal; both cards with skeleton bars (6.45) on `overlay.shimmer-strong`: label 64 x 12, amount 120 x 24, sub 100 x 12; token buttons as a 48 circle + bar 48 x 12; quote group hidden; pinned disabled "Getting best price" with spinner 20 |
| No account or wallet not ready | cards usable; quote group hidden; pinned disabled "Connect wallet" |
| Empty (no amount) | pay "0" `text.tertiary`; receive "0" `text.tertiary`; fiat "$0.00"; quote group hidden; pinned disabled "Enter an amount" |
| Quoting | receive amount skeleton 120 x 12 on the amount row's centre; quote group with skeleton values 72 x 12 right-aligned; pinned loading "Getting best price" (spinner 20 on the primary fill) |
| Ready | all values; pinned primary "Review" (`#swap-review-button`) |
| Insufficient balance | pay fiat line in `status.danger`, "Insufficient PAX" (slot `error.swap.insufficient`); the balance stays; quote group shown when a quote exists; pinned disabled "Insufficient PAX" |
| Price impact above 1 % | warning notice: icon 20 warning, title body-strong "High price impact", callout "This trade moves the price by 1.40%."; impact value `status.warning`; pinned "Review" |
| Price impact above 3 % | danger notice (error fill): title "Very high price impact", callout with the percent; impact value `status.danger`; pinned destructive (6.3) "Swap anyway" |
| No route | info notice "No route found for this pair" with trailing text button "Change token" (opens the receive-side chooser); receive amount "—" `text.tertiary`; quote group hidden; pinned disabled "No route" |
| Quote error (any other message) | error notice with the message and trailing text button "Retry" (refreshes the quote); pinned disabled "No route" |
| Not enough for fees | error line under the quote group "Not enough PAX for network fees"; pinned disabled "Not enough for fees" |
| Unsupported token decimals | no quote is requested; info notice "This token can't be swapped yet"; pinned disabled "No route" |
| Expiring quote | at 10 s or less the footnote becomes the text button "Refresh quote"; at expiry the quote refreshes by itself (quoting picture for the values only) |
| Recovery (an open swap intent in the journal) | the notice slot moves above the pay card (y 112, cards shift down): warning notice title "Swap in progress", callout "1 of 2 steps confirmed" (partial) / "Waiting for confirmation" (pending) / "A step failed" (reverted or failed); 8 below, a `ListGroup` of value rows 48, one per leg: label "Approval" / "Swap leg 1", value hash short form or "Result unknown", trailing status text ("Confirmed" `status.success`, "Reverted" `status.danger`, "Pending" `status.warning`); text button "Check status", and when reverted or failed text button "Start a new swap"; pinned disabled while the intent stands |
| Offline | the shell's offline notice; quote group hidden; pinned disabled "You're offline" (slot `error.swap.offline`) |
| Executing | never on Swap: signing and progress happen in swap review and swap result; returning with an open intent shows Recovery |

**Interactions.**
- Pay or receive token button → token chooser for that side (`aria-label="Select pay token"` / `"Select receive
  token"`).
- Flip → swaps the tokens, clears the amount and the quote; the glyph rotates 180° in 200 ms (none under reduced
  motion).
- Balance text button and chip "Max" → the full spendable balance at full precision into the input; "Max" shows
  selected; disabled at zero balance. "25%" and "50%" → that fraction of the balance in integer base units, written
  at full precision. "Clear" → empties the input.
- Slippage chip and the "Slippage" quote row → slippage sheet.
- Info mark 16 after Fee, Price impact, Slippage and Minimum received (44 hit by the row) → quote explanation with
  that topic.
- Rate invert glyph (16, 44 hit) → swaps the rate's direction.
- "Check status" → re-reads the journal's legs; "Start a new swap" → clears the intent.
- Pinned "Review" / "Swap anyway" → runs the preflight checks (amount, spendable balance, slippage, quote); on
  success the quote freezes (quotes pause) and swap review opens; on failure the first error shows as the error line
  under the quote group and nothing opens.
- Tab bar: visible; covered by every sheet; hidden while the keyboard is open.
- Focus order: Accounts → slippage chip → pay token → pay amount → balance → flip → receive token → quote info marks
  → "Refresh quote" → pinned button → tab bar.
- Live region: the receive amount announces a new quote ("You receive 1.25 USDC").

**Acceptance.**
1. Pay card top at 112; both cards 144 tall, gap 12; flip disc 36 centred at y 262 on `action.primary`.
2. Token button 48 tall with a 48 logo; amount text never under 20.
3. Pinned button bottom at y 710; with the keyboard open it sits 8 above the keyboard, the chip row 12 above it, no tab bar.
4. Empty: disabled "Enter an amount"; no quote group.
5. Case "swap filled" (amount 1): receive shows 1.25, six quote rows of 56, pinned "Review" enabled.
6. Case "swap insufficient" (amount 100000): danger line and disabled "Insufficient PAX".
7. Case "swap quote unavailable": info box "No route found for this pair" with "Change token"; pinned "No route".
8. Impact 1.5 % shows the warning box and "Review"; impact 3.5 % shows the danger box and "Swap anyway".
9. Header chip reads the active slippage ("1.50%" at the default); case "swap settings" opens the sheet through `header [aria-label^="Slippage"]`.
10. No horizontal scroll at 320 to 430; every control hit is at least 44.

## Token chooser

**Purpose.** Pick the pay or the receive token. One shared component, `TokenChooserSheet`, used by both sides.

**Layout.**

| Region | Component (brief section) | Size and spacing in points | Content |
|---|---|---|---|
| sheet | bottom sheet, large detent (4.1) | top at 54, height viewport − 54 (758), `surface.base`, radius 16 top corners | — |
| grabber, y 64–68 | grabber (6.51) | 28 x 4 | — |
| header, y 78–134 | bottom-sheet header (6.51) | 56; title-3 centred; trailing close 44 hit centred at W − 28 | "You pay" / "You receive" (slot `swap.chooser.title.<side>`); close `aria-label="Close token selector"` |
| search, y 134–182, fixed | `SearchField` sheet variant (6.22) | 48, radius 4, W − 32 | placeholder "Search name, symbol or address"; id `#pax-swap-token-search` on both sides |
| popular chips, y 194–226, fixed | `Chip` (6.26) with leading logo 20 | 32 drawn, 44 hit, gap 8, inset 16, horizontal scroll, no scrollbar | the first 4 tokens of the swap token list that are not on this side |
| list, from y 238, scrolls | token rows of 64 (section 9.13) | rows 64 on the sheet, no card, inset 16; pressed: full-width `surface.card` | `TokenLogo` 40 (badge 16); name body-strong + sub row-sub "PAX · Native"; trailing balance body-strong + fiat row-sub (pay side, and held tokens on the receive side) |
| bottom pad | — | inset 34 + 16 | — |

- Fixed: grabber, header, search, chips. Scrolls: the list.
- Keyboard open: the list's height shrinks to the `visualViewport`; search and chips stay fixed.

**Content.**

| Element | Shows | Format and truncation |
|---|---|---|
| Pay list | PAX plus every token held with a non-zero balance; when none, the swap token list | sorted by fiat value, highest first |
| Receive list | the token catalogue: top tokens, launchpad tokens and the swap token list (cached for 1 h) | catalogue order |
| Tag | "Stable", "Native" or "Launchpad" | in the sub line after " · " |
| Name | token name | one line, end ellipsis; the balance never truncates |
| Balance | balance + fiat | token amount and fiat (section 8) |
| Search | filters by name or symbol (case-insensitive), or by an exact address (`0x` + 40 hex) | debounce 250 ms |

**States.**

| State | What is shown where |
|---|---|
| Loading | 6 skeleton rows of 64: circle 40, bars 120 x 12 and 64 x 12, right bar 64 x 12 |
| Empty search result, and a pasted address that matches no listed token | `EmptyState` (6.48) 32 below the chips: disc 80 accent with a search glyph, title-3 "No tokens found", callout "Try a name, symbol or address" |
| Error (catalogue) | error notice (6.41) with the message and trailing text button "Retry"; cached rows stay above it when present (section 9.11) |
| Selected | the token on this side shows a trailing tick 20 `action.text`; the other side's token is listed, and picking it flips the pair |
| Offline | cached rows; else the error notice with "You're offline" |

**Interactions.**
- Row tap or chip tap → sets the token, closes (200 ms), focus returns to the token button that opened it.
- Close, drag down more than 25 %, scrim tap, Escape, back → closes with no change.
- Focus order: close → search → chips → rows. Rows are buttons named "<name>, balance <amount>".

**Acceptance.**
1. Sheet top at 54; search 48 tall at y 134; 4 chips at y 194.
2. Rows 64 tall; the selected token shows a tick.
3. A nonsense query and a pasted unknown address both show "No tokens found".
4. Both sides are searchable; case "swap output token sheet" finds "You receive" then "TESTLONG".
5. Case "swap token sheet" opens through `[aria-label="Select pay token"]`.

## Slippage

**Purpose.** Set the slippage tolerance of the swap.

**Layout.** Content height: 24 + 56 + 42 + 16 + 36 + 16 + notice (0–74) + 24 + 48 + 16 + 34.

| Region | Component (brief section) | Size and spacing in points | Content |
|---|---|---|---|
| grabber | grabber (6.51) | 28 x 4 at 10 | — |
| header | bottom-sheet header (6.51) | 56; title-3 centred; trailing close 44 hit | "Slippage"; close `aria-label="Close swap settings"` |
| help | callout `text.secondary` | W − 32, 2 lines (42) | "Your swap is cancelled if the price moves more than this." |
| presets, 16 below the help | `SegmentedControl` (6.28) | 36 tall, 5 equal slots of (W − 32)/5 = 68.6 | "0.25%" "0.5%" "1%" "2%" "Custom" |
| custom field | custom slippage field (9.13) in the "Custom" slot | 36, radius 10, `surface.control`, `inputmode="decimal"`, suffix "%" | replaces the "Custom" label while that slot is active |
| notice slot, 16 below the presets | `Notice` (6.41) or error line (6.25) | W − 32 | see states |
| pinned | `Button` primary (6.1) | 48, W − 32; bottom 16 above the bottom inset; with the keyboard 8 above it | "Confirm" |

- The sheet does not scroll at its content height; the keyboard lifts the pinned button only.

**Content.** Valid range 0.01 % to 5 % (1 to 500 basis points); the custom field takes 2 decimals; the default
slippage is 1.50 %. When the active value equals a preset, that slot is selected. When it does not (the default
1.50 % among them), the "Custom" slot shows the field with that value ("1.50") and no preset is selected.

**States.**

| State | What is shown where |
|---|---|
| Preset selected | slot fill `surface.control`, label row-sub-strong `text.primary`; other slots no fill, `text.secondary` |
| Custom value active | the field in the "Custom" slot with the value; no preset selected |
| Custom empty | placeholder "0.00" `text.tertiary`; Confirm disabled |
| Low (below 0.5 %) | warning notice "Your swap may fail at this tolerance." |
| High (above 3 %) | warning notice "High tolerance: you may get a worse price." |
| Invalid (below 0.01 or above 5) | error line "Enter 0.01% to 5%"; Confirm disabled |
| Unchanged | Confirm enabled; it closes with no effect |

**Interactions.**
- Preset tap → selects it (selection slides 200 ms).
- "Custom" tap → the field, autofocus, keyboard; Confirm rides 8 above the keyboard.
- Confirm → applies the value, the quote refreshes with it, the header chip shows it, the sheet closes.
- Drag, scrim, close, Escape, back → discard.
- Focus order: close → presets → field → Confirm.

**Acceptance.**
1. Five slots of 68.6 x 36 labelled 0.25%, 0.5%, 1%, 2%, Custom.
2. At the default the "Custom" slot holds "1.50" and no preset is selected.
3. Case "swap slippage custom" (Custom, 7) shows "Enter 0.01% to 5%" and a disabled Confirm.
4. 0.25 % shows the low warning; 4 % shows the high warning.
5. The Confirm button's bottom clears the bottom inset by 16.

## Quote explanation

**Purpose.** Explain one quote term.

**Layout.**

| Region | Component (brief section) | Size and spacing in points | Content |
|---|---|---|---|
| grabber | grabber (6.51) | 28 x 4 at 10 | — |
| header | bottom-sheet header (6.51) | 56; leading info glyph 20 + title-3 | "Price impact", "Fee", "Slippage" or "Minimum received" |
| text | callout `text.secondary` | W − 32, 2 to 4 lines | wording slot `swap.info.<topic>` |
| button, 24 below the text | `Button` primary (6.1) | 48, W − 32; bottom 16 above the bottom inset | "Got it" |

**Content.** Static wording per topic; no data.

**States.** One state per topic.

**Interactions.** "Got it", drag, scrim, Escape, back → close; focus returns to the info mark. Focus order: title →
"Got it".

**Acceptance.**
1. Each of the four info marks opens its topic.
2. "Got it" closes the sheet.

## Swap review, progress and result

**Purpose.** Show exactly what will be signed, sign it, then follow the swap journal to its result.

**Layout (review, `?screen=swap-review`).**

| Region | Component (brief section) | Size and spacing in points | Content |
|---|---|---|---|
| header band, y 54–110 | `SheetHeader` (6.50) | 56; X leading centred at x 28 (44 hit) | nav-title "Review swap" |
| hero logos, y 134–198 | `TokenLogoPair` | two `TokenLogo` 64, the receive logo over the pay logo, offset 40 (overlap 24), ring 2 `surface.raised`; group 104 wide, centred | — |
| amount, y 214–244 | title-2 | 24/30, centred, tabular | "1.25 USDC" (receive) |
| sub, y 248–269 | callout `text.secondary` | centred | "for 1 PAX · $0.44" |
| facts, y 293–635 | `FactsCard` (6.42) | 7 rows of 48 + 6 separators | Rate · Route · Fee · Price impact · Slippage · Minimum received · Network ("Paxeer") |
| notice, 16 below | `Notice` (6.41) | W − 32 | price impact warning or danger; an error notice (title, reason, tip) when a previous attempt failed |
| consent, 16 below (price impact above 3 %) | `Checkbox` (6.32) row | 44 | "I understand I may lose value" |
| error line, 8 below | error line (6.25) | — | preflight or execution error |
| footnote, 12 above the pair | footnote (6.6) | 14/18 `text.tertiary`, centred | "Quote expired" (only then) |
| pinned pair, y 714–762 | `PinnedActions` (6.6) + `ButtonPair` (6.5) | 48; (W − 40)/2 each, gap 8; destructive: gap 12 | "Cancel" / "Confirm swap"; above 3 % the right button is destructive (6.3) |

- Content scrolls under the band (glass on scroll) and under the 24 gradient; padding-bottom 48 + 16 + 16 + 34.
- The page sheet tops at 54; Swap behind is scaled 0.94 (section 4); the tab bar is covered.

**Layout (result, `?screen=swap-review&page=result`).** Same sheet and band; the band shows no controls while the
swap is in progress, and the X otherwise. Content: disc 80 (6.35) centred 40 below the band, title-2 24 below it,
callout 12 below, then the facts or notice block 24 below, then the pinned area. It follows section 7.4.

**Content.**
- The review shows the frozen quote: pair, amount, slippage, recipient and expiry, formatted as on Swap.
- "Confirm swap" signs through the wallet's signer for embedded, self-custody and injected accounts alike. For a
  self-custody wallet the review registers with the wallet's approval interface exactly the request it shows, once;
  that request then signs with no second prompt. An injected wallet shows its own prompt. The proof prompt (section
  9.2) opens before signing when the wallet's signing path needs it (section 7.3).
- A switch of account or chain between review and signing stops the write; the review shows the error line.
- The approval leg, when needed, runs first (journal kind "Approval"), then the swap legs.
- Progress reads the journal: pending, partial, confirmed, reverted or failed, with the completed legs.
- Success amounts are verified from the receipt; until then they show the estimate with the footnote "Estimated".
- Errors are classified as gas, revert, timeout or rate limit, each with a title, a reason and a tip.

**States.**

| State | What is shown where |
|---|---|
| Review ready | as the review layout |
| Quote expired while reviewing | footnote "Quote expired"; pinned pair "Cancel" / "Refresh quote" (refreshes, refreezes; the facts update with a 200 cross-fade) |
| Signing (wallet prompt open) | "Confirm swap" loading (spinner 20); "Cancel" disabled; the sheet does not drag; X disabled |
| Offline at Confirm | error line "You're offline"; "Confirm swap" disabled |
| Progress (result page) | disc 80 accent + spinner 32; title-2 "Swapping"; callout "Approving PAX" (approval leg) / "Step 2 of 2" (partial) / "1 PAX → 1.25 USDC"; no buttons; no X; shown at least 600 ms |
| Success | disc 80 success soft + tick 40; title-2 "Swap complete"; `FactsCard`: You paid, You received (footnote "Estimated" until verified), Route; hash row (9.8) in its own group; pinned "Done" + text button "View on explorer"; text button "View details" under the hash group; no toast |
| Failure: revert or failed | disc 80 danger soft + cross 40; title-2 = the error title; error notice with reason and tip; the leg list (as Swap's recovery) when legs exist, showing which step reverted; pinned pair "Close" / "Try again" |
| Failure: not enough for fees | disc 80 danger soft + cross 40; title-2 "Not enough PAX for fees"; `FactsCard` Remaining (value `status.danger`) / Required; pinned pair "Close" / "Get PAX" (opens the explorer) |
| Timeout | disc 80 warning soft + spinner 32; title-2 "Still waiting"; info notice "The network hasn't confirmed yet."; pinned pair "Close" / "Check status" |
| Rate limited | alert dialog (6.43) over the sheet: title-3 "Too many requests", body, buttons "Retry" (re-reads the journal) / "Close" |

**Interactions.**
- X, "Cancel", drag, back on the review → Swap with the quote unfrozen.
- "Confirm swap" → signing → result page (replaceState) with progress; success replaces progress with a 200
  cross-fade.
- "Done" → acknowledges the journal entry, clears the amount, closes the sheet to Swap.
- "Close" on a failure → Swap; its recovery notice stays while the journal holds the intent.
- "Try again" on a swap failure → clears the failed intent, refreshes the quote, returns to the review (replaceState).
- "Check status" and "Retry" → re-read the journal.
- "View on explorer" → the explorer page of the hash; "View details" → transaction detail of the hash.
- Hash row copy → tick 20 `status.success` for 1500 ms + toast "Copied".
- The consent checkbox gates "Confirm swap" above 3 %.
- Focus order (review): X → facts info marks → checkbox → Cancel → Confirm. On the result page focus moves to the
  title (`tabindex=-1`), and a live region announces it.
- The sheet is `role="dialog"`, `aria-modal="true"`, labelled by its title.

**Acceptance.**
1. Band at 54–110; logo pair 64 at y 134, offset 40; facts 7 rows of 48.
2. Pinned pair bottom at 762; no tab bar.
3. Case "swap confirmation": `#swap-review-button` opens the review showing "Confirm swap".
4. Price impact 3.5 %: the right button is destructive and disabled until the checkbox is on.
5. Confirm moves to `?screen=swap-review&page=result` and shows "Swapping" for at least 600 ms.
6. Success shows the hash row with copy and explorer buttons, "Done" and "View on explorer".
7. Each journal outcome (confirmed, reverted, failed) and each error kind (gas, revert, timeout, rate limit) shows its picture.
8. A self-custody wallet signs the reviewed swap with no second approval prompt.

## Activity

**Purpose.** The account's history: native transactions and token transfers, in two sections.

**Layout.**

| Region | Component (brief section) | Size and spacing in points | Content |
|---|---|---|---|
| header band, y 0–100 | root header, account switcher (5.2) | as Swap | account button; no trailing control |
| section tabs, y 100–144, sticky under the band | `UnderlineTabs` (6.56) | 44; headline 20/600; gap 24; inset 16 | "Transactions" · "Transfers" (`role="tablist"`) |
| day heading, y 168–190 | date heading (6.10) | body-strong `text.secondary` at x 16; 24 above the group, 12 above its first card | "Today" |
| first row card, y 202–274 | activity row card (6.10) | W − 32 x 72, radius 16, pitch 80 | see content |
| further groups | — | 24 between a group's last card and the next heading | "Yesterday", "Mon, 30 Nov", "30 Nov 2025" |
| loading tail | skeleton rows (6.45) | 2 x 72 at pitch 80 | while the next page loads |
| end footnote | footnote | 28 below the last card, centred | "No more activity" |
| tab bar, y 726–812 | tab bar (5.1) | 52 + 34 | Activity active |

- Row card anatomy: logo 40 (token) or disc 40 (native: arrow glyph 20 on `surface.control`) at inset 16 with a
  status badge 16 (send arrow, receive arrow, swap, approve, cross, spinner); 12; title body-strong ("Sent",
  "Received", "Swap", "Approval", "Contract call"); sub row-sub `text.secondary` ("To 0x1dE2...10f7" / "From …");
  trailing amount body-strong, signed ("+" in `status.success` incoming, "−" U+2212 in `text.primary` outgoing), and
  fiat row-sub below it when a price exists, else the time footnote.
- Fixed: header band, tabs, tab bar. Scrolls: the groups. Scroll padding-bottom 86 + 24.

**Content.**

| Element | Shows | Format and truncation |
|---|---|---|
| Pages | the account's transactions and token transfers, 20 per page, both cursors; done when both are exhausted | next page requested at 400 from the end (section 7.1) |
| Direction | outgoing when the sender is the active account | sign and colour |
| Amount | value in token units | up to 6 significant decimals (section 8); never truncated |
| Fiat | PAX price for PAX; 1 : 1 for stable tokens; otherwise none | fiat (section 8) |
| Counterparty | the other address | row short form (section 8) |
| Day group | rows by local day | headings and times per section 8 (relative under one hour, then the 24 h clock) |
| Pending rows | the open intents of this account's swap journal | pending variant (section 9.7), at the top of "Today" |
| Last update | time of the last successful read | "last updated 14:05" |

The chosen section is held per session (session storage, read and written inside try/catch; the page works
without it).

**States.**

| State | What is shown where |
|---|---|
| Loading (first) | tabs drawn; heading bar 64 x 12 at y 168; 6 skeleton row cards of 72 at pitch 80 |
| Empty | `EmptyState` (6.48) 32 below the tabs: disc 80 accent with the activity glyph; title-3 "No transactions yet" / "No token transfers yet"; callout "Your on-chain activity will appear here" |
| Failed, no cache | error notice 24 below the tabs: title "Could not load activity", trailing text button "Retry" |
| Failed, cached rows | rows stay; the notice with "Retry" above the first heading; footnote 8 below it "last updated 14:05" |
| Offline | as failed with cache, notice wording "You're offline" |
| Pending row | badge spinner 16 on warning soft; sub "Pending" `status.warning`; first in "Today"; polls every 8 s; on confirmation the row cross-fades (200) to the normal row and the toast "Swap confirmed" fires (slot `toast.tx-confirmed`) |
| Failed row | badge cross 16 on danger soft; sub "Failed" `status.danger`; amount `text.tertiary`, no strikethrough |
| Paging | tail of 2 skeleton rows; a failed page shows an inline error notice with "Retry" in place of the tail |

**Interactions.**
- Tab tap → switches the section; the underline moves in 200 ms; the list scrolls to the top.
- Row tap → transaction detail (`?screen=tx-detail&hash=<hash>`, pushState).
- No pull-to-refresh; the list reads again when the page regains focus.
- Tab bar re-tap scrolls to the top (section 5.1).
- Focus order: Accounts → tabs → rows → tab bar. Row name "Sent 1.5 PAX to 0x1dE2...10f7, 14:05, pending"
  (status last).

**Acceptance.**
1. Tabs at y 100–144; "Today" heading at y 168; first card at y 202, 72 tall, pitch 80.
2. Incoming amounts green with "+"; outgoing `text.primary` with "−".
3. Case "transactions with rows" finds "Sent"; case "token transfers" switches through `button:has-text("Transfers")`.
4. Case "transactions without rows" shows "No transactions yet".
5. Case "activity failed list" (transactions read 503) shows "Retry".
6. Scrolling near the end loads 20 more under a 2-row skeleton tail.
7. An open swap intent shows a pending row at the top of "Today".

## Transaction detail

**Purpose.** The facts of one transaction.

**Layout.**

| Region | Component (brief section) | Size and spacing in points | Content |
|---|---|---|---|
| header band, y 54–110 | `SheetHeader` (6.50) | 56; X leading centred at x 28 | nav-title "Sent" / "Received" / "Swap" / "Contract call" |
| hero, y 134–198 | `TokenLogo` (6.34) 64 + badge 20 (direction) | centred | — (pending and failed: `IconDisc` 80, y 134–214) |
| amount, 16 below | title-2 | centred, signed, tabular | "−1.5 PAX" |
| fiat, 4 below | callout `text.secondary` | centred | "$0.66" |
| facts, 24 below | `FactsCard` (6.42) | rows 48 | Date · Status ("Confirmed" `status.success` / "Pending" `status.warning` / "Failed" `status.danger`) · To or From (address short form + copy 16) · Network "Paxeer" · Network fee |
| hash, 24 below | `ListGroup` + transaction-hash row (6.62, 9.8) | 56 | "Transaction" · hash short form · copy 20 · external 20 (each 44 hit) |
| gas, 24 below | `ListGroup` with eyebrow "Gas" | value rows 48 + a `Progress` (6.47) row | gas used / limit with the utilisation bar (4 tall); gas price |
| token transfers, 24 below | `ListGroup` with eyebrow "Token transfers" | compact activity rows of 56 in the group | one row per transfer |
| pinned, y 714–762 | `PinnedActions` (6.6) + `Button` primary (6.1) | 48, W − 32 | "View on explorer" |

- Content scrolls under the band (glass on scroll) and the gradient; padding-bottom 48 + 16 + 16 + 34.
- The tab bar is covered; there is no other close button than the X.

**Content.** Date, fee, gas used and gas price use the wallet's transaction formatters; the counterparty label and
the revert reason come from the transaction record. The detail reads again every 4 s while the status is pending.
The explorer action opens the explorer's page of the hash.

**States.**

| State | What is shown where |
|---|---|
| Loading | band; hero circle 64 skeleton; bars 120 x 24 and 80 x 12 centred; `FactsCard` with 5 rows of skeleton values 72 x 12 |
| Error | error page (9.11): disc 80 danger soft + alert 40; title-2 "Could not load transaction"; callout; pinned "Try again" (reads again, loading state) + text button "View on explorer" |
| Pending | disc 80 warning soft + spinner 32; title-2 "Pending"; facts; hash row; polls every 4 s; on confirmation cross-fades (200) to the confirmed hero and a toast fires; "Speed up" hidden |
| Confirmed | as the layout |
| Failed | disc 80 danger soft + cross 40; error notice titled "Revert reason" with the reason; facts; hash row; pinned pair "View on explorer" (secondary) / "Try again" (primary) for a failed native or token send; other failed kinds keep the single "View on explorer" |
| Offline | cached data with the footnote "last updated <time>" under the facts; with no cache, the error page |

**Interactions.**
- X, drag down from the band, back → close; on a cold link back replaces to `?screen=transactions`.
- Copy (address, hash) → tick 1500 ms + toast "Copied".
- External icon and the pinned button → explorer.
- "Try again" (failed send) → the send page sheet over this sheet at the prefilled send entry of
  `views-send-receive.md`, section `## Prefilled send entry`: token (native or contract), recipient, amount in token
  units with no rounding, and the chain id of the transaction, taken from the transaction record.
- Transfer row tap → closes the sheet and pushes the token detail of that token.
- Focus order: X → facts copy controls → hash copy → external → transfer rows → pinned. Hash row copy name "Copy
  transaction hash".

**Acceptance.**
1. Band at 54–110; logo 64 at y 134; facts rows 48.
2. Hash row 56 with two buttons of 44 hit; copy shows a tick and "Copied".
3. Pinned button bottom at 762; no "Close" button; no tab bar.
4. Pending shows the warning disc and stops polling on confirmation.
5. A failed send shows "Try again"; with all four values valid it opens the send review with them filled.
6. Case "transaction detail" opens from `button:has-text("Sent")` and finds "Transaction".

## Preconditions

- The shell's route registration: `swap` and `transactions` as tab roots, `swap-review` as a page sheet with parent
  `swap` and page `result`, `tx-detail` as a page sheet with parent `transactions`; bottom-sheet history entries
  through the shell's overlay call.
- The shell's root header accepts one trailing node (a chip, right edge W − 16) and places `PinnedActions` over a
  tab root (bottom edge 16 above the tab bar, 8 above the keyboard, hidden under sheets).
- The kit: `Chip` leading icon slot, `IconButton` disc variant on `action.primary`, `TokenLogoPair`, `PinnedActions`
  variant over a tab root, and the components of section 6 cited above.
- The wallet's approval interface for self-custody signing: a flow's review registers exactly the request it shows,
  which then signs once with no further prompt; every other signing request raises an approval prompt.
- The prefilled send entry of `views-send-receive.md` (`## Prefilled send entry`): `?screen=send` with `token`, `to`,
  `amount` and `chain`, validated as if typed.

## Slots for the wallet's own assets and wording

| Slot | Size | What fills it |
|---|---|---|
| `token-logo` | 20, 40, 48, 64 | the token's logo; fallback the symbol's initial on `surface.control` |
| `network-badge` | 20 on 48 and 64, 16 on 40 | the network mark; hidden on the default network |
| tab and row glyphs (sliders, arrows-up-down, invert, info, swap, approve, send arrow, receive arrow, cross, spinner, activity, search, external, copy) | 16, 20, 40 | the wallet's icon set |
| area below the Swap quote group | — | nothing; the quote group and its footnote end the page |
| Route quote row trailing | value row 56 | the route's value as plain text; no chooser |
| slippage sheet area above the presets | 2 lines | the help callout |
| pay card sub-row leading | 20 | the fiat text only |
| amount chip row, fourth chip | chip 32 | "Clear" |
| Activity header trailing slot | 36 | empty |
| transaction detail hero | logo 64 + badge 20 | `token-logo` and `network-badge` |
| empty-state discs (chooser, Activity) | disc 80 | accent disc with the search or activity glyph |
| `swap.chooser.title.<side>` | title-3 | "You pay", "You receive" |
| `swap.info.<topic>` | callout, 2 to 4 lines | the explanation of price impact, fee, slippage, minimum received |
| `error.swap.insufficient`, `error.swap.offline` | pinned label, fiat line | "Insufficient <symbol>", "You're offline" |
| `toast.tx-confirmed` | toast 56 | "Swap confirmed" |
| `empty.transactions`, `empty.transfers` | title-3 + callout | "No transactions yet" / "No token transfers yet", "Your on-chain activity will appear here" |
