# Wallet interface: open defects of swap, the activity list and the transaction detail

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

### SWAP-1
- severity: broken
- where: phone and desktop, swap, submit (both account kinds)
- what: every swap built from a live quote stops before any transaction is sent with "Swap signer does not match the confirmed wallet and chain"; the result shows "Swap failed" and the leftover intent then blocks the form.
- evidence: `apps/wallet/src/lib/swap/executor.ts:86-96` compares `signer.provider === getSwapNetwork().provider` by object identity; `apps/wallet/src/wallet/WalletProvider.tsx:1438` builds a new `JsonRpcProvider` on every `getSigner()` call; the swap network provider is a separate object made in `apps/wallet/src/widgets/swap/SwapWidget.tsx:80-88`; live quotes always set `network` (`apps/wallet/src/lib/swap/quoter.ts:280`); same identity check in `apps/wallet/src/lib/swap/build.ts:337`.
- expected: the guard compares what matters — `await signer.getAddress()` equals the confirmed account (case-insensitive) and `(await signer.provider.getNetwork()).chainId` equals the quote's chain id — never provider object identity.
- change: `apps/wallet/src/lib/swap/executor.ts`, `apps/wallet/src/lib/swap/build.ts`
- proof: case in the executor tests: a signer whose provider is a different `JsonRpcProvider` instance on the same chain and account passes the guard; a signer on another chain id or account is refused; one swap on a test chain reaches the approval/swap transaction.

### SWAP-2
- severity: broken
- where: phone and desktop, swap tab, wallet locked / signed out / wallet error / network not configured
- what: the swap view shows the quote skeleton forever; no message, no way forward.
- evidence: `apps/wallet/src/widgets/swap/SwapWidget.tsx:66-91` renders `SwapQuoteSkeleton` for every `wallet.status` other than `ready` and while the network is not configured.
- expected: locked shows the unlock prompt; signed out shows the sign-in entry; a network that cannot be configured shows a warning notice "Swap is unavailable right now" with a Retry action; the skeleton only while status is loading.
- change: `apps/wallet/src/widgets/swap/SwapWidget.tsx`
- proof: widget cases per wallet status (locked, signed-out, error, ready); render surface states "swap locked" and "swap network unavailable".

### SWAP-3
- severity: broken
- where: phone and desktop, swap review opened cold (reload on the review, deep address)
- what: the review sheet shows its loading skeleton without end.
- evidence: `apps/wallet/src/widgets/swap/SwapReviewSheet.tsx:40-45` returns from the redirect effect when there is no live session; `apps/wallet/src/widgets/swap/SwapReviewSheet.tsx:66-79` then keeps the skeleton.
- expected: with no live swap session the review replaces itself with the swap form (`shell.replace` to the swap tab) at once.
- change: `apps/wallet/src/widgets/swap/SwapReviewSheet.tsx`
- proof: case: mount the review route with an empty session, assert the redirect; render the cold review address and see the swap form.

### SWAP-4
- severity: broken
- where: phone and desktop, swap form, keyboard
- what: Tab from the amount jumps to the 25%/50%/Max chips; the pay token, the flip control, the receive token, the quote info, invert and slippage buttons are never reached by Tab.
- evidence: `apps/wallet/src/widgets/swap/SwapForm.tsx:247` calls `preventDefault` on Tab when `onAmountTab()` returns true; `apps/wallet/src/widgets/swap/SwapWidget.tsx:456-462` moves focus to the pinned chips.
- expected: Tab follows the visual order: pay token, amount, chips (placed in DOM right after the amount), flip, receive token, quote controls, main button; no Tab interception.
- change: `apps/wallet/src/widgets/swap/SwapForm.tsx`, `apps/wallet/src/widgets/swap/SwapWidget.tsx`
- proof: keyboard traversal case on the form; render swap states filled, insufficient and quote unavailable in keyboard mode with zero "not reached by Tab" findings.

### SWAP-5
- severity: broken
- where: phone and desktop, swap form, keyboard focus on the amount chips
- what: the 25% / 50% / Max / Clear chips exist only while the amount or a chip has focus, so they flash in and out and their focus ring has no stable state.
- evidence: `apps/wallet/src/widgets/swap/SwapWidget.tsx:381-404` (chip row mounted conditionally, `onPointerDown preventDefault`), passed as accessory at `apps/wallet/src/widgets/swap/SwapWidget.tsx:518`.
- expected: the chip row is always rendered under the amount while a pay token with balance is chosen (hidden with `invisible` only when the amount field is not in edit mode on phone, keeping its layout box); every chip shows the 2 px focus outline on keyboard focus.
- change: `apps/wallet/src/widgets/swap/SwapWidget.tsx`
- proof: keyboard render of swap filled / insufficient / quote unavailable with zero focus findings (the run before showed 68).

