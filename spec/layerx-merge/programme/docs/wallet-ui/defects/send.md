# Wallet interface: open defects of send and receive

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

SEND-1
severity: broken
where: phone and desktop · send result · pending or status-unknown transfer closed with Close, Escape, back or a drag
what: The stored transfer is cleared only by Done on a finished state or by Try again. After a non-final result is closed, every later Send opens that old result straight away. A transfer that never settles therefore blocks Send for that account and chain permanently. The cleanup on dismiss is meant to clear it once the transfer is final, but it can never run, because nothing ever calls `setTerminal`.
evidence: apps/wallet/src/widgets/send/SendFlowProvider.tsx:226-233 (open pushes `result` when a stored transfer exists), :322-329 (cleanup reads `terminal.current`), :493-504 (`finish`, `setTerminal` never called); apps/wallet/src/components/TransferSuccess.tsx:305,313 (`onDone(terminal)` with false on a pending Close); apps/wallet/src/widgets/send/steps/ResultStep.tsx:48
expected: The result page reports its state to the flow (`setTerminal(true)` once it is completed, reverted or replaced), so a drag or Escape clears a finished transfer. A pending transfer that the user closes opens a fresh Send next time. Its progress then lives only in Activity as a pending row, and the send sheet's root shows a one-line "A transfer is still pending · View" notice that opens the result page. Send is never blocked.
change: apps/wallet/src/widgets/send/SendFlowProvider.tsx, apps/wallet/src/widgets/send/steps/ResultStep.tsx
proof: Add a case that closes a pending result and then opens Send: the token step shows, with the pending notice. Add a second case: a completed result dismissed by drag leaves nothing stored. Render shell-send state "pending closed then reopened".

SEND-2
severity: broken
where: phone and desktop · send token step (and every entry with a prefilled token, recipient or amount) · portfolio read failed
what: `loading` stays true whenever the portfolio query has no data, including after it fails. The token step shows skeleton rows forever with no error and no retry. Prefilled entries (from a token page, a contact, a retry) are never applied, because the flow waits for `!tokensLoading`. A scanned code says to wait for assets, also forever. The fallback token list is built but never shown.
evidence: apps/wallet/src/widgets/send/useSendableTokens.ts:406 (`loading: portfolioQuery.isPending || !portfolioQuery.data`), :359-371 (fallback list); apps/wallet/src/widgets/send/SendFlowProvider.tsx:226-265 (resolution gated on `!tokensLoading`); apps/wallet/src/widgets/send/steps/TokenStep.tsx:46-50
expected: `loading` is true only while the query is pending. On error the hook returns `error` and `refetch`. The token step then shows the fallback list (the native PAX row at least) above a warning Notice "Balances could not be loaded" with a "Try again" button that refetches. Prefilled entries then resolve against the fallback list.
change: apps/wallet/src/widgets/send/useSendableTokens.ts, apps/wallet/src/widgets/send/SendFlowProvider.tsx, apps/wallet/src/widgets/send/steps/TokenStep.tsx
proof: Add a case with a rejecting portfolio query: the PAX row and the Notice appear and "Try again" refetches. Add a case where a prefilled entry resolves with the query failed. Render shell-send state "token load failed".

SEND-3
severity: broken
where: phone and desktop · send review → result
what: Confirm reaches the result with `replace`, which swaps out only the review frame. The stack is then token, recipient, amount, result. Back, Escape or the back control on the result returns to the filled-in amount step, and one more Review then Confirm sends the same transfer a second time. On a failure, back also lands on the amount step rather than the review the user came from.
evidence: apps/wallet/src/widgets/send/SendFlowProvider.tsx:439,451 (`shell.replace({ screen: 'send', page: 'result' })`); apps/wallet/src/widgets/shell/navigator.ts:410-433 (`replace` swaps only the top frame)
expected: A sent transfer replaces the whole flow stack with the result as the only page, so there is no back target and the result offers Done or Close only. A failed transfer pushes the failure on top of the review, so back returns to the unchanged review.
change: apps/wallet/src/widgets/send/SendFlowProvider.tsx
proof: Add a case: after a sent outcome the stack depth is 1 and back closes the sheet. Add a case: after a failed outcome back shows the review. Render shell-send states "sent" and "failed → back".

SEND-4
severity: broken
where: phone · send review while submitting
what: While a transfer is being submitted, the phone's Escape key and the browser or system back gesture still pop the review page. The flow's submit hold is honoured only by a drag and a scrim press. The user leaves the pending page mid-submit and never sees the outcome page, and the result `replace` then swaps out whichever frame is now on top.
evidence: apps/wallet/src/widgets/shell/ShellLayout.tsx:59-69 (Escape calls `core.pop()` with no hold check); apps/wallet/src/widgets/shell/ShellProvider.tsx:246-283 (popstate pops with no hold check), :336-345 (`pop` guarded only by dirty); apps/wallet/src/widgets/shell/PageSheetHost.tsx:31 (holds checked only for drag and scrim)
expected: While any hold is active, Escape, the back control, the system back gesture and popstate leave the top page in place. A popstate re-pushes its history entry, and the gesture shows no motion.
change: apps/wallet/src/widgets/shell/ShellLayout.tsx, apps/wallet/src/widgets/shell/ShellProvider.tsx
proof: Add a shell case: with `hold('send')` active, Escape and a popstate leave the stack unchanged. Render shell-send state "review submitting" with Escape pressed.

