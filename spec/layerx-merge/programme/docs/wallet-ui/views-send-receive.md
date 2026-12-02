# Wallet phone interface — send and receive

This file specifies the send flow and the receive sheet of the wallet's phone layout: the send page sheet frame,
the prefilled send entry, the token step, the recipient step with its contact chooser, the scanner, the amount step,
review and confirmation, the network fee sheet, progress and result, and receive (network list and address page).
It is read together with `design-brief.md`; section numbers below (for example "6.50") are that brief's sections,
and kit additions are named by their kit name. Units are points, frame 375 x 812 (status area 44, bottom inset 34),
W = column width. Wording slots are keys of the wallet's copy (section 8); a quoted string after a slot is its text.

## Addresses

| View | Kind of surface | Address | Reached from | Left by |
|---|---|---|---|---|
| Send page sheet frame | page sheet | `?screen=send[&token=<pax or contract>][&to=<0x…>][&page=<step>]` | home Send tile, token detail Send, transaction detail and activity "Try again", deep link | X on the root, drag > 120, history back, Done or Close on the result |
| Prefilled send entry | entry into the send page sheet | `?screen=send&token=<t>&to=<address>&amount=<decimal>&chain=<chainId>` | "Try again" on a failed send (result page, transaction detail, activity row), any prefilled link | opens one of the steps below |
| Send — token step | page sheet (root) | `?screen=send` | opening the send sheet without a valid `token` | X, drag, back |
| Send — recipient step and contact chooser | page-sheet page | `?screen=send&page=to` | token row tap; deep link with `token` | back chevron (pop) |
| Scanner | overlay (page-sheet geometry, second sheet level) | URL unchanged; history state `{overlay:'send-scanner'}` | scan icon in the recipient field | X, drag > 120, back, a successful read |
| Send — amount step | page-sheet page | `?screen=send&page=to/amount` | Next or a row tap on the recipient step; a scan with an amount; deep link with `token` + `to` | back (pop), recipient row or pencil (pop) |
| Send — review and confirmation | page-sheet page | `?screen=send&page=to/amount/review` | Review on the amount step; a fully valid prefilled entry | Back or Cancel (pop), Confirm → progress and result |
| Network fee sheet | bottom sheet | URL unchanged; history state `{overlay:'send-fee-info'}` | info icon on the amount step's fee footnote or on the review's fee row | drag, scrim, X, Escape, back |
| Send — progress and result | page-sheet page | `?screen=send&page=result` (replaceState) | Confirm on review; reload with a stored transfer | Done or Close (the sheet closes), drag on the band, Try again (prefilled send entry) |
| Discard prompt | action sheet (bottom sheet) | URL unchanged; history state `{overlay:'discard'}` | dismissing the send sheet with unsent input | Discard, Keep editing, drag, scrim |
| Receive — network list | page sheet (root, more than one network) | `?screen=receive` | home Receive tile, deep link | X, drag, back |
| Receive — address page | page sheet (root, one network) or page-sheet page (more than one) | `?screen=receive` (one network); `?screen=receive&page=qr/<chainId>` (more than one) | home Receive tile; network row tap or row QR icon | X (root) or Back (pushed), drag, back |

## Send page sheet frame

**Purpose.** One page sheet holds the whole send flow in the order token → recipient → amount → review → result.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Behind | page under the sheet (4, 7.9) | page scaled 0.94, top 44, radius 10; peek strip y 44–54 | strip fill `surface.control`; the tab bar is covered |
| Sheet | page sheet (4) | top 54, top radius 10, z 40 | fill `surface.raised` |
| Header band | `SheetHeader` (6.50) | y 54–110 (band 56) | root: X centred at x 28; pushed: back chevron centred at x 28; nav-title centred |
| Content | step content | from y 110; scrolls inside the sheet; bottom pad 48 + 16 + 16 + inset (6.6) | the step named by `page` |
| Pinned | `PinnedActions` (6.6) | buttons y 714–762 at 812 | the step's buttons |

- Fixed: the header band and the pinned area. The content scrolls between them, under the pinned area's 24 gradient.
- Safe areas: the sheet pads the bottom inset; the pinned buttons sit 16 above it.
- Keyboard open: the pinned area rides 8 above the `visualViewport` bottom (4.3, 9.18).

**Content.**
- Navigation: `navigate({name:'send', token?, to?})` writes `?screen=send[&token=<pax|contract>][&to=<0x…>]` with pushState.
- Steps are sheet pushed pages: `page=to`, `page=to/amount`, `page=to/amount/review`, each a pushState entry. The
  result is `page=result`, written with replaceState.
- Cold deep links build the history as root + pushes:
  - `token` valid → root, with `page=to` pushed.
  - `token` and `to` valid → root, with `page=to/amount` pushed and the recipient filled.
  - `to` only → root, with the recipient held in form state; choosing a token goes straight to `page=to/amount`.
  - `to` invalid → stops at `page=to` with the value in the field and its error line.
  - `page=result` with no stored transfer → replace to `?screen=send`.
  - With `amount` and `chain` as well, `## Prefilled send entry` governs and rules over the lines above.
- `token` is matched by `matchPreselect` (`widgets/send/SendWidget.tsx`); an unknown token opens the root.
- Form state lives in one provider (`SendFlowProvider`) mounted for the life of the sheet; steps never remount it. It
  holds the token, `to`, `recipientLabel`, `amount`, loading, error, fee preview, scan handling, the submitted transfer
  and reload recovery (`readSubmittedTransfer`).
- The flow's context key is account : chain : network : write epoch.

**States.**
- Context changed (the key differs from the one the form was filled under): the frame pops to `page=to/amount` and shows
  an error `Notice` (6.41) "The wallet or network changed. Review the request again before sending."
- Dirty and dismissed (`to` or `amount` non-empty, no transfer submitted, and X, drag or back past the root): `ActionSheet`
  (6.44, 5.4 rule 2) with "Discard" (destructive; clears the form and closes the sheet) and "Keep editing" (the sheet
  stays). Slots `send.discard`, `send.keepEditing`.
- Result showing: dismissing never asks; it runs `onDone(terminal)`, which clears the stored transfer only when it is
  terminal.