### SWAP-6
- severity: broken
- where: phone (sheet) and desktop (420 dialog), transaction detail, large text
- what: the transaction detail is cut: its outer sheet / dialog panel clips content taller than itself (phone 1185 of 765, desktop 1129 of 836).
- evidence: `apps/wallet/src/components/ui/controls.tsx:497-502` — `CopyButton` renders an absolutely positioned `sr-only` live region beside its button; the scroll containers are not positioned (`apps/wallet/src/widgets/shell/ShellFrame.tsx:114-120,138`, `apps/wallet/src/components/ui/overlay/styles.ts:44`), so the span's containing block is the frame layer / dialog panel and its static position far down the list extends the clipping box (`apps/wallet/src/widgets/shell/PageSheetHost.tsx:234` `overflow-hidden`, `apps/wallet/src/components/ui/overlay/styles.ts:27` `overflow-hidden`); the copy controls sit in the fact rows `apps/wallet/src/widgets/swap/FactsGroup.tsx:53`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:310-315,332`.
- expected: no absolutely positioned descendant escapes a scroll container: the fact value cell is `relative`; `CopyButton` wraps its live region and button in one `relative inline-flex` element; outer clip boxes report `scrollHeight == clientHeight`.
- change: `apps/wallet/src/widgets/swap/FactsGroup.tsx` (here), `apps/wallet/src/components/ui/controls.tsx` (for kit)
- proof: render activity "transaction detail" and desktop "d-tx-detail" at double text: zero cut findings; the last fact row and the explorer action reachable by scrolling.

### SWAP-7
- severity: broken
- where: desktop, swap, side card
- what: the side card always says "No price history yet / The rate above comes from the live quote." for every token, also PAX and SID which have price history elsewhere in the wallet.
- evidence: `apps/wallet/src/widgets/swap/SwapChartPanel.tsx:16-26` is a fixed empty state that never fetches; `useTokenCandlesQuery` at `apps/wallet/src/lib/queries/tokenDetail.ts:175-220` already serves PAX/WPAX, SID, cross-chain and pool candles and is used by the token page.
- expected: the side card draws the receive token's price chart from `useTokenCandlesQuery` with the token page's range control (1D, 1W, 1M, 1Y), price and change header, a skeleton while loading, an error line with Retry, and the empty state only when the query returns zero points.
- change: `apps/wallet/src/widgets/swap/SwapChartPanel.tsx`, `apps/wallet/src/widgets/swap/SwapWidget.tsx`
- proof: case: chart panel with mocked candles renders a line; render shell-d-swap default at 1280 and 1920 showing a chart for USDC/PAX.

### SWAP-8
- severity: wrong-flow
- where: phone and desktop, swap, approval step (both account kinds)
- what: a swap through the vault or the pool router approves an unlimited amount of the pay token; the review never says an approval happens or how much.
- evidence: `apps/wallet/src/lib/swap/sdk/pecor.ts:30-63` (`vaultApproval` approves `MAX_UINT256` to the vault), `apps/wallet/src/lib/swap/sdk/sidiora.ts:137-170` (`routerApproval` approves `MAX_UINT256` to the router), called at `apps/wallet/src/lib/swap/executor.ts:133,148,162`; only the multihop path approves the exact amount (`apps/wallet/src/lib/swap/build.ts:137`); the executor comment names the router as spender while the spender is the vault; the review lists rate, impact, minimum, fee, slippage, route and network only (`apps/wallet/src/widgets/swap/SwapReviewSheet.tsx:118-130`), the wording keys `approveToken` and `networkFee` are unused.
- expected: every path approves exactly `amountIn`; when an approval is needed the review shows a row "Approval · Allow <amount> <SYMBOL> for this swap" and the main button reads "Approve and swap"; the code comment names the real spender.
- change: `apps/wallet/src/lib/swap/sdk/pecor.ts`, `apps/wallet/src/lib/swap/sdk/sidiora.ts`, `apps/wallet/src/lib/swap/executor.ts`, `apps/wallet/src/widgets/swap/SwapReviewSheet.tsx`
- proof: SDK cases: the approval call data carries `amountIn`, never `2^256-1`; review case with an allowance below `amountIn` shows the approval row.

### SWAP-9
- severity: wrong-flow
- where: phone and desktop, swap through the pool router
- what: once any part of an approval is spent, every later pool-router swap sends a new approval transaction first.
- evidence: `apps/wallet/src/lib/swap/sdk/sidiora.ts:137-170` — no amount is passed, so `requiredAllowance` is `MAX_UINT256` and any allowance below it triggers a new approval (`apps/wallet/src/lib/swap/executor.ts:148,162`).
- expected: the required allowance is `amountIn`; no approval when the current allowance covers it.
- change: `apps/wallet/src/lib/swap/sdk/sidiora.ts`, `apps/wallet/src/lib/swap/executor.ts`
- proof: case: allowance equal to `amountIn` gives no approval transaction.