SEND-5
severity: broken
where: phone and desktop · send result after a reload, or a reopened stored transfer
what: The result names the token from the flow's current selection, falling back to PAX, and not the transfer's own symbol. After a reload, a token transfer recovered from storage is shown as "… PAX", so the result page states the wrong asset. The recipient name is lost too.
evidence: apps/wallet/src/widgets/send/steps/ResultStep.tsx:39 (`const symbol = token?.symbol ?? 'PAX'`), :44
expected: The result reads the symbol, decimals and recipient label from the stored transfer record (`transfer.symbol`, `transfer.recipientLabel`). The record keeps the label, and the selected token is never used for a stored transfer.
change: apps/wallet/src/widgets/send/steps/ResultStep.tsx, apps/wallet/src/widgets/send/SendFlowProvider.tsx
proof: Add a case: a stored ERC-20 transfer opened with no selection shows its own symbol and the contact name. Render shell-send state "result after reload (token)".

SEND-6
severity: broken
where: phone and desktop · send failed page
what: The failed page prints the provider's raw error text, for example "gateway request failed: 503", or the hard-coded English 'Transaction failed'. Nothing tells the user what happened, whether funds moved, or what to do next.
evidence: apps/wallet/src/widgets/send/SendFlowProvider.tsx:446-450; apps/wallet/src/widgets/send/steps/ResultStep.tsx:98-100
expected: The outcome is mapped to a known reason, each with localized wording: rejected by you (no error page, back to the review), insufficient funds, network unreachable ("The network could not be reached. Nothing was sent." with Try again), nonce or replacement, and unknown ("The transfer could not be sent. Nothing left your wallet."). No status code, URL, address or raw message reaches the page; the raw text goes only to the diagnostics log.
change: apps/wallet/src/widgets/send/SendFlowProvider.tsx, apps/wallet/src/widgets/send/sendEntry.ts, apps/wallet/src/widgets/send/steps/ResultStep.tsx
proof: Add a mapping case per reason, including that "gateway request failed: 503" maps to the network wording. Render shell-send state "failed" at 390 and 1280: no digits from a status code appear.

SEND-7
severity: broken
where: phone and desktop · send review · Confirm pressed with a missing token, account or snapshot
what: `confirm` returns silently when the reviewed snapshot, the selected token or the active account is missing. The Confirm press does nothing, and no message or route explains why.
evidence: apps/wallet/src/widgets/send/SendFlowProvider.tsx:415
expected: Each missing piece leads somewhere. A missing snapshot leaves the review with the "details changed" notice on the amount page (as `leaveReview` does). A missing account shows the locked or signed-out state with Unlock or Sign in. A missing token returns to the token step.
change: apps/wallet/src/widgets/send/SendFlowProvider.tsx
proof: Add a case per missing piece: the press always changes the page or shows a notice. Render shell-send state "review confirm with lost token".

SEND-8
severity: broken
where: phone and desktop · send result · transfer observation
what: Any single failed status read resets the result to "Status unknown" and clears the step ladder, even after the transfer was seen as included. A short network blip makes a sent transfer look lost.
evidence: apps/wallet/src/components/TransferSuccess.tsx:207-218
expected: A failed read keeps the last known state and steps. After 3 failed reads in a row it shows the footnote "Waiting for connection" under the ladder, and it never moves an observed state back to unknown.
change: apps/wallet/src/components/TransferSuccess.tsx
proof: Add a case: included, then a read error, then included again, and the steps never clear. Add a case: three errors show the footnote. Render shell-send state "pending offline".

SEND-9
severity: wrong-flow
where: phone and desktop · send amount or review · wallet locks (timeout) or is still connecting
what: The snapshot guard demands status `ready`. A lock on the review pops back to the amount step with "The wallet or network changed". Pressing Review while locked throws the chain message ("switch network"). The user is told the network changed when the wallet only locked, and is never offered Unlock.
evidence: apps/wallet/src/widgets/send/SendFlowProvider.tsx:174,189-204; apps/wallet/src/widgets/send/steps/ReviewStep.tsx:69-73; apps/wallet/src/widgets/send/useSendForm.ts:196-205
expected: Locked and connecting are their own states, separate from a changed context. The review stays in place and shows a warning Notice "Unlock to send" with an Unlock button. The snapshot is compared again after unlock, and only a real change of account, chain or epoch leaves the review.
change: apps/wallet/src/widgets/send/SendFlowProvider.tsx, apps/wallet/src/widgets/send/useSendForm.ts, apps/wallet/src/widgets/send/steps/ReviewStep.tsx
proof: Add a case: a lock on the review keeps the review and shows the unlock Notice, and after unlock Confirm works. Render shell-send state "review locked".

SEND-10
severity: wrong-flow
where: phone and desktop · send recipient and review · after any scan error or a stale submit
what: `scanError` is cleared only by a successful scan or a context change. A failed scan, or the stale-submit "The wallet or network changed…" message, stays as the recipient field's error and also as an error Notice on the review page. It persists after the user types a valid address and walks forward.
evidence: apps/wallet/src/widgets/send/sendState.ts:306-357,386; apps/wallet/src/widgets/send/steps/RecipientStep.tsx:50; apps/wallet/src/widgets/send/steps/ReviewStep.tsx:142
expected: A scan error clears on any edit of the recipient field, on paste, on choosing a row and on leaving the recipient page. The stale-submit message is a context notice of its own and is not stored as `scanError`. The review never shows a scan error.
change: apps/wallet/src/widgets/send/sendState.ts, apps/wallet/src/widgets/send/steps/RecipientStep.tsx, apps/wallet/src/widgets/send/steps/ReviewStep.tsx
proof: Add a case: scan fails, then typing a valid address leaves no field error and the review shows no error Notice. Render shell-send state "review after failed scan".