- Signed out or wallet not ready: the shell does not render the send sheet.

**Interactions.**
- X and drag on the root (drag > 120 or faster than 800 pt/s from the band) close the sheet. Closing calls
  `history.go(-n)`, n = the send entries pushed this session (counted by the sheet host); with n = 0 (cold) it does
  `replace('?screen=portfolio')` (5.4 rule 1).
- Back on a pushed step = `history.back()`; the Android hardware back is the same.
- Transitions: sheet-present 400, sheet-dismiss 250, push 350, pop 300 (5.5).
- Focus: on open, focus moves to the header title (`tabindex=-1`); on close, focus returns to the trigger tile.
- The sheet is `role="dialog"`, `aria-modal="true"`, `aria-labelledby` = the header title. X has the accessible name
  "Close".

**Acceptance.**
1. The sheet top is at y 54 with radius 10; the page behind is scaled and its strip shows at y 44–54.
2. The header band is 56; the X centre is at x 28; the title is centred.
3. No tab bar is visible.
4. `?screen=send&token=pax` shows the recipient step, and back returns to the token list.
5. Dismissing with an amount typed shows the Discard / Keep editing action sheet.
6. Named case: a context-key change on review pops to the amount step with the error box.

## Prefilled send entry

**Purpose.** The one entry for "Try again" on a failed send (progress and result page, transaction detail, activity row)
and for any prefilled send.

**URL form.** `?screen=send&token=<t>&to=<address>&amount=<decimal>&chain=<chainId>`

| Parameter | Value | Validation (exactly as if typed) |
|---|---|---|
| `token` | `pax` or a token contract address, lowercased | `matchPreselect` against `useSendableTokens`; precision via `readTokenPrecision` |
| `to` | a 0x address, lowercased | `validateEvmAddress` |
| `amount` | a decimal string in token units, `^\d+(\.\d+)?$`, no grouping | `validateTokenAmount` (decimals, > 0), then `validateSpendableBalance` |
| `chain` | the decimal chain id of the network the send was made on | equals both the active network's `chainId` and the wallet chain |

- The route parser (`parseRouteUrl` with `SHELL_ROUTE_NAMES`) accepts `amount` and `chain` for `screen=send` only and
  drops them on every other route.
- Builder: `sendRetryRoute(transfer)` (`domains/shell/index.ts`) returns `{name:'send', token, to, amount, chain}`.
  - The progress and result page builds it from the stored submitted-transfer identity and the form state.
  - Transaction detail and the activity row build it from the transaction record: token = native or contract; amount =
    the formatted value in token units, unrounded.

**Opening step.** The flow builds the history as root + pushes (the cold deep link rule of the frame). Values are
validated in the order chain → token → to → amount, exactly as when typed.

| Condition | Opens at | Kept |
|---|---|---|
| all four present and valid | review (`page=to/amount/review`); the fee preview starts at once; nothing is sent without Confirm | all |
| `chain` present and different from the active network or the wallet chain | token step, with an error `Notice` slot `error.send.chainMismatch`: "This send was made on chain {id}. Switch networks explicitly to send it again." | `token`, `to` and `amount` held in flow state and applied once the networks match; the network is never switched for the user |
| `token` missing or unmatched | token step | `to` and `amount` held; choosing a token continues to the first step still missing a value |
| `to` missing or invalid | recipient step; an invalid value stays in the field with "Enter a valid recipient address." | `token`, `amount` |
| `amount` missing or invalid (format, decimals, zero, over balance) | amount step; an invalid value stays in the input with its error picture (amount step, States) | `token`, `to` |
| `amount` valid, balance still loading | amount step with the "Balance is still loading. Try again in a moment." picture; it advances to review by itself once the balance arrives and passes | all |
| `chain` absent | treated as the active network (`token` + `to` alone keep working) | — |

- A prefilled value is never trusted more than a typed one: the same validators, the same error strings and the same
  snapshot guard on review.
- After opening, the entry of the shown step carries `page=`; `amount` and `chain` stay in the root entry only and are not
  re-written on later steps.

**Pending sends.** A pending send is shown by the send flow's own progress and result page, including after a reload
(`readSubmittedTransfer`). The activity list holds no store of pending sends.

**Acceptance.**
1. `?screen=send&token=pax&to=<valid>&amount=0.0001&chain=<active>` opens on review with a 0.0001 PAX hero.
2. The same link with `amount=abc` opens on the amount step with the red converted line.
3. With a foreign `chain`, it opens on the token step with the error box.
4. Named case: `amount` and `chain` on `?screen=receive` are dropped by the parser.
5. Named case, one per row of the opening-step table.

## Send — token step

**Purpose.** The user picks the asset to send. Root of the send sheet at `?screen=send`.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | `SheetHeader` root (6.50) | band 56 | X (accessible name "Close"); title slot `send.title` "Send"; no trailing control |
| Search | `SearchField` sheet variant (6.22) | W − 32 x 48, y 118–166 (8 below the band) | placeholder slot `send.searchTokens`; shown only when there are more than 5 tokens |
| List | `TokenRow` (6.9) | W − 32 x 72, pitch 80; first card at y 126 without search (16 below the band), y 182 with it (16 below the field) | sendable tokens |
| Pinned | none | — | — |

- Fixed: the header and the search field. The list scrolls under the bottom inset.
- No keyboard unless the search field is focused; then the list scrolls above the keyboard.

**Content.**
- Rows come from `useSendableTokens(activeAccount.address)`: native PAX first, then holdings in portfolio order.
- Logo: `TokenLogo` 48 (6.34), at left inset 12; source `iconUrl`, fallback the symbol's initial; no network badge (the
  active network only).
- Name: body-strong `text.primary`, truncates first (section 8). Sub: balance + " " + symbol, row-sub `text.secondary`
  (section 8 token amount).
- Right column at inset 16: fiat value = balance x price, formatted by `useLocale().formatCurrency` (section 8 fiat);
  price from `native_balance.price_usd` or the holding's `price_usd` (`SendableToken.priceUsd: string | null`); price null →
  no right column; below $0.01 → "<$0.01". The value never truncates.