### SWAP-10
- severity: wrong-flow
- where: phone and desktop, swap with native PAX as pay token, "Max"
- what: Max fills the whole PAX balance with nothing kept for gas; the swap then fails on fees. "Not enough for fees" never shows.
- evidence: `apps/wallet/src/widgets/swap/SwapWidget.tsx:375-380` (`fillShare('max')` uses the raw balance); `apps/wallet/src/widgets/swap/SwapWidget.tsx:369` (`feesShort: false` hard-coded); state exists at `apps/wallet/src/widgets/swap/swapButtonState.ts:83`.
- expected: Max on native PAX keeps a gas reserve (estimated gas × gas price × 1.2 for approval plus swap legs); `feesShort` is true when the PAX balance after `amountIn` is below that reserve, and the button reads "Not enough PAX for fees".
- change: `apps/wallet/src/widgets/swap/SwapWidget.tsx`
- proof: cases: Max on PAX leaves the reserve; a PAX balance below the reserve shows the fees state; render swap "fees short".

### SWAP-11
- severity: wrong-flow
- where: phone and desktop, swap, quote unavailable
- what: when the quote request fails the button reads "No route" — the same as a pair without a route and as an unsupported token — and the notice shows the raw error text.
- evidence: `apps/wallet/src/widgets/swap/swapButtonState.ts:78,82`; raw text at `apps/wallet/src/widgets/swap/useSwapQuotes.ts:124` shown by `apps/wallet/src/widgets/swap/SwapForm.tsx:172`.
- expected: three distinct states: quote failed → button "Quote unavailable" (disabled) and notice "Couldn't get a price. Check your connection and try again." with Retry; no route → "No route for this pair"; unsupported token → "Token not supported for swaps". No raw error text on the page.
- change: `apps/wallet/src/widgets/swap/swapButtonState.ts`, `apps/wallet/src/widgets/swap/useSwapQuotes.ts`, `apps/wallet/src/widgets/swap/SwapForm.tsx`
- proof: button-state cases for each; render swap "quote unavailable" reading "Quote unavailable".

### SWAP-12
- severity: wrong-flow
- where: phone and desktop, swap, quote expiry
- what: every 30 s the receive amount blinks to a skeleton and the main button turns to "Getting best price", also when the user is about to press Review.
- evidence: `apps/wallet/src/widgets/swap/useSwapQuotes.ts:148` (`start(0)` at expiry resets to quoting), `apps/wallet/src/widgets/swap/useSwapQuotes.ts:7` (TTL 30 000).
- expected: a refresh keeps the last quote on screen until the new one arrives (stale while refreshing); the footnote reads "Updating price…" during the refresh; the button stays "Review".
- change: `apps/wallet/src/widgets/swap/useSwapQuotes.ts`
- proof: hook case: during a refresh `quote` stays defined and status is `refreshing`; render swap "filled" just after expiry.

### SWAP-13
- severity: wrong-flow
- where: phone and desktop, swap, after a confirmed swap
- what: balances and activity stay as they were before the swap; the pay balance still shows the old amount.
- evidence: `apps/wallet/src/widgets/swap/SwapWidget.tsx:255-260` resets the form only; balances come from the cached portfolio (`apps/wallet/src/widgets/swap/useSwapBalances.ts`).
- expected: on confirmation the portfolio, token balance and transaction history queries of the account are invalidated.
- change: `apps/wallet/src/widgets/swap/SwapWidget.tsx`
- proof: case: a confirmed result calls `invalidateQueries` for portfolio and history keys.

### SWAP-14
- severity: wrong-flow
- where: phone and desktop, swap result, fees picture
- what: "Get PAX" opens the explorer home page instead of a way to fund PAX.
- evidence: `apps/wallet/src/widgets/swap/SwapResult.tsx:187-193` (`shell.openExplorer('')`).
- expected: "Get PAX" opens the receive sheet for PAX (`shell.openSheet({ name: 'receive', token: 'pax' })`).
- change: `apps/wallet/src/widgets/swap/SwapResult.tsx`
- proof: case: the action opens the receive route.

### SWAP-15
- severity: wrong-flow
- where: phone and desktop, swap token chooser, receive side
- what: when the top-token list fails the receive list is empty; while a cached launchpad list exists the top-token list is not fetched for an hour.
- evidence: `apps/wallet/src/widgets/swap/useOutputTokens.ts:26,63,71-75` (one rejected fetch rejects the whole query; `initialDataUpdatedAt` + `staleTime` skip the fetch); `apps/wallet/src/widgets/swap/SwapWidget.tsx:522-542` passes `outputCatalogue.data ?? []`.
- expected: the receive list always contains the built-in swap tokens; a failed fetch shows a warning line "Couldn't load more tokens" with Retry above them; the top-token fetch runs on first open.
- change: `apps/wallet/src/widgets/swap/useOutputTokens.ts`, `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx`
- proof: hook case with a rejected fetch returns the built-in tokens; render chooser receive error.