SEND-11
severity: wrong-flow
where: phone and desktop · send failed page · Try again when the chain changed or the token is unknown
what: When the retry plan's step is the root, Try again replaces to the recipient page with the recipient and amount cleared, and skips the token step. The user loses both inputs and does not see which token is now selected.
evidence: apps/wallet/src/widgets/send/SendFlowProvider.tsx:470-492 (root branch at :484-491)
expected: Try again with a root plan returns to the token step and keeps the recipient and amount as held values. They are applied after the token is chosen, as with any prefilled entry.
change: apps/wallet/src/widgets/send/SendFlowProvider.tsx
proof: Add a case: chain mismatch, then Try again, shows the token step, and after a choice the recipient and amount are filled. Render shell-send state "failed → try again (chain changed)".

SEND-12
severity: wrong-flow
where: phone and desktop · send amount · Max chip on PAX; review shortfall
what: Max on the native token fills 100% of the balance with no fee reserve. The amount step never mentions the fee. The shortfall appears only on the review, as a warning, while Confirm stays enabled, so the transfer is bound to fail.
evidence: apps/wallet/src/widgets/send/useSendForm.ts:174-188; apps/wallet/src/widgets/send/steps/AmountStep.tsx:42-49,114-125; apps/wallet/src/widgets/send/steps/ReviewStep.tsx:132-136,152-169
expected: Max on PAX fills balance minus the previewed fee, or minus the fee for 210 000 gas when no preview exists yet, and shows the footnote "Network fee kept back". On the amount step a shortfall blocks Review with the label "Not enough PAX for the fee". On the review, Confirm is disabled while a shortfall exists, and the Notice tone is error.
change: apps/wallet/src/widgets/send/useSendForm.ts, apps/wallet/src/widgets/send/steps/AmountStep.tsx, apps/wallet/src/widgets/send/steps/ReviewStep.tsx
proof: Add cases: Max on PAX leaves the fee; a shortfall disables Review and Confirm. Render shell-send states "amount max" and "review shortfall".

SEND-13
severity: wrong-flow
where: phone and desktop · send amount
what: There is no fiat/token switch. The kit's AmountEntry takes `onFlip`, but the step does not pass it, so the user can only type token units, and the converted line is display-only.
evidence: apps/wallet/src/widgets/send/steps/AmountStep.tsx:95-105; apps/wallet/src/components/ui/controls.tsx:731-822 (`onFlip`)
expected: When the token has a price, the step passes `onFlip`. Flipping switches the input unit between the token and USD, keeps the same value, and shows the other unit on the converted line with "≈". Without a price there is no flip control.
change: apps/wallet/src/widgets/send/steps/AmountStep.tsx, apps/wallet/src/widgets/send/useSendForm.ts
proof: Add a case: flip, type 10 USD, and the token amount equals 10 / price, rounded to the token's decimals. Render shell-send state "amount fiat".

SEND-14
severity: wrong-flow
where: phone and desktop · send recipient · typing a name
what: The field accepts only a hex address. A typed name fails with the raw address validator message. The wallet has name lookup helpers that the send flow never uses, and the placeholder says "Enter an address".
evidence: apps/wallet/src/widgets/send/steps/RecipientStep.tsx:56-65,101; apps/wallet/src/lib/pns.ts (`fetchDomainDetail`, `fetchAddressName`, unused by send)
expected: A value that is not an address is looked up as a name, after a 300 ms pause, through `fetchDomainDetail`. A hit shows the helper "Sending to {name} · {6…4}" and enables Next. A miss shows "No address found for this name". The placeholder reads "Address or name".
change: apps/wallet/src/widgets/send/steps/RecipientStep.tsx, apps/wallet/src/widgets/send/sendState.ts
proof: Add cases for a name hit and a name miss. Render shell-send state "recipient name".

SEND-15
severity: wrong-flow
where: phone and desktop · Contacts
what: A contact row only opens its edit form. No interface offers "Send to this contact", except a palette command on the desktop, so the contact entry to the send flow is missing.
evidence: apps/wallet/src/widgets/contacts/ContactsPage.tsx:42-49,136
expected: Each contact row has a trailing Send action, and the edit form a Send button. Both navigate `{ screen: 'send', to: contact.address }` with the contact's name as the recipient label.
change: apps/wallet/src/widgets/contacts/ContactsPage.tsx
proof: Add a case: Send on a contact opens the send flow with the recipient filled and named. Render the contacts view with the action shown.

SEND-16
severity: wrong-flow
where: phone and desktop · send recipient · Paste
what: Paste writes the clipboard into the field without checking it. An invalid clipboard gives no message until Next. A valid address does not move on, and nothing names it when it matches a contact or one of the user's accounts.
evidence: apps/wallet/src/widgets/send/steps/RecipientStep.tsx:66-73
expected: Paste trims the text, validates it at once, and either shows the field error or sets the recipient with a matching contact or account name in the "Sending to" helper. Focus stays on Next. A paste failure toast uses the warning tone, since it is a refusal and not an error.
change: apps/wallet/src/widgets/send/steps/RecipientStep.tsx
proof: Add cases: an invalid paste shows the error at once, and a pasted contact address shows the helper. Render shell-send state "recipient pasted".

SEND-17
severity: wrong-flow
where: phone and desktop · send recipient · scan of a plain address
what: A scan that carries only an address fills the field and stays on the recipient page. A scan with an amount or token goes forward. The user has to press Next after a scan that has already been read.
evidence: apps/wallet/src/widgets/send/SendFlowProvider.tsx:309-320
expected: A valid address-only scan sets the recipient and pushes `to/amount`, as choosing a row does.
change: apps/wallet/src/widgets/send/SendFlowProvider.tsx
proof: Add a case: an address-only scan lands on the amount step. Render shell-send state "scanner" then "amount".