- Each row button carries `data-token="pax"` or `data-token="<contract lowercased>"`.

**States.**
- Loading (no portfolio data yet): 4 skeleton rows of 72 (6.45): circle 48, bars 120 x 12 and 80 x 12, 8 apart; `aria-busy`
  on the list; slot `loading.send.tokens`.
- Empty (portfolio loaded, only PAX at 0): the PAX row still shows and can be chosen; the amount step blocks the send.
- Search with no match: `EmptyState` (6.48) without a disc, title slot `empty.send.tokens` "No tokens found", 32 below the
  field.
- Offline: the cached rows stay; the shell's offline notice covers the rest.

**Interactions.**
- Tap a row → the token is set → push `page=to` with `token=<'pax' | contract>` in the new entry. Press: `surface.control`
  + scale 0.97 (6.0).
- Search filters by symbol, name or a contract-address prefix, case-insensitive, 250 ms debounce (7.8).
- Focus order: X → search → rows. Each row is a `button` with `aria-label="<name>, <balance> <symbol>"`.
- The chosen token shows on later steps in the header title "Send <SYMBOL>".

**Acceptance.**
1. The title "Send" is centred in a 56 band.
2. The PAX row is first, 72 tall, at y 126, with its 48 logo at inset 12.
3. The row pitch is 80.
4. No search field shows with 5 tokens or fewer.
5. Tapping PAX shows the recipient step titled "Send PAX".
6. Named case: a valid `token` in the URL skips to the recipient step.

## Send — recipient step and contact chooser

**Purpose.** The user enters, pastes or scans an address, or picks one of their accounts, a recent recipient or a
contact. The field filters the lists below it. The recipient is a 0x address or a contact.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | `SheetHeader` pushed (6.50) | band 56 | back chevron at x 28 (accessible name "Back"); title slot `send.titleToken` "Send {symbol}" |
| Recipient field | `TextField` autosize variant (kit; 6.21) | W − 32, 56 for 1 line, 76 for 2 lines (16 + 22 + 22 + 16), max 2 lines; y 126 (16 below the band); radius 14, `surface.control` | id `send-recipient`; placeholder slot `send.recipientPlaceholder`; trailing slot centred vertically |
| Trailing, empty | `PastePill` (6.24) + scan `IconButton` 20 (6.7) | pill 32 drawn / 44 hit; 8 gap | — |
| Trailing, filled | clear `IconButton` 20 | 44 hit | — |
| Helper or error line | 6.25 | 8 below the field, inset 4, footnote | contact or account match, or the error |
| Sections | section labels + row cards | label body-strong `text.secondary` at margin 16, 24 above the group, 12 above its first card | in order: "My accounts", "Recent", "Contacts" |
| My accounts | `AccountRow` (6.11) | W − 32 x 72, pitch 80; avatar 40 | own accounts other than the active one |
| Recent, Contacts | `ContactRow` (6.12) | W − 32 x 72, pitch 80; avatar 40 | recent recipients; contacts |
| Pinned | `PinnedActions` (6.6) | primary 48, y 714–762 | "Next" (slot `send.next`) |

- Fixed: header and pinned area. The field, helper and sections scroll; the sections pass under the 24 gradient.
- Keyboard open: Next rides 8 above the keyboard; the focused field stays 16 above the pinned area (9.18).

**Content.**

| Element | Source | Format and truncation |
|---|---|---|
| Field value | `form.to` / `setTo` (`useSendForm`); prefilled from the route's `to` | full text, wraps by character (`word-break: break-all`), never truncated |
| Paste | `navigator.clipboard.readText()` on tap only, trimmed | fills the field; the pill hides once there is text |
| Contact or account match | `findByAddress(form.to)` (`useContacts`); own accounts by address | helper "Sending to: {name}", name one line with end ellipsis |
| My accounts | `accounts` minus the active one (`useWalletState()`) | avatar `getAvatarPath(address)` in `Avatar` 40; name; sub 6…4 (section 8 rows) |
| Recent | `loadRecentRecipients()` (max 5), reloaded on mount of this step; de-duplicated against own accounts | initials = the label's first letter or "#"; name = the label or 6…4; sub 6…4 |
| Contacts | `contacts` (`useContacts`); de-duplicated against accounts and recent | initials from the name; sub 6…4 |
| Filter | the field text, case-insensitive, against name and address | applies to all three sections |

On Next the recipient becomes the 0x address, lowercased. The display label (contact or account name) is kept in flow
state as `recipientLabel` for the amount, review and result pages.

**States.**
- Empty field: paste pill and scan icon show; every non-empty section shows; Next disabled (6.0).
- Typing, no match: sections without a match hide. When nothing matches and the input is not a valid address →
  `EmptyState` (6.48) without a disc, slot `empty.send.recipients` "No results found", 32 below the field.
- No saved recipients at all: no sections; a callout `text.secondary`, centred, max 280 wide, 32 below the field (slot
  `empty.send.noRecipients`).
- Valid 0x address: helper = the contact or account name, or nothing; the field stroke stays focused or neutral; Next
  enabled.
- Invalid on Next or on blur: error line "Enter a valid recipient address." (from `validateEvmAddress`), stroke 1.5
  `status.danger`, alert icon 16; `aria-live="polite"`, linked by `aria-describedby`.
- Scan error (returned from the scanner): the error line with one of these strings:
  - "This QR code is not a valid wallet address or EIP-681 payment request."
  - "Switch the wallet and selected network to the same chain before scanning."
  - "This payment request is for chain {id}. Switch networks explicitly before scanning it again."
  - "Wait for the wallet assets to load before scanning."
  - "The requested asset or its precision is not available in this wallet."
  - "The requested asset precision is unavailable."
  - "The payment request contains an unsupported or repeated field."
  - "The payment request contains conflicting amounts."
  - "The payment request gas field is invalid."
  - "The QR payment amount is invalid."
  - "The payment request is invalid."
- Clipboard denied: toast (6.49) slot `toast.pasteFailed`; the field is unchanged.
- Offline: addresses and the saved lists work as usual.