### SWAP-16
- severity: wrong-flow
- where: phone and desktop, swap token chooser, pay side
- what: "Your tokens" lists tokens the user does not hold (the built-in list) while the portfolio loads or when only PAX is held; the popular chips on the pay side offer tokens with zero balance; the pay side has no loading or error state.
- evidence: `apps/wallet/src/widgets/swap/useHeldTokens.ts:22,52`; `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx:144`.
- expected: the pay list holds only tokens with a balance above zero (PAX always); a skeleton of 4 rows while loading; error line with Retry; no popular chips on the pay side.
- change: `apps/wallet/src/widgets/swap/useHeldTokens.ts`, `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx`
- proof: chooser cases for loading, error, only-PAX; render chooser pay side.

### SWAP-17
- severity: wrong-flow
- where: phone and desktop, swap token chooser, search
- what: the empty-search hint invites pasting an address, but a pasted address only filters the known list; an unknown token address finds nothing.
- evidence: `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx:36-40`.
- expected: either a valid unknown address is looked up (symbol, decimals) and offered as one row "Import <SYMBOL>", or the hint reads "Search by name or symbol".
- change: `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx`
- proof: chooser case with an unknown address.

### SWAP-18
- severity: inconsistent
- where: phone and desktop, swap, notices
- what: raw error text reaches the page in the token chooser and in the swap result ("Swap failed" with the bare reason).
- evidence: `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx:178`; `apps/wallet/src/widgets/swap/prettifyError.ts` (unclassified reasons pass through).
- expected: every failure maps to a sentence of the wording catalogue; unknown reasons read "Something went wrong. Try again." with the detail only behind "Show details".
- change: `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx`, `apps/wallet/src/widgets/swap/prettifyError.ts`
- proof: cases for an unclassified error in each.

### SWAP-19
- severity: inconsistent
- where: phone and desktop, swap, all states
- what: button labels, the slippage error, leg labels and error tips are fixed English, not from the active language.
- evidence: `apps/wallet/src/widgets/swap/swapButtonState.ts:21,72-83,116,120`; `apps/wallet/src/widgets/swap/swapFormat.ts:71-90` (`legRows`, `legStatusText`: "Swap leg n", "Approval", "Result unknown", "Confirmed", "Reverted", "Pending"); `apps/wallet/src/widgets/swap/prettifyError.ts`.
- expected: every text from `lib/locale/messages.ts` keys present in every language of the catalogue.
- change: `apps/wallet/src/widgets/swap/swapButtonState.ts`, `apps/wallet/src/widgets/swap/swapFormat.ts`, `apps/wallet/src/widgets/swap/prettifyError.ts`, `apps/wallet/src/lib/locale/messages.ts` (for locale)
- proof: case with a non-English catalogue shows no English label.

### SWAP-20
- severity: inconsistent
- where: phone and desktop, swap result, error tip
- what: the tip says "Tap Confirm Swap when you're ready." — there is no control with that name, and desktop has no tap.
- evidence: `apps/wallet/src/widgets/swap/prettifyError.ts:129`.
- expected: "Review the swap again when you're ready." naming the real control.
- change: `apps/wallet/src/widgets/swap/prettifyError.ts`
- proof: case on the tip text.

### SWAP-21
- severity: inconsistent
- where: phone and desktop, swap form, large text
- what: the pay and receive cards have a fixed height; at large text "$0.00" spills out of the card, "Balance…" is truncated and the token chip shows only its logo.
- evidence: `apps/wallet/src/widgets/swap/SwapForm.tsx:77-92` (`FieldCard` uses `h-amount-cell`).
- expected: `min-h-amount-cell`, content wraps; the token chip keeps logo and symbol.
- change: `apps/wallet/src/widgets/swap/SwapForm.tsx`
- proof: render swap filled and quote unavailable at double text: no cut, symbol visible.

### SWAP-22
- severity: inconsistent
- where: phone, swap, large text
- what: the chip row overlaps the receive card and "Max" is cut at the right edge.
- evidence: `apps/wallet/src/widgets/swap/SwapWidget.tsx:381-404`.
- expected: the chips wrap inside the 16 side gutter and never overlap the cards.
- change: `apps/wallet/src/widgets/swap/SwapWidget.tsx`
- proof: render swap filled at 360 and 390 double text.

### SWAP-23
- severity: inconsistent
- where: phone and desktop, swap, touch
- what: the notice action button (quote unavailable "Retry") is drawn 40 tall at large text and counts on an invisible extension for its touch size.
- evidence: `apps/wallet/src/components/ui/feedback.tsx:148-160` (`HIT` from `apps/wallet/src/components/ui/kit-styles.ts:12`).
- expected: the drawn button is at least 44 tall at every text size (`min-h-hit`).
- change: `apps/wallet/src/components/ui/feedback.tsx` (for kit)
- proof: render swap quote unavailable: zero touch findings.

### SWAP-24
- severity: inconsistent
- where: desktop, swap, quote footnote
- what: the footnote turns into a "Refresh quote" button only in the last 10 s; a control appears and disappears in the tab order.
- evidence: `apps/wallet/src/widgets/swap/SwapForm.tsx:186-199`.
- expected: the footnote is text only ("Price updates in 12 s"); the refresh is automatic (see SWAP-12).
- change: `apps/wallet/src/widgets/swap/SwapForm.tsx`
- proof: keyboard render shell-d-swap with no finding on the footnote.