SEND-18
severity: wrong-flow
where: desktop · send form (every step)
what: Escape on the desktop closes the whole send flow from any step, through the discard prompt. On the phone, Escape goes back one step. The same key does different things on the two interfaces, and an Escape on the amount step drops the token and recipient choices.
evidence: apps/wallet/src/widgets/shell/ShellProvider.tsx:514-534
expected: Desktop Escape in a stacked sheet goes back one step, and only on the first step does it close, through the discard prompt when the flow is dirty. An open popover or dialog layer takes Escape first.
change: apps/wallet/src/widgets/shell/ShellProvider.tsx
proof: Add a shell case: Escape on the amount page shows the recipient page, and on the token page it shows the discard prompt. Render shell-d-send state "amount Escape".

SEND-19
severity: wrong-flow
where: phone and desktop · send amount · invalid amount (too many decimals, zero, negative, non-numeric, no token)
what: Review is blocked only for an empty amount or an insufficient balance. Too many decimals shows an error, yet Review is enabled and leads to a failing review. "0" and a missing token also pass. Whether a problem is live is decided by matching English message text, so it breaks in every other language.
evidence: apps/wallet/src/widgets/send/steps/AmountStep.tsx:14,37-49; apps/wallet/src/widgets/send/sendEntry.ts (`amountProblem`)
expected: `amountProblem` returns a typed code (`empty | zero | decimals | insufficient | noToken`). Every code blocks Review, and the button names what is missing: "Enter an amount", "Too many decimals (max {n})", "Not enough {symbol}", "Choose a token". Codes are compared, never message text.
change: apps/wallet/src/widgets/send/sendEntry.ts, apps/wallet/src/widgets/send/steps/AmountStep.tsx
proof: Add a case per code checking the disabled Review label, and one in a non-English locale. Render shell-send state "amount decimals".

SEND-20
severity: wrong-flow
where: phone and desktop · send token step on open
what: The first token is preselected, so its row shows the checked tick before the user chose anything. The live phone and desktop views show PAX already checked.
evidence: apps/wallet/src/widgets/send/steps/TokenStep.tsx:66-73
expected: The tick shows only for a token the user chose or the entry named, such as a token page or a retry. On a plain open no row is checked.
change: apps/wallet/src/widgets/send/steps/TokenStep.tsx, apps/wallet/src/widgets/send/SendFlowProvider.tsx
proof: Add a case: a plain open has no checked row, and an open from a token page checks that token. Render shell-send state "default".

SEND-21
severity: wrong-flow
where: phone and desktop · receive · address not yet known (loading, locked, signed out)
what: With no address the QR card encodes an empty string, the account name is blank and the address line is empty. There is no skeleton, no message and no way forward. Copy and Share are disabled with no reason given.
evidence: apps/wallet/src/widgets/receive/ReceiveWidget.tsx:37,62-66,75,93
expected: While loading, the QR area shows a 200 (240 on the desktop) skeleton and the name and address rows show text skeletons. When locked or signed out, the page shows the state's Notice with Unlock or Sign in in the pinned band in place of Share and Copy.
change: apps/wallet/src/widgets/receive/ReceiveWidget.tsx
proof: Add cases for loading and locked. Render shell-receive state "receive loading".

SEND-22
severity: wrong-flow
where: phone and desktop · receive · Share where the system share sheet is missing
what: Without the share sheet, Share falls back to copying, and the feedback flips the Copy button to "Copied" rather than Share. On a phone browser with no share sheet the Share button is still shown and does what Copy does.
evidence: apps/wallet/src/widgets/receive/ReceiveWidget.tsx:53-58,91-95
expected: Share is shown only where the share sheet exists. Copy alone then takes the full pinned width.
change: apps/wallet/src/widgets/receive/ReceiveWidget.tsx
proof: Add a case: without `navigator.share` only Copy shows. Render shell-receive state "receive" with no share sheet.

SEND-23
severity: wrong-flow
where: desktop · command palette · contact command
what: The palette's contact command opens Send with a recipient but no token. The flow holds the address and lands on the token step, and it never shows who the send is for.
evidence: apps/wallet/src/widgets/send/palette.ts:27-31
expected: The command carries the contact's name, and the token step shows the helper "Sending to {name}" above the list. If there is exactly one sendable token, the flow goes straight to the amount step.
change: apps/wallet/src/widgets/send/palette.ts, apps/wallet/src/widgets/send/steps/TokenStep.tsx
proof: Add a case: the palette contact command shows the named helper on the token step. Render shell-d-send state "token (from contact)".

SEND-24
severity: wrong-flow
where: phone and desktop · send recipient · own active address
what: Typing or pasting the active account's own address gives no warning, and the flow continues to a send to oneself.
evidence: apps/wallet/src/widgets/send/steps/RecipientStep.tsx:56-65
expected: The active address shows the warning helper "This is your current account" and Next stays enabled. Another of the user's accounts is named by its account name.
change: apps/wallet/src/widgets/send/steps/RecipientStep.tsx
proof: Add a case: the own address shows the helper. Render shell-send state "recipient self".

SEND-25
severity: wrong-flow
where: phone and desktop · send · approval registration
what: If building the reviewed request fails, the adapter registers nothing and reports nothing. The later approval then runs without the reviewed request, or fails with an unrelated message.
evidence: apps/wallet/src/widgets/send/approval-adapter.ts:171-173
expected: A build failure returns an error to `confirm`, which shows the unknown-reason failure page (SEND-6) and does not submit.
change: apps/wallet/src/widgets/send/approval-adapter.ts, apps/wallet/src/widgets/send/SendFlowProvider.tsx
proof: Add a case: a build throw leads to the failure page and no submission.