**Interactions.**
- Tap a row → `to` = the row address, `recipientLabel` = the row name → push `page=to/amount` at once (no Next needed).
- The paste pill fills the field and runs validation.
- Scan → opens the scanner (an overlay history entry).
- Clear empties the field and focuses it.
- Next → `validateEvmAddress(to)`: pass → push `page=to/amount`; fail → error line. Return on the field = Next.
- Field attributes: `autocapitalize="none"`, `autocomplete="off"`, `spellcheck="false"`, `inputmode="text"`,
  `enterkeyhint="next"`, `aria-label="Recipient address"`; no autofocus (7.2).
- Focus order: Back → field → paste → scan or clear → helper (live region) → rows by section → Next. Rows:
  `aria-label="<name>, <address>"`.

**Acceptance.**
1. The field is at y 126, 56 tall, radius 14, on `surface.control`.
2. The paste pill (32) and the scan icon sit in the trailing slot of the empty field.
3. A full 42-character address wraps to 2 lines and the field is 76 tall.
4. "Next" is a 48 pill at y 714–762, disabled while the field is empty.
5. Typing "zz" with no match shows the empty text 32 below the field.
6. The input "0x12" shows a red error line 8 below the field after Next.
7. Section labels are 17/600 `text.secondary`; rows are 72 with avatar 40.

## Scanner

**Purpose.** Reads a wallet address or an EIP-681 payment request for the send flow.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Overlay | full-height overlay with page-sheet geometry (4, 7.9) | top 54, top radius 10, z 50; the send sheet under it scales to 0.94 | — |
| Header | `SheetHeader` root (6.50) | band 56 | X (accessible name "Close scanner"); title slot `scan.title` "Scan QR code"; trailing switch-camera `IconButton` 20 (accessible name "Switch camera"), only when more than one camera exists |
| Camera | `#qr-scanner-region` | y 110 to the sheet bottom | video `object-fit: cover`; fill `surface.base` before the first frame |
| Scan frame | four corner brackets | 242 x 242, centred horizontally, top y 320; arm 32, stroke 2, corner radius 10, `text.strong`; no fill, no scan line | the area outside the frame dimmed by `overlay.scrim` at 0.4 |
| Caption | body-strong `text.strong` | centred, max W − 64, 48 below the frame (y 610) | `p.scanInstruction` |
| Pinned | `PinnedActions` (6.6), secondary button (6.2) | y 714–762 | "Choose image" (slot `scan.fromImage`); a hidden `<input type="file" accept="image/*" id="qr-file-scan">` behind it |

- Fixed: everything; nothing scrolls. No keyboard.

**Content.**
- The scanner library loads lazily; `facingMode` toggles between environment and user; 15 frames per second; the read area
  (`qrbox`) is `{width: 242, height: 242}`; a second read is blocked after the first.
- A read goes to the flow's scan handler; `parseEip681` / `parseAtomicAmount` commit token, `to` and amount atomically.

**States.**
- Starting: camera area `surface.base`, `Spinner` 32 (6.46) `text.strong` centred in the frame.
- Live: video + frame + caption.
- Read OK: the bracket strokes turn `status.success` for 200 ms, then the overlay closes and the result applies.
- Camera denied: the frame hides; in its place an error `Notice` (6.41) at y 320, W − 32: `p.cameraDenied`, with a trailing
  text button "Try again" (`t.common.retry`); "Choose image" stays.
- No camera: the same picture with `p.cameraMissing` and no retry.
- Other camera error: the same picture with the error's own message.
- Image without a code: toast `p.qrNotFound`; the live view continues.
- Reduced motion: the success flash is an instant colour change.

**Interactions.**
- A read with an address only → the recipient field is filled and validated; the user stays on the recipient step.
- A read with an amount → token, `to` and amount are set → push `page=to/amount`.
- A read with an error → the overlay closes and the recipient step shows the error line (recipient step, States).
- X, drag > 120 or back → close with no change. Sheet-present 400 / sheet-dismiss 250.
- Focus: X → switch camera → "Choose image". The video region is `aria-hidden`; the caption is the dialog's
  `aria-describedby`.

**Acceptance (camera mocked).**
1. The header X is at x 28; the title is centred.
2. The frame is 242 square at y 320 with 32-long brackets.
3. The caption is 48 below the frame.
4. "Choose image" sits at y 714–762.
5. The denied picture shows the error box in place of the frame.

## Send — amount step

**Purpose.** The user enters the amount in token units.

**Layout (no keyboard, 812).**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | `SheetHeader` pushed (6.50) | band 56 | Back; title slot `send.amountTitle` "Enter amount" |
| Recipient row | `ListGroup` (6.14) with one value row, edit variant (kit: value row with trailing pencil, whole row pressable) | W − 32 x 56, y 126 | label "To" body `text.secondary`; value body-strong, the name truncates first; trailing pencil 16 `text.tertiary` (44 hit, accessible name "Change recipient") |
| Amount | `AmountText` input (6.23; kit `AmountEntry` with the system decimal pad) | hero-amount 52/60, centred, top y 214 (32 below the row); shrinks 52 → 42 → 32 when the text exceeds W − 32 − 72 | the amount + unit suffix in the same style in `text.secondary`; caret `action.primary`; `inputmode="decimal"`; id `send-amount` |
| Converted line | 6.23 | converted 22/28, 8 below the amount (y 282) | fiat value or a validation message |
| Balance line | `PinnedActions` accessory slot (kit) | row-sub `text.secondary`, centred, 8 above the chips; y 614–634 | balance |
| Chips | `Chip` x 4 (6.26) in the accessory slot | each (W − 32 − 24)/4 x 32 drawn (44 hit), 8 gap, 12 above the footnote; y 646–678 | "25%", "50%", "75%", "Max" |
| Fee footnote | `PinnedActions` footnote (6.6) | footnote 14/18 `text.tertiary`, 12 above the button; y 690–708 | fee line + info icon 16 |
| Pinned | `PinnedActions` (6.6) | primary 48, y 714–762 | "Review" (slot `send.review`) |