### SWAP-25
- severity: inconsistent
- where: phone and desktop, swap, missing figures
- what: on no route / failed quote the receive amount is "—" but its fiat line reads "$0.00"; any token that is not PAX or a stablecoin always shows "$0.00".
- evidence: `apps/wallet/src/widgets/swap/swapFormat.ts:31` (`fiatText(null)` returns "$0.00"); `apps/wallet/src/widgets/swap/SwapForm.tsx:299,311`.
- expected: a missing figure is "—"; an unknown fiat value is not shown.
- change: `apps/wallet/src/widgets/swap/swapFormat.ts`, `apps/wallet/src/widgets/swap/SwapForm.tsx`
- proof: format case `fiatText(null) === '—'`; render quote unavailable.

### SWAP-26
- severity: inconsistent
- where: phone and desktop, swap, rate and minimum
- what: large inputs show "1 PAX ≈ 0 USDC"; small minimums show "0.0000".
- evidence: `apps/wallet/src/widgets/swap/swapFormat.ts:47` (at most 8 fixed decimals); `apps/wallet/src/widgets/swap/util.ts:89-97` (minimum always 4 decimals).
- expected: amounts show at least 4 significant digits; below the smallest shown step "< 0.00000001".
- change: `apps/wallet/src/widgets/swap/swapFormat.ts`, `apps/wallet/src/widgets/swap/util.ts`
- proof: format cases for 1e-12 and 1e-6 rates and minimums.

### SWAP-27
- severity: inconsistent
- where: phone and desktop, swap form, balances
- what: the pay balance shows the full amount, the receive balance a compact form ("1.23K") on the same kind of line.
- evidence: `apps/wallet/src/widgets/swap/SwapForm.tsx:211-227` vs `apps/wallet/src/widgets/swap/SwapForm.tsx:312-315`.
- expected: both use `formatTokenAmount`.
- change: `apps/wallet/src/widgets/swap/SwapForm.tsx`
- proof: render swap filled.

### SWAP-28
- severity: inconsistent
- where: desktop, swap, quote line open
- what: Rate shows twice: in the closed line and again inside the open rows.
- evidence: `apps/wallet/src/widgets/swap/QuoteRows.tsx:159-167` and `apps/wallet/src/widgets/swap/QuoteRows.tsx:126`.
- expected: the summary carries the rate; the open rows start with Route.
- change: `apps/wallet/src/widgets/swap/QuoteRows.tsx`
- proof: render shell-d-swap quote open.

### SWAP-29
- severity: inconsistent
- where: phone vs desktop, token chooser title
- what: phone titles read "You pay" / "You receive", desktop "Select pay token" / "Select receive token".
- evidence: `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx:258`; `apps/wallet/src/lib/locale/messages.ts:1019-1020`.
- expected: one title on both: "Select pay token" / "Select receive token".
- change: `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx`
- proof: render chooser on both interfaces.

### SWAP-30
- severity: inconsistent
- where: phone and desktop, slippage settings, keyboard
- what: each slippage option is its own tab stop and arrow keys do nothing; the custom field always draws the focus stroke; the default 1.50% opens in the custom field instead of a preset.
- evidence: `apps/wallet/src/widgets/swap/SwapSlippageSheet.tsx:74-81,99,128`; default `apps/wallet/src/lib/swap/constants.ts:139`.
- expected: one tab stop for the group, arrows move the choice (roving tabindex); the focus stroke only on `:focus-visible`; 1.5% is a preset or the default is one of the presets.
- change: `apps/wallet/src/widgets/swap/SwapSlippageSheet.tsx`
- proof: keyboard case on the radiogroup; render slippage sheet default.

### SWAP-31
- severity: inconsistent
- where: phone and desktop, swap review
- what: the review names the network as the fixed word "Paxeer" and never shows the network fee.
- evidence: `apps/wallet/src/widgets/swap/SwapReviewSheet.tsx:125`.
- expected: the network name from the active chain config; a "Network fee" row with the estimated fee in PAX and USD.
- change: `apps/wallet/src/widgets/swap/SwapReviewSheet.tsx`
- proof: review case shows the fee row.

### SWAP-32
- severity: polish
- where: phone and desktop, swap
- what: a one-second interval re-renders the whole swap widget for the countdown.
- evidence: `apps/wallet/src/widgets/swap/useSwapQuotes.ts:168`.
- expected: only the footnote re-renders each second.
- change: `apps/wallet/src/widgets/swap/useSwapQuotes.ts`, `apps/wallet/src/widgets/swap/SwapForm.tsx`
- proof: render count case.