SEND-26
severity: inconsistent
where: phone and desktop · send review · Network fee info
what: The fee information sheet or popover still lists a "Fee mode" row with the raw value "auto · rpc", and its body text mentions the fee mode and its source. The review itself dropped that row.
evidence: apps/wallet/src/widgets/send/steps/FeeInfoSheet.tsx (feeMode row: `${known.mode} · ${known.source}`); apps/wallet/src/lib/locale/messages.ts (`send.feeInfoBody`)
expected: The info shows Network fee, Gas limit and Max fee per gas only. The body reads "The network fee pays validators to include your transfer. It is estimated now and charged in PAX." No raw mode or source string appears.
change: apps/wallet/src/widgets/send/steps/FeeInfoSheet.tsx
proof: Render shell-send state "fee info" and shell-d-send state "fee popover": no "auto" or "rpc" text.

SEND-27
severity: inconsistent
where: desktop · send failed
what: The failed page's container centres its children, so the ButtonPair shrinks to its content and "Try again" wraps onto two lines.
evidence: apps/wallet/src/widgets/send/steps/ResultStep.tsx:88,102-109
expected: The ButtonPair spans the full content width (`self-stretch`), with both buttons 44 high, one line each, in the pinned band as on every other step.
change: apps/wallet/src/widgets/send/steps/ResultStep.tsx
proof: Render shell-d-send state "failed" at 1280 and 1920: both labels sit on one line and the pair spans the width.

SEND-28
severity: inconsistent
where: phone · send review
what: The phone review has a single "Confirm send" button with no Cancel. The desktop review has Cancel plus Confirm. The phone has no in-page way to step back except the header back control.
evidence: apps/wallet/src/widgets/send/steps/ReviewStep.tsx:152-169
expected: Both interfaces show a ButtonPair: Cancel (secondary, goes back one step) and "Confirm send" (primary, loading while submitting). The aria label equals the visible label.
change: apps/wallet/src/widgets/send/steps/ReviewStep.tsx
proof: Render shell-send state "review" at 390: two buttons are shown.

SEND-29
severity: inconsistent
where: phone and desktop · send review · recipient
what: The full recipient address is cut into two spans with `slice(0, 21)` and has no copy control. The review also has no token logo hero above the amount.
evidence: apps/wallet/src/widgets/send/steps/ReviewStep.tsx:96-112
expected: A 64 token logo hero sits above the amount. The recipient appears in an address well that wraps the full address in mono text, with a 44 copy control and "Copied" feedback for 1.2 s.
change: apps/wallet/src/widgets/send/steps/ReviewStep.tsx
proof: Render shell-send state "review" at 390 and 1280.

SEND-30
severity: inconsistent
where: phone and desktop · send result
what: The result has no Network fee row, although the flow keeps the fee it sent with. The hash is shortened to 6…4, while the address short forms elsewhere use the same 6…4 for addresses and the hash rule is 10…8. A pending result has only Close, with no "View in explorer" in the pinned area.
evidence: apps/wallet/src/components/TransferSuccess.tsx (hash short form; pinned buttons at :305-313); apps/wallet/src/widgets/send/SendFlowProvider.tsx (`sentFee` kept, never read)
expected: The result shows rows for Network fee (≈ value with PAX), Transaction hash (10…8, with copy and an explorer link) and Status. Pending shows "View in explorer" (secondary) and Close (primary).
change: apps/wallet/src/components/TransferSuccess.tsx, apps/wallet/src/widgets/send/steps/ResultStep.tsx
proof: Render shell-send states "pending" and "sent".

SEND-31
severity: inconsistent
where: phone and desktop · send review while submitting
what: The pending block draws a 32 spinner although the kit has a 40 size and the block's own comment says 40. The phone Confirm shows no loading state. Only the desktop shows the "Sending…" status line.
evidence: apps/wallet/src/widgets/send/steps/ReviewStep.tsx:40-50,145-149,166
expected: The pending spinner is 40. Confirm is `loading` on both interfaces, and the "Sending {amount}" status line shows on both.
change: apps/wallet/src/widgets/send/steps/ReviewStep.tsx
proof: Render shell-send state "review submitting" at 390.

SEND-32
severity: inconsistent
where: phone and desktop · receive · Copy address
what: The copy label swaps between "Copy address" and "Copied", and the check icon toggles `hidden`. The button changes size, and the layout shift is 0.067 at 390 with double text. The accessible name changes too, and the label comes from the send messages.
evidence: apps/wallet/src/widgets/receive/ReceiveWidget.tsx:98-113
expected: Both labels sit in one grid cell with the inactive one `invisible`, and the check keeps its box. The button's size does not change on copy or revert. The aria-label stays "Copy address" (a `receive.copyAddress` message), and the polite live region announces "Copied". The feedback lasts 1.2 s.
change: apps/wallet/src/widgets/receive/ReceiveWidget.tsx
proof: Render shell-receive state "receive copied" at 390 with double text: no shift finding.

SEND-33
severity: inconsistent
where: phone and desktop · receive · network list and QR page
what: Every network row and the QR centre mark show the PAX logo whatever the network. The pushed QR page title is the generic "Receive" rather than the network. An unknown `chain` in the route quietly shows the first network.
evidence: apps/wallet/src/widgets/receive/ReceiveWidget.tsx:66,123-135,149-152
expected: Each network row and centre mark use that network's logo. The QR page title reads "Receive on {network}". An unknown chain shows the network list with the info Notice "This network is not available".
change: apps/wallet/src/widgets/receive/ReceiveWidget.tsx, apps/wallet/src/widgets/receive/receiveNetworks.ts
proof: Add a case for an unknown chain. Render shell-receive states "networks" and "receive".