- Fixed: header and the pinned area with its accessory (balance, chips, fee). The content above scrolls.
- Keyboard open (the system decimal pad): the pinned area and accessory ride 8 above the `visualViewport` bottom; the
  amount block keeps y 214 while it stays 16 above the balance line, otherwise the content scrolls so the amount block
  stays visible.

**Content.**

| Element | Source | Format |
|---|---|---|
| Recipient value | `recipientLabel` + `form.to` | "name (0x12ab...cdef)" with 6…4; no label → 6…4 alone |
| Amount | `form.amount` / `setAmount` | typed text; grouping on display only; tabular figures; never truncated (it shrinks) |
| Unit | the token's `symbol` | after one space |
| Converted line | amount x `priceUsd`, `formatCurrency` | "~$1,234.56" ("~" when non-zero); "$0.00" when the amount is empty; "–" (en dash) when there is no price |
| Balance line | the token's balance + symbol (`formatBalance(raw, decimals, 4)`) | "Balance 12.3456 PAX" (slot `send.balance`) |
| Chips | `applyPercentage(pct, token)` (BigInt portion of `balanceRaw`) | Max = 100 % |
| Fee line | `readFeePreview` after a 300 ms debounce → `{amountPax, mode, nonce, source}` | "Network fee up to {amountPax} PAX" (2–6 decimals), plus " · ~$x" when a PAX price exists; info icon 16 (44 hit) opens the network fee sheet |

**States.**
- Empty: "0" `text.tertiary` + unit; converted "$0.00" (or "–"); Review disabled; fee line slot `send.feeWaiting` "Enter an
  amount to see the network fee".
- Typing a valid amount: the converted line updates; the fee line shows `Spinner` 16 + slot `send.feeEstimating` until the
  preview returns; Review enabled when 0 < amount ≤ balance.
- Over balance: the amount stays `text.strong`; the converted line turns `status.danger` with "Insufficient balance for
  this amount."; Review disabled. No other part turns red.
- Too many decimals: converted line `status.danger` "Amount supports up to N decimals."; Review disabled.
- Zero: converted line `status.danger` "Amount must be greater than zero.", shown only on Review or on blur (7.2).
- Balance loading: converted line `text.secondary` "Balance is still loading. Try again in a moment."; chips disabled.
- Fee unavailable: the footnote reads "The network fee could not be estimated right now." with
  `data-role="fee-unavailable"`; Review stays enabled.
- Precision missing (`readTokenPrecision` null): error `Notice` (6.41) at the top of the content, "Token precision is
  unavailable."; Review disabled.
- Chain mismatch (wallet chain ≠ selected network): error `Notice` "Switch the wallet and selected network to the same
  chain before sending."; Review disabled.
- Context changed: error `Notice` "The wallet or network changed. Review the request again before sending." (frame, States).
- Chip selected: the chip whose portion equals the current amount takes the selected style (6.26).

**Interactions.**
- The recipient row or its pencil → pop to `page=to` (the value is kept).
- A chip → `applyPercentage`; then the input blurs (the keyboard closes) so the chips stay in view.
- Review → `validateBeforeConfirm`, in order: "Select a token to send.", "Token precision is unavailable.", the chain
  message, "Enter a valid recipient address.", "Enter an amount.", "Enter a valid amount.", the decimals message, "Amount
  must be greater than zero.", the two balance messages, "Invalid transaction". Pass → push `page=to/amount/review`;
  fail → the matching state above.
- The amount input autofocuses on entry; `enterkeyhint="next"`; Return = Review.
- Focus order: Back → recipient row → amount → balance → chips → fee info → Review. The amount's `aria-describedby` = the
  converted line + the balance line.

**Acceptance.**
1. The recipient row is at y 126, 56 tall, with the pencil at the right.
2. The empty "0 PAX" is centred at y 214 in 52/700, with "0" `text.tertiary`.
3. The converted line is 8 below the amount.
4. The chips are 4 equal pills of 32 at y 646.
5. The fee footnote is 12 above Review; Review is at y 714–762.
6. Over balance gives a red converted line and a disabled Review; no other part is red.
7. The amount input has `inputmode="decimal"`.

## Send — review and confirmation

**Purpose.** The user checks every fact of the send and confirms; signing follows.

**Layout (812).**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | `SheetHeader` pushed (6.50) | band 56 | Back; title slot `send.reviewTitle` "Review" |
| Hero logo | `TokenLogo` (6.34) | 64, centred, y 134–198 (24 below the band) | the token's logo (`token-logo` slot) |
| Amount | title-2 24/30 `text.strong` | centred, y 214 (16 below the logo) | "0.0425 PAX" |
| Fiat | callout 16/21 `text.secondary` | centred, 4 below (y 248) | "$1.23"; no line when there is no price |
| Facts | `FactsCard` (6.42) | W − 32, 24 below the fiat line (y 293); 5 rows of 48 with 1 separators (244 tall) | To; Network; Network fee (info icon 16); Fee mode; Nonce |
| Address well | `AddressWell` (kit) | W − 32, 16 below the card; `surface.card`, radius 16, padding 16; about 100 tall | label row-sub `text.secondary` "Recipient address" (slot `send.fullAddress`); the full address in body, tabular, `break-all`, 2 lines; copy `IconButton` 20 at the top right, inset 16 |
| Notices | `Notice` (6.41) | W − 32, 16 below the well, when present | fee unavailable, fee shortfall, rejected |
| Pinned | `ButtonPair` (6.5) in `PinnedActions` (6.6) | each (W − 40)/2 x 48, gap 8, y 714–762 | "Cancel" secondary; "Confirm" primary (accessible name "Confirm send") |

- Fixed: header and pinned pair. The content scrolls under the 24 gradient. No keyboard.

**Content.**