### SWAP-33
- severity: polish
- where: code, swap directory
- what: dead parts: `SwapConfirmDialog.tsx`, `SwapErrorCard.tsx`, `TokenBadge.tsx` exported but unused, `SwapRecoveryActions.tsx` unreferenced; `onPaxscan` ignored by the connected widget.
- evidence: `apps/wallet/src/widgets/swap/index.ts`; `apps/wallet/src/widgets/swap/SwapWidget.tsx` (`ConnectedSwapWidget(_props)`).
- expected: removed, or wired.
- change: `apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx`, `apps/wallet/src/widgets/swap/SwapErrorCard.tsx`, `apps/wallet/src/widgets/swap/TokenBadge.tsx`, `apps/wallet/src/widgets/swap/SwapRecoveryActions.tsx`, `apps/wallet/src/widgets/swap/index.ts`
- proof: typecheck and swap cases pass.

### SWAP-34
- severity: wrong-flow
- where: phone and desktop, activity, after a failed or reverted swap
- what: a swap that failed or reverted shows in Activity as "Swap · Pending" with a spinner until the user acknowledges it elsewhere; with no hash the row cannot be opened.
- evidence: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:124-125` (every non-confirmed intent is "open"); `apps/wallet/src/widgets/swap/swapJournal.ts:135-143,176-177`; row at `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:257-276`.
- expected: the pending row only for progress `pending` or `partial`; a `failed` / `reverted` intent shows as a failed swap row (failed badge, "Failed") that opens the swap result with its recovery actions.
- change: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx`
- proof: case: a failed intent gives a failed row, not a pending one; render activity "pending swap" and "failed swap".

### SWAP-35
- severity: wrong-flow
- where: phone and desktop, activity list
- what: failed transactions look successful, and swaps, approvals and contract calls read "Sent −0.0 PAX To 0x…".
- evidence: `apps/wallet/src/lib/queries/transactions.ts:54-72` keeps only hash, from, to, amount, decimals, symbol, time — `status`, `tx_type`, `method`, fee of `apps/wallet/src/lib/data/facades/wallet.ts:136-178` are dropped; `apps/wallet/src/widgets/transactions/TransactionRow.tsx:108-131`.
- expected: rows carry status and kind: failed → failed badge and "Failed" sub line; approval → "Approve <SYMBOL>"; contract call → "Contract call" with the method name; swap → "Swap A → B".
- change: `apps/wallet/src/lib/queries/transactions.ts`, `apps/wallet/src/widgets/transactions/TransactionRow.tsx`
- proof: row cases per kind; render activity "activity failed list" with a failed badge.

### SWAP-36
- severity: wrong-flow
- where: desktop, activity, type filter and search
- what: the filters search only the rows already loaded; a search with no match among them shows "No results" and hides "Show more" although older pages exist.
- evidence: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:79-94,224-231,347-350`.
- expected: with no match and more pages, keep "Show more" under the empty state (or load pages until a match or the end); the empty state reads "No match in loaded activity".
- change: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx`
- proof: case: narrowed, zero matches, `done` false → Show more present.

### SWAP-37
- severity: wrong-flow
- where: phone and desktop, activity, signed out / locked
- what: without an address the list shows "No transactions yet" instead of a sign-in or unlock prompt.
- evidence: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:237,351-360`.
- expected: signed out → the sign-in entry; locked → unlock prompt.
- change: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx`
- proof: widget case with no account.

### SWAP-38
- severity: inconsistent
- where: phone vs desktop, activity
- what: the desktop has type chips and search, the phone has neither.
- evidence: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:291-327`.
- expected: the phone offers the same All / Sent / Received choice (chips under the tabs) and a search field in the header.
- change: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx`
- proof: render shell-activity with filter chips.

### SWAP-39
- severity: inconsistent
- where: phone and desktop, activity rows
- what: a PAX row shows its value at today's price and hides its time; other rows show the time. Token transfers show letter avatars, the detail shows the token's logo.
- evidence: `apps/wallet/src/widgets/transactions/TransactionRow.tsx:115,130` (`fiat ?? time`); `apps/wallet/src/widgets/transactions/TransactionRow.tsx:90` (no `src`).
- expected: every row shows its time; the logo from the token's icon url on every row.
- change: `apps/wallet/src/widgets/transactions/TransactionRow.tsx`, `apps/wallet/src/lib/queries/transactions.ts`
- proof: render activity "transactions with rows" and "token transfers".

### SWAP-40
- severity: inconsistent
- where: phone and desktop, activity
- what: day and time labels ("Today", "Yesterday", weekday and month names, "Just now", "12 min ago", "last updated", "Earlier") are fixed English.
- evidence: `apps/wallet/src/widgets/transactions/groupByDay.ts:3-4,19-23,35-42,62`.
- expected: from the wording catalogue and `Intl.DateTimeFormat` of the active language.
- change: `apps/wallet/src/widgets/transactions/groupByDay.ts`, `apps/wallet/src/lib/locale/messages.ts` (for locale)
- proof: case with a non-English language.

### SWAP-41
- severity: polish
- where: phone and desktop, activity
- what: the chosen tab flashes: the list first draws "Transactions" then switches to the remembered tab; relative times ("Just now") never update while the page stays open.
- evidence: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx:58-65,147-148,218`.
- expected: initial state from the remembered tab; a one-minute tick refreshes time labels.
- change: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx`
- proof: case: remembered "transfers" renders first.