SEND-34
severity: inconsistent
where: phone and desktop · send token step
what: The loading skeleton draws a 40 logo while the loaded rows are 72 high. The empty state is a bare paragraph and not the kit's empty state. A chain mismatch uses a warning Notice where it blocks the send.
evidence: apps/wallet/src/widgets/send/steps/TokenStep.tsx:35,49,53
expected: The skeleton matches the row (size 72, logo 40, the same as the row's logo), with no layout jump on load. The empty state is the kit's EmptyState, "No tokens to send", with Receive as its action. A chain mismatch is an error Notice with "Switch network".
change: apps/wallet/src/widgets/send/steps/TokenStep.tsx
proof: Render shell-send states "default" (loading) and "token empty".

SEND-35
severity: inconsistent
where: phone and desktop · send amount
what: The step sets the input id and enterkeyhint by reaching into the DOM, although the kit's AmountEntry takes `id`, `enterKeyHint` and `describedBy`. The error and converted lines are not tied to the input for assistive technology.
evidence: apps/wallet/src/widgets/send/steps/AmountStep.tsx:24-32,95-105
expected: The step passes `id="send-amount"`, `enterKeyHint="done"` and `describedBy` (error plus converted line ids) as props, and has no DOM effect.
change: apps/wallet/src/widgets/send/steps/AmountStep.tsx
proof: Add a case: the input has `aria-describedby` naming the error.

SEND-36
severity: inconsistent
where: phone and desktop · send (all steps)
what: User text is written in English inside the code instead of the message catalogue: scan errors, "The wallet or network changed…", the chain message, 'Transaction failed', 'Transfer submitted. This browser could not save…', 'Account', 'Unknown', '???', '<$0.01', "Network fee: Unavailable" built by concatenation, and the result's status titles, "Replaced by", "Saved evidence for block…", "Transfer status" and the icon title "Success".
evidence: apps/wallet/src/widgets/send/sendState.ts:306-357,386; apps/wallet/src/widgets/send/SendFlowProvider.tsx:43-45,446-450; apps/wallet/src/widgets/send/useSendForm.ts:196-205,272; apps/wallet/src/widgets/send/sendEntry.ts:711; apps/wallet/src/widgets/send/useSendableTokens.ts (name defaults); apps/wallet/src/widgets/send/steps/TokenStep.tsx:61-62; apps/wallet/src/widgets/send/steps/ReviewStep.tsx:128-130; apps/wallet/src/components/TransferSuccess.tsx (status titles and labels)
expected: Every string comes from `send.*` or `receive.*` messages. The fee-unavailable Notice is one message, "Network fee could not be estimated", with the title "Fee unavailable". Values under one cent are formatted by `formatCurrency` with the "<" form from the catalogue.
change: apps/wallet/src/widgets/send/sendState.ts, apps/wallet/src/widgets/send/SendFlowProvider.tsx, apps/wallet/src/widgets/send/useSendForm.ts, apps/wallet/src/widgets/send/sendEntry.ts, apps/wallet/src/widgets/send/useSendableTokens.ts, apps/wallet/src/widgets/send/steps/TokenStep.tsx, apps/wallet/src/widgets/send/steps/ReviewStep.tsx, apps/wallet/src/components/TransferSuccess.tsx, apps/wallet/src/lib/locale/messages.ts
proof: Add a case that renders each step in a second locale: no English text remains.

SEND-37
severity: inconsistent
where: phone and desktop · send review · fee shortfall
what: The shortfall figures are formatted with a fixed 'en-US' locale, unlike every other amount, which follows the user's locale.
evidence: apps/wallet/src/widgets/send/sendEntry.ts:771-776
expected: The figures use the active locale's Intl.NumberFormat with up to 6 fraction digits, and "≈" when they come from an estimate.
change: apps/wallet/src/widgets/send/sendEntry.ts
proof: Add a case in a comma-decimal locale.

SEND-38
severity: inconsistent
where: phone and desktop · send review · rejected by funds
what: The "rejected" Notice uses the warning tone and wording about funds, while the shortfall right above shows the same fact in the same tone. Two Notices can say the same thing.
evidence: apps/wallet/src/widgets/send/steps/ReviewStep.tsx:132-141
expected: Only one Notice for a funds problem, in the error tone, titled "Not enough PAX", with the needed and available figures.
change: apps/wallet/src/widgets/send/steps/ReviewStep.tsx
proof: Render shell-send state "review shortfall".

SEND-39
severity: inconsistent
where: desktop · send amount
what: The pinned Review button sits inset 16 on each side, narrower than the To row and the amount cell above it. The input's focus ring is wider than the content column.
evidence: apps/wallet/src/widgets/send/steps/AmountStep.tsx:83,95-133
expected: The pinned button spans the same 480-form content width as the rows. The focus ring is inset (`ring-inset`) inside the cell.
change: apps/wallet/src/widgets/send/steps/AmountStep.tsx
proof: Render shell-d-send state "amount" at 1280 and 1920.

SEND-40
severity: inconsistent
where: phone and desktop · send amount · recipient row
what: The recipient row on the amount step is a control that goes back (`pop`), but it looks like a fact row with no chevron or edit hint.
evidence: apps/wallet/src/widgets/send/steps/AmountStep.tsx:78-90
expected: The row has a trailing "Edit" text control (or chevron) with the aria-label "Change recipient".
change: apps/wallet/src/widgets/send/steps/AmountStep.tsx
proof: Render shell-send state "amount".

SEND-41
severity: polish
where: phone and desktop · send token step and amount accessory
what: Balances print without grouping and with a fixed 4 decimals, for example "123456789.0123 PAX". The review prints the amount exactly as typed.
evidence: apps/wallet/src/widgets/send/useSendableTokens.ts (`formatBalance(raw, 18, 4)`); apps/wallet/src/widgets/send/steps/ReviewStep.tsx (amount text)
expected: Amounts use the locale's Intl.NumberFormat with grouping and up to 6 significant fraction digits ("123,456,789.0123 PAX"). On the review, large figures follow the stepped fit (floor 28 on the phone, 24 on the desktop, then the compact form).
change: apps/wallet/src/widgets/send/useSendableTokens.ts, apps/wallet/src/widgets/send/steps/ReviewStep.tsx
proof: Render shell-send states "amount" and "review" with a long balance.

SEND-42
severity: polish
where: phone and desktop · send amount · converted line
what: The derived value is marked with "~" rather than "≈".
evidence: apps/wallet/src/widgets/send/steps/AmountStep.tsx:40
expected: "≈ $1.56".
change: apps/wallet/src/widgets/send/steps/AmountStep.tsx
proof: Render shell-send state "amount".

SEND-43
severity: polish
where: phone and desktop · send amount · insufficient balance
what: An amount above the balance shows only red text. The input does not shake.
evidence: apps/wallet/src/widgets/send/steps/AmountStep.tsx:37-49,95-105
expected: When the amount first exceeds the balance, the amount cell shakes once (the kit's shake motion, 320 ms; none with reduced motion).
change: apps/wallet/src/widgets/send/steps/AmountStep.tsx
proof: Add a case: the shake class is applied once when the amount crosses the balance.

SEND-44
severity: polish
where: phone · send amount · percentage chips
what: Pressing a chip leaves the input focused, so the keyboard stays over the chips and the pinned Review.
evidence: apps/wallet/src/widgets/send/steps/AmountStep.tsx:109-129
expected: A chip press blurs the input, so the keyboard closes and the chosen value is visible above Review.
change: apps/wallet/src/widgets/send/steps/AmountStep.tsx
proof: Add a case: after a chip press the active element is not the input.

SEND-45
severity: polish
where: phone and desktop · send recipient · Clear
what: Clear empties the field but leaves focus on the clear button, which then disappears, so focus falls to the page body.
evidence: apps/wallet/src/widgets/send/steps/RecipientStep.tsx:119
expected: Clear empties the field and focuses the field.
change: apps/wallet/src/widgets/send/steps/RecipientStep.tsx
proof: Add a case: after Clear the field has focus.

SEND-46
severity: polish
where: phone and desktop · send recipient · helper
what: The helper reads "Sending to: {name}" with a colon. It shows only when a row was chosen, not when a typed address matches a contact or account.
evidence: apps/wallet/src/widgets/send/steps/RecipientStep.tsx:116; apps/wallet/src/lib/locale/messages.ts (`send.sendingTo`)
expected: "Sending to {name}", shown for any address that matches a contact or one of the user's accounts.
change: apps/wallet/src/widgets/send/steps/RecipientStep.tsx, apps/wallet/src/lib/locale/messages.ts
proof: Add a case: a typed contact address shows the helper.

SEND-47
severity: polish
where: phone · send amount · 390 wide with double text
what: The amount entry's section is cut (content 400 wide in a 326 box) on the amount page and the missing-amount state.
evidence: apps/wallet/src/components/ui/controls.tsx:731-822 (AmountEntry label `flex-wrap`, input `size=value.length`)
expected: Nothing is cut at 320–430 wide at any text size. The entry's figure follows the stepped fit to its floor and then the compact form, and the symbol chip wraps below the figure.
change: apps/wallet/src/components/ui/controls.tsx
proof: Render shell-send states "send amount" and "send amount missing" at 390 with double text: no cut finding.

SEND-48
severity: polish
where: phone and desktop · send
what: Dead code is left in the send widget: a confirmation component used only by tests, form helpers `openConfirm`, `confirmOpen` and `closeConfirm`, and a `scannerOpen` state that nothing reads. Tests exercise the dead component rather than the live review.
evidence: apps/wallet/src/widgets/send/SendConfirmation.tsx; apps/wallet/src/widgets/send/useSendForm.ts (openConfirm, confirmOpen, closeConfirm); apps/wallet/src/widgets/send/sendState.ts (scannerOpen)
expected: The dead pieces are deleted, and the approval tests that used the dead component render the live review step instead.
change: apps/wallet/src/widgets/send/SendConfirmation.tsx, apps/wallet/src/widgets/send/useSendForm.ts, apps/wallet/src/widgets/send/sendState.ts, apps/wallet/src/wallet/approval/approval-send.test.tsx, apps/wallet/src/wallet/approval/approval-rules-send.test.tsx
proof: The send and approval cases pass with no import of the removed file.

SEND-49
severity: polish
where: phone and desktop · token page · Send and Receive
what: The token page shows the English sentence "Token precision unavailable; sending and swapping are disabled." Receive from a token page carries no token, so the receive page opens on the generic network list.
evidence: apps/wallet/src/widgets/tokenDetail/TokenActions.tsx:42 and the precision notice
expected: The notice comes from the catalogue ("This token's precision is unknown, so it cannot be sent or swapped yet."). Receive opens on the token's network QR page.
change: apps/wallet/src/widgets/tokenDetail/TokenActions.tsx
proof: Render the token view with unknown precision.

SEND-50
severity: polish
where: desktop · receive (render coverage)
what: The desktop receive view has never been rendered. Its steps click a selector that matches two Receive buttons, so all 40 renders fail to load.
evidence: tools/ui-check/surfaces/wallet.json (shell-d-receive steps `[data-shell-tabs] button:has-text("Receive")`)
expected: The steps click `[data-role="home-action-receive"]`. The same repoint applies to shell-d-frame states "dialog" and "toast".
change: tools/ui-check/surfaces/wallet.json
proof: Render shell-d-receive: 40 loads, 0 load failures.

SEND-51
severity: polish
where: phone · receive · 390 with double text
what: The QR card's smallest size (200) runs past the sheet at double text, and the half-width buttons wrap their labels one character per line.
evidence: apps/wallet/src/components/ui/media.tsx (QrCard `size?: 200 | 240`); apps/wallet/src/components/ui/primitives.tsx (ButtonPair)
expected: QrCard takes a fit mode (100% of the content width, capped at 200). At double text a ButtonPair stacks its buttons full width when either label would wrap.
change: apps/wallet/src/components/ui/media.tsx, apps/wallet/src/components/ui/primitives.tsx
proof: Render shell-receive state "receive" at 390 with double text: no cut and no wrapped label.

SEND-52
severity: polish
where: phone · send recipient · scanner
what: Every QR read closes the scanner, even a code that is not an address. A code that is not understood shows a Notice inside the closed sheet, rather than a short message while the camera stays open.
evidence: apps/wallet/src/components/QrScanner.tsx:127-128,143,179-180
expected: An unreadable or foreign code keeps the camera open and shows the toast "This code is not a wallet address" (warning tone, no control). Only a valid read closes the scanner.
change: apps/wallet/src/components/QrScanner.tsx, apps/wallet/src/widgets/send/sendState.ts
proof: Add a case: a foreign code keeps the scanner open. Render shell-send state "scanner".

## Proposed tasks

Tasks run in parallel; none shares a path.

T1 — Send flow state, outcomes and retries
defects: SEND-1, SEND-2 (hook part), SEND-3, SEND-5 (record part), SEND-6, SEND-7, SEND-9 (guard part), SEND-10 (state part), SEND-11, SEND-12 (form part), SEND-13 (form part), SEND-14 (lookup part), SEND-17, SEND-19 (codes), SEND-25, SEND-36 (state strings), SEND-37, SEND-41 (balances), SEND-48 (state/form part), SEND-52 (scan part)
paths: apps/wallet/src/widgets/send/SendFlowProvider.tsx, apps/wallet/src/widgets/send/sendState.ts, apps/wallet/src/widgets/send/useSendForm.ts, apps/wallet/src/widgets/send/sendEntry.ts, apps/wallet/src/widgets/send/useSendableTokens.ts, apps/wallet/src/widgets/send/approval-adapter.ts, apps/wallet/src/widgets/send/palette.ts, apps/wallet/src/widgets/send/SendConfirmation.tsx, apps/wallet/src/wallet/approval/approval-send.test.tsx, apps/wallet/src/wallet/approval/approval-rules-send.test.tsx
renders: shell-send, shell-d-send

T2 — Send entry steps: token, recipient, amount
defects: SEND-2 (view part), SEND-10 (recipient part), SEND-12 (amount part), SEND-13 (view part), SEND-14 (field part), SEND-16, SEND-19 (labels), SEND-20 (view part), SEND-23 (helper), SEND-24, SEND-34, SEND-35, SEND-36 (token step strings), SEND-39, SEND-40, SEND-42, SEND-43, SEND-44, SEND-45, SEND-46 (view part)
paths: apps/wallet/src/widgets/send/steps/TokenStep.tsx, apps/wallet/src/widgets/send/steps/RecipientStep.tsx, apps/wallet/src/widgets/send/steps/AmountStep.tsx
renders: shell-send, shell-d-send

T3 — Send closing steps: review, result, fee info
defects: SEND-5 (view part), SEND-6 (view part), SEND-9 (review part), SEND-10 (review part), SEND-12 (review part), SEND-26, SEND-27, SEND-28, SEND-29, SEND-30 (result part), SEND-31, SEND-36 (review strings), SEND-38, SEND-41 (review figure)
paths: apps/wallet/src/widgets/send/steps/ReviewStep.tsx, apps/wallet/src/widgets/send/steps/ResultStep.tsx, apps/wallet/src/widgets/send/steps/FeeInfoSheet.tsx
renders: shell-send, shell-d-send

T4 — Receive
defects: SEND-21, SEND-22, SEND-32, SEND-33
paths: apps/wallet/src/widgets/receive/ReceiveWidget.tsx, apps/wallet/src/widgets/receive/receiveNetworks.ts
renders: shell-receive, shell-d-receive

T5 — for kit (components/ui)
defects: SEND-47, SEND-51
paths: apps/wallet/src/components/ui/controls.tsx, apps/wallet/src/components/ui/media.tsx, apps/wallet/src/components/ui/primitives.tsx
renders: shell-send, shell-receive

T6 — for shell
defects: SEND-4, SEND-18
paths: apps/wallet/src/widgets/shell/ShellLayout.tsx, apps/wallet/src/widgets/shell/ShellProvider.tsx
renders: shell-send, shell-d-send

T7 — for transfer result component
defects: SEND-8, SEND-30, SEND-36 (result strings)
paths: apps/wallet/src/components/TransferSuccess.tsx
renders: shell-send (pending, sent)

T8 — for scanner
defects: SEND-52 (scanner part)
paths: apps/wallet/src/components/QrScanner.tsx
renders: shell-send (scanner)

T9 — for contacts
defects: SEND-15
paths: apps/wallet/src/widgets/contacts/ContactsPage.tsx
renders: contacts view

T10 — for token detail
defects: SEND-49
paths: apps/wallet/src/widgets/tokenDetail/TokenActions.tsx
renders: token view

T11 — for locale
defects: SEND-26 (fee info body), SEND-36 (new keys), SEND-46 (helper wording)
paths: apps/wallet/src/lib/locale/messages.ts
renders: none (cases only)

T12 — for render tooling
defects: SEND-50
paths: tools/ui-check/surfaces/wallet.json
renders: shell-d-receive, shell-d-frame

A defect marked "part" is repaired across the tasks that list it; each task changes only its own paths.