| Row | Source | Format |
|---|---|---|
| Amount, logo | `form.amount`, the chosen token | section 8 token amount, up to 6 significant decimals |
| To | `recipientLabel`, `form.to` | "name (0x12ab...cdef)" or "0x12ab...cdef" (6…4); the name truncates first |
| Network | `useActiveNetwork()` | `${name} (${chainId})` |
| Network fee | `feePreview.amountPax` | "Up to {amountPax} PAX", plus a second value line row-sub "~$x" when a price exists |
| Fee mode | `feePreview.mode` + `feePreview.source` | `${mode} · ${source}` |
| Nonce | `feePreview.nonce` (the custom nonce from preferences, or the account's transaction count) | the number, or "Automatic" (`p.automatic`) when null |
| Address well | `form.to` | the full checksummed address, never truncated |

**States.**
- Ready: as above; Confirm enabled.
- Fee estimating: the fee value is a skeleton bar 80 x 12 (6.45); Confirm enabled.
- Fee unavailable: fee value "Unavailable" `text.secondary`; warning `Notice` "The network fee could not be estimated right
  now." (`data-role="fee-unavailable"`); Confirm enabled.
- Fee shortfall (when the fee is known and the PAX left for the fee — the PAX balance, less the amount when the token sent
  is PAX — is below the estimated fee): warning `Notice`, title slot `error.send.feeShortfall.title` "Not enough PAX for
  the network fee", body callout "Needed {x} PAX · Available {y} PAX"; Confirm stays enabled.
- Submitting: Confirm in the loading state (spinner 20, `aria-busy`, accessible label `t.tx.submitting`); Cancel and Back
  disabled; drag dismiss blocked.
- Snapshot changed (guard over epoch, address, chain, amount and `to`): pop to `page=to/amount` with the error `Notice`
  "The wallet or network changed. Review the request again before sending." The guard's
  `WalletNotReadyError('confirm send')` path stays in force; nothing is sent.
- Wallet locked (managed-wallet lock or self-custody session locked): the lock screen (9.2, z 110) covers; after unlock the
  review is still there.
- Rejected by the signer (`UserRejectedRequestError`, provider error 4001): the review stays, with an error `Notice` slot
  `error.send.rejected.title` "Request was not approved"; Confirm enabled again.
- Any other throw before a hash → the progress and result page's "failed before a hash" picture.

**Interactions.**
- Back or Cancel → pop to the amount step (the form is kept).
- The info icon on Network fee → the network fee sheet (an overlay history entry).
- Copy in the address well → clipboard; the icon swaps to a tick 20 `status.success` for 1500 ms and a toast fires (slot
  `toast.addressCopied`) (9.8).
- Confirm:
  1. Re-checks the snapshot; on mismatch → the snapshot-changed state.
  2. Registers exactly the request this page shows with the wallet's approval interface: chain id, sender, and the
     transaction built by the same transfer builder the send uses (recipient, value, token address, decimals). That
     request is approved once.
  3. Calls `submit`, which sends (`send({to, value, tokenAddress, decimals})`), stores the transfer identity for reload,
     saves the recent recipient, records the portfolio's optimistic balance update, and shows the progress page at once.
  4. Ends the registration when `submit` settles, on success or on a throw.
- While the wallet's session is unlocked, Confirm signs with no further PIN or passkey step; the same Confirm serves the
  managed and the self-custody wallet.
- Focus: on entry, focus moves to the header title. Order: Back → amount (static) → facts rows (the fee info button) →
  copy → Cancel → Confirm.

**Acceptance.**
1. Logo 64 at y 134, centred.
2. The amount is 24/700, 16 below the logo.
3. The facts card is at y 293 with 5 rows of 48.
4. The address well shows the full address on 2 lines, with copy at its top right.
5. Cancel and Confirm sit side by side, each (W − 40)/2, at y 714–762.
6. Confirm shows a spinner while submitting.
7. Named case: a fee shortfall shows the warning box and Confirm stays enabled.
8. Named case: a rejection keeps the review with the "Request was not approved" box.
9. Named case: a self-custody send reaches a hash.

## Network fee sheet

**Purpose.** Explains the maximum network fee, the fee mode and the nonce source.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Sheet | bottom sheet (4) | `surface.base`, top radius 16, z 70, scrim `overlay.scrim` | — |
| Grabber | 6.51 | 28 x 4, top 10 | — |
| Header | 6.51 | title-3, centred; trailing close 44 hit at W − 28 | slot `send.feeInfoTitle` "Network fee" |
| Disc | `IconDisc` accent (6.35) | 56, glyph 32, centred, 24 below the title | fee glyph |
| Body | callout `text.secondary` | centred, max W − 64, 16 below the disc | slot `send.feeInfoBody`: the value is an upper bound; the fee mode and its source |
| Values | `FactsCard` (6.42) | W − 32, 24 below the body; rows 48 | "Maximum network fee" (`p.maximumFee`), "Fee mode" (`p.feeMode`), "Nonce" |

- Detent: content height (4.1); bottom pad = inset + 16. Nothing scrolls unless the content reaches viewport − 54.

**Content.** The same fee preview as the review page: "Up to {amountPax} PAX", `${mode} · ${source}`, the nonce or
"Automatic".

**States.** Estimating → skeleton values (80 x 12); unavailable → "Unavailable" `text.secondary`.

**Interactions.** Drag (> 25 % of its height or faster than 800 pt/s), scrim tap, X, Escape and back close it. Focus is
trapped inside and returns to the info icon on close. Close has the accessible name "Close".

**Acceptance.**
1. The sheet uses `surface.base` with top radius 16 and the grabber.
2. The disc 56 is centred.
3. There are three fact rows.

## Send — progress and result

**Purpose.** Shows the send from submission to its final state and keeps observing it.

**Layout (812).**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header band | `SheetHeader` variant with no controls (kit) | band 56 | drag zone only; a drag closes the sheet the same way Close does |
| Disc | `IconDisc` (6.35) | 80, centred, y 150–230 (40 below the band) | per state |
| Title | title-2 24/30 `text.strong` | centred, y 254 (24 below the disc); `aria-live="polite"` | per state |
| Summary | callout | centred, max W − 64, 8 below the title | "0.0425 PAX to Alice (0x12ab...cdef)": values `text.primary`, the connecting word `text.secondary` |
| Warnings | `Notice` warning (6.41) | 16 below the summary, when present | storage warning |
| Facts | `FactsCard` (6.42) | W − 32, 24 below the summary | rows of 48: Amount, From, To, Network fee; then the hash row (9.8) of 56; then a "Replaced by" hash row of 56 when present |
| Status | card `surface.card`, radius 16, padding 16; eyebrow "Status" 12 above | 24 below the facts | `StatusLadder`; when present, the footnote "Saved evidence for block N…" (`data-retained-evidence`) |
| Pinned, success | vertical `ButtonPair` (6.5) | primary "Done" y 662–710; text button "View on explorer" (6.4) with a 44 hit at y 718–762 | — |
| Pinned, pending | vertical pair | secondary "Close" at y 662–710; "View on explorer" at y 718–762 | — |
| Pinned, failure | horizontal `ButtonPair` | y 714–762 | "Close" secondary / "Try again" primary |

- Fixed: the header band and the pinned area; the content scrolls under the 24 gradient. No keyboard.
- The page fill is flat `surface.raised`.

**Content.**
- Observation: `useTransferObservation(identity)` polls every 2 s and again on `online`; the observation and its origin
  persist for reload. Reload restores the page through `readSubmittedTransfer` (key `chainId:sender`).
- Titles come from `TRUTH_TITLES`, verbatim ("Transfer Completed", "Transfer Reverted", "Receipted", "Committed" and the
  rest).

| Field | Source and format |
|---|---|
| Amount | the transfer's amount + symbol, full precision |
| From | account name + 6…4 |
| To | `recipientLabel` + 6…4 |
| Network fee | the last fee preview: "Up to x PAX" |
| Hash row | label "Transaction", hash 10…8 (section 8), copy 20 + external-link 20 (44 hit each) |
| Explorer | the wallet's explorer page for the hash on the root network, otherwise the active network's `explorerUrl` + the transaction path |

- The root element carries `data-transfer-hash`, `data-transfer-chain` and `data-truth`; the hash value element carries
  `data-testid="transaction-hash"`.

**States.**

| State | Disc | Title | Below | Pinned |
|---|---|---|---|---|
| Progress (Confirm → before a hash) | 80 `action.primary-muted` + `Spinner` 32 `action.primary` | slot `send.sending` "Sending" | summary; no facts; shown at least 600 ms | none |
| submitted / pending / unknown / included / receipted | 80 `--color-status-warning-muted` + `Spinner` 32 `status.warning` (9.7) | `TRUTH_TITLES[truth]`; "Receipted" for a receipted top rung | facts + hash row + status card | "Close" secondary + "View on explorer" |
| completed (included + committed rung) | 80 `--color-status-success-muted` + tick 40 `status.success` | "Transfer Completed" | facts + status card | "Done" primary + "View on explorer" |
| reverted | 80 `--color-status-danger-muted` + cross 40 `status.danger` | "Transfer Reverted" | error `Notice` with the reason; facts; status | "Close" / "Try again" |
| replaced | 80 danger soft + cross 40 | "Transfer Replaced" | error `Notice`; "Replaced by" hash row | "Close" / "Try again" |
| failed before a hash (`send()` threw) | 80 danger soft + cross 40 | slot `error.send.failed.title` "Send failed" | error `Notice` = the error message or "Transaction failed"; no facts | "Close" / "Try again" |
| storage warning | — | — | warning `Notice` "Transfer submitted. This browser could not save its identity for reload." under the summary | unchanged |
| offline while pending | as pending | as pending | footnote "Waiting for connection" (slot `send.waitingConnection`) under the status card; polling resumes on `online` | unchanged |

- Success replaces progress or pending with a 200 ms cross-fade (7.4); pending to completed also fires a toast (slot
  `toast.sendCompleted`). Reduced motion: a 120 cross-fade.

**Interactions.**
- Done or Close → `onDone(terminal)` (terminal = completed, reverted or replaced): the stored transfer is cleared when
  terminal, then the sheet closes (frame, Interactions).
- Try again → `clearTransfer()`, then the entry is replaced with `sendRetryRoute(transfer)` (`## Prefilled send entry`);
  with every value valid it opens on review and the user confirms again.
- Copy on the hash row → tick 20 `status.success` for 1500 ms + toast. External link → the explorer (Content).
- Focus: on entry, focus moves to the title. Order: title → facts (copy, link) → status → pinned.

**Acceptance.**
1. The disc 80 is at y 150, centred.
2. The title is 24/700, 24 below the disc.
3. A pending transfer shows the amber disc with a spinner, and "Close".
4. A completed transfer shows the green tick, "Done" at y 662–710 and "View on explorer" below it.
5. A reverted transfer shows the red cross, an error box, and "Close" / "Try again" at y 714–762.
6. The hash row is 56 with copy and link icons.
7. Named case: Try again on a reverted transfer opens review with the same token, recipient and amount.

## Receive

**Purpose.** Shows the user's address for a network, to copy or share. The address is the same on every network.

**Layout — network list (sheet root when there is more than one network; 9.15).**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | `SheetHeader` root (6.50) | band 56 | X; title `t.receive.title` "Receive"; no trailing control |
| Rows | row card (9.15) | W − 32 x 72, from y 126, pitch 80 | network logo 40; name body-strong; sub 6…4 row-sub; trailing copy `IconButton` 20 and QR `IconButton` 20 (44 hit each) at right inset 16 |

- The active network's row is first. The list scrolls under the bottom inset; no pinned area.

**Layout — address page (sheet root with one network, otherwise pushed).**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | `SheetHeader` (6.50) | band 56 | X (root) or Back (pushed); title `t.receive.title` |
| QR | `QrCard` (6.39) | 200 x 200 card, radius 16, quiet zone 12, centred, y 134 (24 below the band); code 176; centre slot 46 | `qr-centre-mark` 28 in the centre slot |
| Title | title-3 22/28 | centred, 40 below the QR (y 374) | `t.receive.yourAddress` "Your address" |
| Description | callout `text.secondary` | centred, max W − 64, 8 below | "{network name} · {custody label}" |
| Full address | row-sub `text.secondary`, tabular | centred, `break-all`, max 2 lines, 8 below | the full address |
| Address pill | `AddressPill` (6.40) in the `PinnedActions` accessory slot (kit) | W − 32 x 48, bottom 12 above the pinned button (y 654–702) | 8…6 short form + copy icon 16 |
| Pinned | `PinnedActions` (6.6) | primary 48, y 714–762 | "Share" (`t.receive.share`) |

- Fixed: header, pill and pinned button; the content above scrolls if it does not fit. No keyboard.

**Content.**

| Element | Source | Format |
|---|---|---|
| Networks | the root network plus the saved virtual networks (`useNetworkPreferences`, exported from `components/NetworkSwitcher.tsx`) | one network → the address page is the root; two or more → the list is the root |
| Network logo | root network → the wallet's network mark; virtual network → its initial on `surface.control` | 40 |
| Address | `useWalletState().activeAccount.address` | QR value = the plain address; pill 8…6 (section 8); full line in full |
| QR | `QRCodeSVG`, size 176, level H, colours `--color-qr-light` / `--color-qr-dark`; image 46 x 46, excavated, the `qr-centre-mark` asset on a white rounded 46 square | — |
| Network | the list row, or `useActiveNetwork()` | `name` |
| Custody label | `useWalletState().mode` | `embedded` → slot `receive.custody.embedded` "Managed wallet"; `local` → `receive.custody.local` "Self-custody wallet"; `injected` → `receive.custody.injected` "Browser wallet" |
| Copy | `navigator.clipboard.writeText(address)` | toast `t.receive.addressCopied` |
| Share | `navigator.share({title: t.receive.shareTitle, text: address})`; when unavailable → copy + toast | — |

**States.**
- Address missing (account still loading): the QR area is a skeleton 200 square radius 16; the pill is a skeleton 48 pill;
  Share disabled.
- Copied: the pill icon becomes a tick 16 `status.success` for 1500 ms; the toast shows 16 above the pinned area.
- Share cancelled (`AbortError`): nothing happens.
- Share failed (another error): falls back to copy + toast.
- Clipboard failure: toast slot `toast.copyFailed`.
- Managed versus self-custody: only the custody label differs. A locked managed wallet still shows the address (it is
  public); Share and copy work.
- Offline: the QR, the address, copy and share all work.

**Interactions.**
- Tapping the pill copies. Share → the Share line of Content.
- Long-press on the full address line selects it (`user-select: all`).
- List row tap → push `page=qr/<chainId>`. Row copy → copy + toast. Row QR → the same push.
- X, drag and back follow the sheet rules (5.4); there is no dirty prompt.
- Focus: X → title → pill (`aria-label="Copy address {full address}"`) → Share. The QR is `role="img"` with
  `aria-label` "QR code for {full address}".

**Acceptance.**
1. The sheet title is "Receive".
2. The white QR card is 200 square at y 134 with radius 16 and a centre mark.
3. "Your address" is 22/700 at y 374.
4. The network and custody line is below it.
5. The full address is on 2 lines or fewer.
6. The pill is 48 at y 654–702 and shows 8…6 with a copy icon.
7. "Share" is at y 714–762.
8. With the single default network the sheet opens on the address page; with two networks it opens on the list.
9. Named case: the custody label for each of the three wallet modes.

## Preconditions

- The shell's route registration and sheet host: `send` and `receive` registered as page sheets with their `page` paths,
  `openSheet`, `pushSheetPage`, `openOverlay`, `setDirty`, `closeSheet`, `toast` and `usePinnedArea`.
- The kit: every component cited above, with the kit additions `TextField` autosize variant, `PinnedActions` accessory slot,
  value row edit variant, `SheetHeader` variant with no controls, `AddressWell`, and `AmountEntry` on the system decimal pad.
- The wallet's approval interface for self-custody signing: it accepts the exact request a flow's own review page
  registers, approves it once, and raises an approval prompt for every other signing request.
- The lock screen (section 9.2), which covers the flow when the session locks.
- The transaction detail and activity views call `sendRetryRoute` for their "Try again".

## Slots for the wallet's own assets and wording

| Slot | Size | What fills it |
|---|---|---|
| Paste control in the recipient field | `PastePill` 32 drawn, 44 hit | the wallet's "Paste" wording; the clipboard is read only on tap |
| Recipient sources | rows 72, avatar 40 | "My accounts", "Recent" and "Contacts" sections; initials avatars or the account artwork (`account-avatar-art`) |
| Recipient error | error line 6.25 under the field | the wallet's error strings (recipient step, States) |
| Review hero | `TokenLogo` 64 | the token's own logo (`token-logo`) |
| Fee explanation | bottom sheet with disc 56, callout, three fact rows | the wallet's own words (`send.feeInfoTitle`, `send.feeInfoBody`) |
| Status page background | full sheet | flat `surface.raised` with a soft-tinted disc 80 |
| Fee shortfall | inline warning `Notice` W − 32 | the wallet's wording; no purchase flow |
| QR centre | slot 46, glyph 28 | `qr-centre-mark` = the wallet's network mark |
| Network logos | 40 | the wallet's network mark, or the network's initial on `surface.control` |
| Icons: scan, clear, pencil, clipboard, copy, info, back, close, switch camera, external link, tick, cross | 16–20 | the `SvgIcon` set at the sizes of 6.7 |
| Wording: send | — | `send.title`, `send.titleToken`, `send.searchTokens`, `send.recipientPlaceholder`, `send.next`, `send.amountTitle`, `send.balance`, `send.review`, `send.feeWaiting`, `send.feeEstimating`, `send.reviewTitle`, `send.fullAddress`, `send.feeInfoTitle`, `send.feeInfoBody`, `send.sending`, `send.waitingConnection`, `send.discard`, `send.keepEditing` |
| Wording: empty, loading, errors | — | `loading.send.tokens`, `empty.send.tokens`, `empty.send.recipients`, `empty.send.noRecipients`, `error.send.chainMismatch`, `error.send.feeShortfall.title`, `error.send.rejected.title`, `error.send.failed.title` |
| Wording: toasts | — | `toast.pasteFailed`, `toast.addressCopied`, `toast.sendCompleted`, `toast.copyFailed` |
| Wording: scanner and receive | — | `scan.title`, `scan.fromImage`, `receive.custody.embedded`, `receive.custody.local`, `receive.custody.injected`, and the existing `p.*`, `t.receive.*`, `t.common.retry`, `t.tx.submitting` keys |