### SWAP-42
- severity: polish
- where: phone and desktop, activity rows
- what: zero-value calls show "−0.0 PAX".
- evidence: `apps/wallet/src/widgets/transactions/TransactionRow.tsx:35-39,129`.
- expected: no amount for a zero-value call (kind label only).
- change: `apps/wallet/src/widgets/transactions/TransactionRow.tsx`
- proof: row case for value 0.

### SWAP-43
- severity: wrong-flow
- where: phone and desktop, transaction detail of a swap
- what: a swap paying native PAX reads "Received +Y USDC" (the PAX paid is missing); a token-to-token swap reads "2 token transfers" instead of what was paid and received.
- evidence: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:186-203,224-236`.
- expected: a swap (value or transfer out plus transfer in) is titled "Swap" with the amount line "−X A → +Y B".
- change: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx`
- proof: cases for PAX→token and token→token records; render tx detail swap.

### SWAP-44
- severity: wrong-flow
- where: phone and desktop, transaction detail of an approval or contract call
- what: an approval or zero-value contract call by the user is titled "Sent" with "−0 PAX".
- evidence: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:191-203,226-236` (direction only).
- expected: approval → "Approve <SYMBOL>" with spender and amount ("Unlimited" when max); other calls → "Contract call" with the method name; no 0 amount line.
- change: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx`
- proof: cases for an approval record and a call record.

### SWAP-45
- severity: wrong-flow
- where: phone and desktop, transaction detail, just-sent transaction
- what: a hash opened before the indexer has it (from the swap result "View details" or a fresh send) shows "Couldn't load" at once; token transfers are read once and never again, so a detail opened while pending still lacks them after confirmation; a transfer read failure is silent and only adds "last updated".
- evidence: `apps/wallet/src/lib/queries/txDetail.ts:33-61` (retry 1; `refetch` refetches the transaction only; `transferStatus` unused); `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:261,296,374-383,426`.
- expected: not-found within the first 5 minutes is shown as pending and polled every 4 s; the poll refetches transaction and transfers; a transfer failure shows "Token transfers unavailable" with Retry.
- change: `apps/wallet/src/lib/queries/txDetail.ts`, `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx`
- proof: query cases for 404 then found, and pending then confirmed with transfers.

### SWAP-46
- severity: wrong-flow
- where: phone and desktop, transaction detail, pending
- what: a dropped or long-stuck transaction polls every 4 s forever with a spinner.
- evidence: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:254-263`.
- expected: after 10 minutes the poll slows to 30 s and a line reads "Still pending. Check it in the explorer." beside the explorer action.
- change: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx`
- proof: fake-timer case.

### SWAP-47
- severity: inconsistent
- where: phone and desktop, transaction detail, fee
- what: the network fee shows with a minus sign, also on received transactions whose fee the sender paid.
- evidence: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:211-217,321`.
- expected: "0.000123 PAX" without sign; on a received transaction the row reads "Network fee · Paid by sender".
- change: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx`
- proof: cases sent/received.

### SWAP-48
- severity: inconsistent
- where: phone and desktop, transaction detail
- what: raw error text in the load failure, a raw-digit message "Amount unavailable (precision unknown; raw: …)", and fixed English: "No wallet transfer", "N token transfers", "Paxeer", the date "Jan 1, 2026 at 12:00 PM", "< 0.00001 PAX", gas units.
- evidence: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:103-137,199-203,212-216,279,320,381`.
- expected: missing amount "—"; load failure reads "Couldn't load this transaction." without raw text; all words from the catalogue; date via `Intl.DateTimeFormat` of the active language; network name from chain config.
- change: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx`, `apps/wallet/src/lib/locale/messages.ts` (for locale)
- proof: case with a non-English language and with unknown decimals.

### SWAP-49
- severity: inconsistent
- where: phone and desktop, transaction detail, self transfer
- what: a transfer to oneself is titled "Sent".
- evidence: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:234-235`.
- expected: "Sent to self" (the key `selfTransfer` already used for transfer rows).
- change: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx`
- proof: case.

### SWAP-50
- severity: inconsistent
- where: phone and desktop, transaction detail, token transfer rows
- what: transfer rows use letter avatars while the header uses the token logo.
- evidence: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx:444-450` (`RowIcon` without the icon url).
- expected: the token's `icon_url` in every row.
- change: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx`
- proof: render tx detail with transfers.

### SWAP-51
- severity: polish
- where: phone and desktop, transaction detail, copy
- what: copying gives three signals at once: the tick, a spoken "Copied" and a toast.
- evidence: `apps/wallet/src/widgets/txDetail/shell-route.tsx:91`; `apps/wallet/src/components/ui/controls.tsx:497-502`.
- expected: tick plus spoken status; no toast.
- change: `apps/wallet/src/widgets/txDetail/shell-route.tsx`
- proof: case: copy shows no toast.

### SWAP-52
- severity: polish
- where: desktop, transaction detail
- what: "View in explorer" sits at the end of the scrolling body; at large text it is out of view.
- evidence: `apps/wallet/src/widgets/txDetail/shell-route.tsx:70-74` with the in-flow pinned band (`apps/wallet/src/widgets/shell/ShellPinnedActions.tsx:115`).
- expected: the explorer action in the dialog footer, always visible.
- change: `apps/wallet/src/widgets/txDetail/shell-route.tsx`
- proof: render d-tx-detail double text.

## Proposed tasks

1. Swap execution and approvals — SWAP-1, SWAP-8, SWAP-9 — paths: `apps/wallet/src/lib/swap/executor.ts`, `apps/wallet/src/lib/swap/build.ts`, `apps/wallet/src/lib/swap/sdk/pecor.ts`, `apps/wallet/src/lib/swap/sdk/sidiora.ts` — views: cases only (no surface state); add the approval row in task 3.
2. Swap form, quotes and side card — SWAP-2, SWAP-4, SWAP-5, SWAP-7, SWAP-10, SWAP-11, SWAP-12, SWAP-13, SWAP-21, SWAP-22, SWAP-24, SWAP-25 (form part), SWAP-27, SWAP-28, SWAP-32 — paths: `apps/wallet/src/widgets/swap/SwapWidget.tsx`, `apps/wallet/src/widgets/swap/SwapForm.tsx`, `apps/wallet/src/widgets/swap/swapButtonState.ts`, `apps/wallet/src/widgets/swap/useSwapQuotes.ts`, `apps/wallet/src/widgets/swap/QuoteRows.tsx`, `apps/wallet/src/widgets/swap/SwapChartPanel.tsx` — views: shell-swap, shell-d-swap.
3. Swap review, result and errors — SWAP-3, SWAP-8 (review row), SWAP-14, SWAP-18 (prettifyError), SWAP-19, SWAP-20, SWAP-25 (fiatText), SWAP-26, SWAP-31, SWAP-33 — paths: `apps/wallet/src/widgets/swap/SwapReviewSheet.tsx`, `apps/wallet/src/widgets/swap/SwapResult.tsx`, `apps/wallet/src/widgets/swap/prettifyError.ts`, `apps/wallet/src/widgets/swap/swapFormat.ts`, `apps/wallet/src/widgets/swap/util.ts`, `apps/wallet/src/widgets/swap/index.ts`, `apps/wallet/src/widgets/swap/SwapConfirmDialog.tsx`, `apps/wallet/src/widgets/swap/SwapErrorCard.tsx`, `apps/wallet/src/widgets/swap/TokenBadge.tsx`, `apps/wallet/src/widgets/swap/SwapRecoveryActions.tsx` — views: shell-swap, shell-d-swap (review, result states).
4. Token chooser, token lists and slippage — SWAP-15, SWAP-16, SWAP-17, SWAP-18 (chooser), SWAP-29, SWAP-30 — paths: `apps/wallet/src/widgets/swap/TokenChooserSheet.tsx`, `apps/wallet/src/widgets/swap/useHeldTokens.ts`, `apps/wallet/src/widgets/swap/useOutputTokens.ts`, `apps/wallet/src/widgets/swap/SwapSlippageSheet.tsx` — views: shell-swap, shell-d-swap (chooser, slippage states).
5. Activity list — SWAP-34, SWAP-35, SWAP-36, SWAP-37, SWAP-38, SWAP-39, SWAP-40, SWAP-41, SWAP-42 — paths: `apps/wallet/src/widgets/transactions/TransactionsWidget.tsx`, `apps/wallet/src/widgets/transactions/TransactionRow.tsx`, `apps/wallet/src/widgets/transactions/groupByDay.ts`, `apps/wallet/src/lib/queries/transactions.ts` — views: shell-activity, shell-d-activity.
6. Transaction detail — SWAP-6 (fact cell), SWAP-43, SWAP-44, SWAP-45, SWAP-46, SWAP-47, SWAP-48, SWAP-49, SWAP-50, SWAP-51, SWAP-52 — paths: `apps/wallet/src/widgets/txDetail/TxDetailWidget.tsx`, `apps/wallet/src/widgets/txDetail/shell-route.tsx`, `apps/wallet/src/lib/queries/txDetail.ts`, `apps/wallet/src/widgets/swap/FactsGroup.tsx` — views: shell-activity (transaction detail), shell-d-activity (d-tx-detail).

for kit
- SWAP-6 (copy control): `apps/wallet/src/components/ui/controls.tsx` — wrap the `CopyButton` live region and button in one `relative inline-flex` element.
- SWAP-23: `apps/wallet/src/components/ui/feedback.tsx` — the `Notice` action is drawn at least 44 tall at every text size.

for locale
- SWAP-19, SWAP-40, SWAP-48: `apps/wallet/src/lib/locale/messages.ts` — new keys for the swap button states, slippage error, leg labels, error tips, day/time labels, detail kind titles and fee wording, in every language of the catalogue. Tasks 2, 3, 5 and 6 read these keys.
