# Wallet interface: open defects of the surface pages, the account pages and the installable app

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

### PAGES-1
- severity: broken
- where: phone and desktop, every surface page (bridge, exchange, inference, launchpad, web data, fees), sent result
- what: the "View in explorer" link of a sent transaction opens `/explorer/tx/<hash>` on the wallet's own origin, a page that does not exist; every other view of the wallet opens the network explorer
- evidence: `apps/wallet/src/surfaces/Surface.tsx:340`; correct form at `apps/wallet/src/components/TransferSuccess.tsx:245-246`
- expected: the link is built like the transfer result, from the network's explorer address (`explorerUrl` of the active network in `apps/wallet/src/lib/networks.ts`) + `/tx/<hash>`, opened in a new tab; when no explorer is configured, no link is shown
- change: `apps/wallet/src/surfaces/Surface.tsx`
- proof: a case on `SurfaceHashRow` asserting the href equals the network explorer address + `/tx/` + hash; render `bridge` in the sent state at 390 and 1280

### PAGES-2
- severity: broken
- where: desktop, any page of the wallet, after a new version is deployed
- what: an open wallet on the desktop never takes a new version: the "update ready" toast carries a "Refresh" action, but the desktop toast stack draws no action and removes the toast on its timer, so the waiting version is never activated until every wallet tab is closed
- evidence: `apps/wallet/src/components/pwa/PWAComponents.tsx:330-341`; `apps/wallet/src/widgets/shell/desktop/ToastStack.tsx:4-8,69`; `apps/wallet/src/pwa/register.ts:88-106`
- expected: on the desktop a persistent "Update ready" item with a "Restart" text button (height 32) in the footer next to the install link, which calls `applyUpdate`; it stays until pressed; the toast is not used for this
- change: `apps/wallet/src/components/pwa/PWAComponents.tsx`; `apps/wallet/src/components/nav/DesktopFooter.tsx` (for chrome)
- proof: a case that sets `updateAvailable` on the desktop interface and finds a focusable "Restart" control that posts the skip-waiting message; render `portfolio` desktop 1280 with an update waiting

### PAGES-3
- severity: broken
- where: phone and desktop, exchange page (collateral list) and inference page (earnings)
- what: both reads go to origins that the content security policy does not allow: the policy's connect list is built only from ten configuration names, and neither the perps gateway name nor the inference views name is among them, so the browser refuses the request and the page shows "unavailable"
- evidence: `apps/wallet/src/surfaces/perpsCollateral.ts:27-52` (reads `NEXT_PUBLIC_PERPS_GATEWAY_URL`); `apps/wallet/src/surfaces/useSurface.ts` `inferenceRewardSource` (reads `NEXT_PUBLIC_PAXAI_VIEWS_URL`); `apps/wallet/src/pwa/config.ts:1-11,74-83`; `apps/wallet/src/lib/security/csp.ts:20,44-56,76`
- expected: `NEXT_PUBLIC_PERPS_GATEWAY_URL` and `NEXT_PUBLIC_PAXAI_VIEWS_URL` are entries of the network configuration list, so their origins enter `connect-src`; the policy self-check passes with both set
- change: `apps/wallet/src/pwa/config.ts`; `apps/wallet/src/lib/security/csp.ts` (for security)
- proof: a case building the policy with both names set and asserting both origins are in `connect-src`; render `exchange` and `inference` with the collateral list and earnings filled

### PAGES-4
- severity: broken
- where: phone and desktop, fees page, "Sponsored" fee choice
- what: the fees page passes no transaction to the fee choice, so the gas line reads "no transaction yet" on every row; choosing the sponsored row shows a "Maximum SID" field and an approve button that can never become enabled — dead controls
- evidence: `apps/wallet/src/surfaces/FeeChoice.tsx:424-445` (transaction `null`), `apps/wallet/src/surfaces/FeeChoice.tsx:137-144,265-398`
- expected: the fees page is a preference page: it shows the three fee paths with their current state and a "Use this" action that applies the preference (already supported by `applyPreference`); the sponsored row on this page has no amount field and no approve button, and reads "Chosen per transaction on the page that sends it"; no "no transaction yet" text
- change: `apps/wallet/src/surfaces/FeeChoice.tsx`
- proof: a case rendering `FeesView` and asserting no disabled-forever button and no amount field; render `fees` at 390 and 1280 with the sponsored row chosen

### PAGES-5
- severity: wrong-flow
- where: phone and desktop, every surface page, "LayerX fees" region
- what: the page never hands the fee legs of the action to the fee choice, so the region always says "This action has no LayerX leg", also for actions that carry one
- evidence: `apps/wallet/src/surfaces/SurfacePage.tsx:67-82` (only `sidRate` is passed); `apps/wallet/src/surfaces/FeeChoice.tsx:399-419`
- expected: each view hands its built transaction's legs to `FeeChoice`; the region lists each leg (label, amount, token) or is hidden when there is none — never a sentence claiming none when the action has one
- change: `apps/wallet/src/surfaces/SurfacePage.tsx`
- proof: a case per view asserting `legs` reaches `FeeChoice`; render `launchpad` with a built order

### PAGES-6
- severity: wrong-flow
- where: phone and desktop, every surface page, wallet loading, connecting or locked
- what: while the wallet is loading or connecting, and when it is locked, the page says "Connect a wallet to use {title}" with "Go to wallet"; a locked user is told to connect instead of to unlock, and a loading page flashes the signed-out state on every cold open
- evidence: `apps/wallet/src/surfaces/Surface.tsx:149-172`; `apps/wallet/src/surfaces/useSurface.ts:82-91`
- expected: loading and connecting show the page skeleton (form rows at their final heights, no text); locked shows the lock disc, "Unlock to use {title}" and an "Unlock" primary button that opens the unlock step and returns to this page; only signed out shows "Sign in to use {title}" with "Sign in"
- change: `apps/wallet/src/surfaces/Surface.tsx`
- proof: cases for each wallet status on `SurfaceFrame`; render `bridge` signed out, locked and loading at 390 and 1280

### PAGES-7
- severity: wrong-flow
- where: phone and desktop, account, account history, account move pages, wallet locked or loading
- what: any status other than ready shows "Sign in…" with a sign-in button, so a locked user is asked to sign in again and a cold open flashes the signed-out state
- evidence: `apps/wallet/src/app/account/page.tsx:22-25`; `apps/wallet/src/app/account/history/page.tsx:11-13`; `apps/wallet/src/app/account/plan/page.tsx:11-13`; `apps/wallet/src/app/account/AccountSignedOut.tsx:13-28`
- expected: loading shows the page skeleton; locked shows "Unlock to see your account" with "Unlock"; signed out keeps the present sign-in state
- change: `apps/wallet/src/app/account/page.tsx`, `apps/wallet/src/app/account/history/page.tsx`, `apps/wallet/src/app/account/plan/page.tsx`, `apps/wallet/src/app/account/AccountSignedOut.tsx`
- proof: cases per status on the three pages; render the account page locked at 390 and 1280

### PAGES-8
- severity: wrong-flow
- where: phone, iOS Safari, first visits
- what: the iOS add-to-home-screen hint never shows: the install sheet only opens after `beforeinstallprompt`, an event iOS never fires, so the iOS branch of the sheet is unreachable
- evidence: `apps/wallet/src/providers/PWAProvider.tsx:129-153`; `apps/wallet/src/components/pwa/PWAComponents.tsx:162,177-190,206-230`
- expected: on iOS Safari, not standalone and not dismissed before, the install sheet opens once after 3 s with the iOS wording (Share, then "Add to Home Screen"); dismissal is remembered
- change: `apps/wallet/src/providers/PWAProvider.tsx`, `apps/wallet/src/components/pwa/PWAComponents.tsx`
- proof: a case with an iOS user agent and no install event asserting the sheet opens with the iOS copy; render the install sheet on the iOS phone view

### PAGES-9
- severity: wrong-flow
- where: phone and desktop, every page except the portfolio root (surfaces, account, privacy, offline)
- what: the installable-app provider is mounted only on the root page, so the other pages never offer an update, never show the offline indicator, and the desktop footer there shows no install link
- evidence: `apps/wallet/src/app/page.tsx` (only mount of `PWAProvider`, install, update and offline components); `apps/wallet/src/app/layout.tsx` (body has no `PWAProvider`); `apps/wallet/src/surfaces/SurfacePage.tsx:179`; `apps/wallet/src/components/nav/DesktopFooter.tsx`
- expected: `PWAProvider`, the update offer and the offline indicator are mounted once in the root layout so every page of the wallet carries them
- change: `apps/wallet/src/app/layout.tsx`, `apps/wallet/src/app/page.tsx`
- proof: a case rendering a surface page and asserting the update offer appears when an update waits; render `bridge` desktop 1280 offline

### PAGES-10
- severity: wrong-flow
- where: phone and desktop, offline page, first visit while the connection drops
- what: the worker stores only the offline page's HTML, not its style sheets and scripts; when those were loaded before the worker took control they are not in the cache, and the offline page can appear unstyled
- evidence: `apps/wallet/src/pwa/caching.ts:11-20`; `apps/wallet/src/pwa/sw.ts:86-95`
- expected: the worker build adds the offline page's own style and script files to the precache list, so the offline page is fully styled with no network
- change: `apps/wallet/src/pwa/caching.ts`, `apps/wallet/src/pwa/sw.ts`, `apps/wallet/scripts/build-pwa.mjs`
- proof: a case asserting every asset named by the built offline page is in the precache list; render `offline` with the network cut

### PAGES-11
- severity: wrong-flow
- where: phone and desktop, offline page, "Try again"
- what: the offline page replaces the page the user asked for; "Try again" goes to the wallet start instead of reloading that page, so a deep link (a token, a surface, settings) is lost
- evidence: `apps/wallet/src/app/offline/page.tsx:28`; `apps/wallet/src/pwa/sw.ts:86-95`
- expected: "Try again" reloads the current address (the worker serves the offline page under the requested address); it goes to the wallet start only when the offline page was opened directly
- change: `apps/wallet/src/app/offline/page.tsx`
- proof: a case asserting the action reloads the current address; render `offline` at 390 and 1280

### PAGES-12
- severity: wrong-flow
- where: phone and desktop, launchpad page, buy and sell
- what: the order deadline is fixed when the form changes, not when the user sends; a user who reads the preview for a few minutes sends an order whose deadline is already near or past
- evidence: `apps/wallet/src/surfaces/LaunchpadView.tsx:55-62,101`
- expected: the deadline is computed from the clock at the moment "Send" is pressed (`now + minutes * 60`)
- change: `apps/wallet/src/surfaces/LaunchpadView.tsx`
- proof: a case with a fake clock advanced between building and sending, asserting the sent deadline is counted from the send time

### PAGES-13
- severity: wrong-flow
- where: phone and desktop, launchpad page, buy and sell
- what: token amounts are typed in base units ("Sell (token base units)", "Receive at least (token base units)") because they are parsed with 0 decimals
- evidence: `apps/wallet/src/surfaces/LaunchpadView.tsx:60-61,207-222`
- expected: amounts are typed in whole tokens with the token's decimals read from the pool's token; labels "You sell" and "You receive at least", with the token symbol as the unit
- change: `apps/wallet/src/surfaces/LaunchpadView.tsx`
- proof: a case typing "1.5" for an 18-decimal token and asserting 1.5×10^18 is sent; render `launchpad` sell at 390

### PAGES-14
- severity: wrong-flow
- where: phone and desktop, launchpad page, create market
- what: the fee strategy is a free number field without a check; any text makes `Number(feeStrategy)` NaN and the build fails with an engineering error; name and symbol are not checked either
- evidence: `apps/wallet/src/surfaces/LaunchpadView.tsx:89-91,109,248-254`
- expected: the fee strategy is a segmented control of the allowed strategies with plain names; name 1–32 characters, symbol 1–11 upper-case letters or digits, each with a field error ("Enter a name", "Use up to 11 letters or digits")
- change: `apps/wallet/src/surfaces/LaunchpadView.tsx`
- proof: cases for each invalid field; render `launchpad` create with errors

### PAGES-15
- severity: wrong-flow
- where: phone and desktop, bridge page
- what: the user must paste the asset contract address and type its decimals (default "18"); a wrong decimals value silently sends a different amount; the asset and recipient addresses are not checked at all
- evidence: `apps/wallet/src/surfaces/BridgeView.tsx:53-70`
- expected: the asset is picked from the wallet's token list (symbol, icon, balance) and its decimals come from the token; recipient is checked as an address with the field error "Enter a valid address"; the decimals field is removed
- change: `apps/wallet/src/surfaces/BridgeView.tsx`
- proof: cases for an invalid recipient and for decimals taken from the picked token; render `bridge` at 390 and 1280

### PAGES-16
- severity: wrong-flow
- where: phone and desktop, every surface page, after a successful send
- what: after a confirmed send the send button stays enabled with the same transaction, so a second press sends it again
- evidence: `apps/wallet/src/surfaces/Surface.tsx:268-320`
- expected: after a confirmed send the form is reset and the button reads "Done" (returns to the empty form); a repeat requires new input
- change: `apps/wallet/src/surfaces/Surface.tsx`
- proof: a case asserting the button is not a send action after success

### PAGES-17
- severity: wrong-flow
- where: phone and desktop, inference page, fund an ask, after success
- what: the funded ask leaves the list, the selection still points at it, and the form shows a build error right after a success
- evidence: `apps/wallet/src/surfaces/InferenceView.tsx:96-131,139,152`
- expected: after success the selection is cleared and the form shows its empty state with the success result above it; no error
- change: `apps/wallet/src/surfaces/InferenceView.tsx`
- proof: a case funding the only ask and asserting no error text; render `inference` after success

### PAGES-18
- severity: wrong-flow
- where: phone and desktop, inference page, settlement address
- what: the settlement address is not checked; a mismatch with the room's settlement account ends in the generic send failure instead of an error on the field
- evidence: `apps/wallet/src/surfaces/InferenceView.tsx:157-166`; `apps/wallet/src/surfaces/useSurface.ts:316-329`
- expected: the field is checked as an address and against the room's settlement account before sending, with the field error "This address does not match the room's settlement account"
- change: `apps/wallet/src/surfaces/InferenceView.tsx`, `apps/wallet/src/surfaces/useSurface.ts`
- proof: a case typing a different valid address and asserting the field error and a disabled send

### PAGES-19
- severity: wrong-flow
- where: phone and desktop, inference page, earnings, account that is not a peer
- what: a user who is not a peer sees an error state ("unavailable") instead of an empty state; the earnings region has no "Try again"
- evidence: `apps/wallet/src/surfaces/InferenceView.tsx:259-274,445`
- expected: not a peer → empty state "No earnings yet" with one line on how to enrol; read failure → the unavailable state with "Try again" (pass `onRetry`)
- change: `apps/wallet/src/surfaces/InferenceView.tsx`
- proof: cases for non-peer and failure; render `inference` with no earnings

### PAGES-20
- severity: wrong-flow
- where: phone and desktop, surface pages, chip row of the six surfaces
- what: each chip is a link that pushes history, so Back walks through every surface visited instead of leaving the surfaces
- evidence: `apps/wallet/src/surfaces/SurfacePage.tsx:152-168`
- expected: chips replace the history entry; Back from any surface returns to the page that opened the first one (Discover)
- change: `apps/wallet/src/surfaces/SurfacePage.tsx`
- proof: a case pressing three chips then Back, asserting the Discover address

### PAGES-21
- severity: wrong-flow
- where: phone and desktop, exchange page
- what: market, position and order are typed as numeric ids with no list to pick from; leverage has no upper limit
- evidence: `apps/wallet/src/surfaces/ExchangeView.tsx` (market, position and order id fields; leverage field)
- expected: market is a picker of the venue's markets by name; position and order are pickers of the account's open positions and orders; leverage is limited to the market's maximum with the field error "Up to {max}×"
- change: `apps/wallet/src/surfaces/ExchangeView.tsx`
- proof: render `exchange` open and close at 390 and 1280

### PAGES-22
- severity: wrong-flow
- where: phone and desktop, installed app on a tablet or desktop
- what: the manifest locks the installed app to portrait, so an installed wallet on a tablet or a desktop window cannot turn or lays out wrongly
- evidence: `apps/wallet/src/pwa/manifest.ts:22,62`; `apps/wallet/public/manifest.json`
- expected: no `orientation` entry (or `"any"`)
- change: `apps/wallet/src/pwa/manifest.ts`, `apps/wallet/public/manifest.json`
- proof: a case on the manifest asserting no portrait lock

### PAGES-23
- severity: inconsistent
- where: phone, any page, update waiting
- what: the phone update offer is a toast with a "Refresh" action; a toast in this wallet is a status message without a control
- evidence: `apps/wallet/src/components/pwa/PWAComponents.tsx:330-341`
- expected: a banner row under the header (height 44, `pax-card`, text "A new version is ready", text button "Restart") that stays until pressed or dismissed
- change: `apps/wallet/src/components/pwa/PWAComponents.tsx`
- proof: render `portfolio` at 390 with an update waiting

### PAGES-24
- severity: inconsistent
- where: phone and desktop, every surface page, transaction preview
- what: the preview shows the raw method selector (first ten characters of call data) and "Value: … wei PAX"
- evidence: `apps/wallet/src/surfaces/Surface.tsx:216-241`
- expected: the preview shows the action in words ("Bridge 1.5 USDL to chain …"), the amount in PAX with its decimals ("0.25 PAX"), and the contract as a short address; call data only behind a "Details" disclosure
- change: `apps/wallet/src/surfaces/Surface.tsx`
- proof: render `bridge` with a built transaction at 390

### PAGES-25
- severity: inconsistent
- where: phone and desktop, every surface page, sent result
- what: the result lists raw event names and raw field names (for example `AskStreamOpened`, `settlementAccount`)
- evidence: `apps/wallet/src/surfaces/Surface.tsx:358-405`
- expected: each event has a plain sentence and labelled rows ("Stream opened", "Settlement account"); unknown events are summarised as "Confirmed"
- change: `apps/wallet/src/surfaces/Surface.tsx`, `apps/wallet/src/surfaces/wording.ts`
- proof: render `inference` sent result at 390

### PAGES-26
- severity: inconsistent
- where: phone and desktop, every surface page, error and status lines
- what: the wording filter lets through any capitalised sentence ending in a period, so backend sentences such as "Reward ledger request failed (503)." or "Reward views endpoint and market are not configured." reach the user; `field.settlement` is defined but never used
- evidence: `apps/wallet/src/surfaces/wording.ts:95-123`
- expected: only sentences from the wallet's own wording table are shown; anything else maps to "This service is not available right now."
- change: `apps/wallet/src/surfaces/wording.ts`
- proof: a case passing a backend sentence and asserting the generic wording

### PAGES-27
- severity: inconsistent
- where: phone and desktop, every surface page, fee choice
- what: fee rows show engineering text: "Signed with … through the fee token precompile 0x…", "· 18 decimals · native coin"; status lines are lowercase fragments ("estimating gas", "no transaction yet", "the SID per PAX rate is not configured", "reading the fee token")
- evidence: `apps/wallet/src/surfaces/FeeChoice.tsx:54-73,137-144,234`
- expected: rows read "Pay with PAX", "Pay with SID", "Sponsored"; value lines "≈ 0.0021 PAX"; status lines are sentences: "Estimating the fee…", "SID fees are not available"
- change: `apps/wallet/src/surfaces/FeeChoice.tsx`
- proof: render `fees` and `bridge` at 390

### PAGES-28
- severity: inconsistent
- where: phone and desktop, every surface page, fee choice
- what: the fee choice is a radio group of buttons with no arrow-key movement
- evidence: `apps/wallet/src/surfaces/FeeChoice.tsx:166-229`
- expected: arrow keys move and select within the group; only the selected row is in the tab order
- change: `apps/wallet/src/surfaces/FeeChoice.tsx`
- proof: a case pressing the down arrow and asserting the next row is selected and focused

### PAGES-29
- severity: inconsistent
- where: phone and desktop, every surface page, sponsored fee section
- what: the section shows debug lines (account, chain, raw expiry, "PAX atomic units · {call data}", digest hex); buttons read "Approve this exact SID construction", "Cancel consent" (always enabled) and "Refresh retained station status" (always shown); the amount error is a separate paragraph instead of the field's error
- evidence: `apps/wallet/src/surfaces/FeeChoice.tsx:265-398,347-358`
- expected: one line "Up to {n} SID · expires in {m} min"; buttons "Approve" and "Cancel" (Cancel enabled only while a consent is pending); refresh only in the unavailable state as "Try again"; the error passed to the field's `error`
- change: `apps/wallet/src/surfaces/FeeChoice.tsx`
- proof: render `launchpad` with the sponsored row chosen at 390 and 1280

### PAGES-30
- severity: inconsistent
- where: desktop and phone, inference page
- what: preview, fee choice, result and send button sit in the form column, while every other surface puts them in the main column; on the desktop the three-column fee grid is squeezed into the 480 side column
- evidence: `apps/wallet/src/surfaces/InferenceView.tsx:183-184,385-401`
- expected: the same split as the other surfaces: form in the side column, preview, fee choice, result and the pinned send button in the main column
- change: `apps/wallet/src/surfaces/InferenceView.tsx`
- proof: render `inference` at 1280 and 1920

### PAGES-31
- severity: inconsistent
- where: phone and desktop, inference page, room and earnings
- what: labels end in colons ("Peer:", "Enrolled:", "Faults:", "Settlement account:"); amounts are shown in base units and the asset as hex; ask options show raw hex
- evidence: `apps/wallet/src/surfaces/InferenceView.tsx:139,152,157,279-288,302-320`
- expected: label/value rows without colons, amounts with decimals and symbol, addresses shortened (6…4), asks by name and price
- change: `apps/wallet/src/surfaces/InferenceView.tsx`
- proof: render `inference` at 390

### PAGES-32
- severity: inconsistent
- where: phone, inference page, amount fields with a long value
- what: the amount input is 34 px tall, below the 44 minimum touch height
- evidence: `apps/wallet/src/components/ui/amount.tsx:251-265`; used at `apps/wallet/src/surfaces/InferenceView.tsx:168-175`
- expected: the input's touch area is at least 44 tall whatever the value length
- change: `apps/wallet/src/components/ui/amount.tsx` (for kit)
- proof: geometry of `inference` at 390 with a 20-digit value

### PAGES-33
- severity: inconsistent
- where: phone and desktop, web data page
- what: the "402 draws" region shows raw data: rung, block, state root, principal, raw expiry, account id, budgets as "units" and "Window x + y"; the heading "402 draws" is jargon
- evidence: `apps/wallet/src/surfaces/WebDataView.tsx:64-176`
- expected: heading "Web payments"; rows "Available" (amount with symbol), "Resets in" (duration); proof fields only behind "Details"
- change: `apps/wallet/src/surfaces/WebDataView.tsx`
- proof: render `web-data` at 390 and 1280

### PAGES-34
- severity: inconsistent
- where: phone and desktop, web data page
- what: a "Callback gas" field (default 200000) is shown to every user; the unavailable state uses a separate "Refresh caps" text button instead of the "Try again" of every other region
- evidence: `apps/wallet/src/surfaces/WebDataView.tsx:51,275,330-332`
- expected: callback gas hidden behind "Advanced"; the unavailable region carries "Try again" (pass `onRetry`); no "Refresh caps" button
- change: `apps/wallet/src/surfaces/WebDataView.tsx`
- proof: render `web-data` unavailable

### PAGES-35
- severity: inconsistent
- where: phone and desktop, web data page
- what: the allowance is read every 5 s and on every window focus, and each focus first sets the region to loading, so the region flickers when the user returns to the tab; the inference page also reads every 5 s without pausing in a hidden tab
- evidence: `apps/wallet/src/surfaces/useSurface.ts:1146-1157` (focus invalidation, 5 s timer); `apps/wallet/src/surfaces/useSurface.ts:109-150,248-313`
- expected: refreshes keep the last value on screen; reading pauses while the document is hidden; failures back off (5, 10, 20, 60 s)
- change: `apps/wallet/src/surfaces/useSurface.ts`
- proof: a case with a hidden document asserting no reads

### PAGES-36
- severity: inconsistent
- where: phone and desktop, exchange page
- what: while the collateral list loads, the status line "Reading perps collateral configuration." carries the red danger icon; the collateral select shows symbol plus full address
- evidence: `apps/wallet/src/surfaces/ExchangeView.tsx:276-279,324-333`
- expected: loading shows a neutral spinner line "Loading collateral…"; options show symbol and short address (6…4)
- change: `apps/wallet/src/surfaces/ExchangeView.tsx`
- proof: render `exchange` loading at 390

### PAGES-37
- severity: inconsistent
- where: phone and desktop, standalone pages (surfaces, account, privacy)
- what: three different page heads: surfaces use the desktop heading with a "Back" text button; account uses an arrow link "Back to wallet" and a large title; privacy uses a brand-only header, its own phone header (not the shared pushed header) and a 24 semibold title
- evidence: `apps/wallet/src/surfaces/SurfacePage.tsx:98-105`; `apps/wallet/src/app/account/layout.tsx:68-80`; `apps/wallet/src/app/privacy/PrivacyHeader.tsx:21-61`; `apps/wallet/src/app/privacy/page.tsx:41-48`
- expected: every standalone page uses the shared pushed header on the phone and the full desktop header plus the desktop heading (back text button 32 tall, then title) on the desktop
- change: `apps/wallet/src/app/privacy/PrivacyHeader.tsx`, `apps/wallet/src/app/privacy/page.tsx`, `apps/wallet/src/app/account/layout.tsx`
- proof: render privacy and account at 390 and 1280 beside `bridge`

### PAGES-38
- severity: inconsistent
- where: phone and desktop, privacy page
- what: the page names the product "Paxport" and "v1.0.0" while the app is named "Paxeer Wallet" in the manifest and page title and its version is 0.1.0
- evidence: `apps/wallet/src/app/privacy/page.tsx:9-10,52,306,379`; `apps/wallet/public/manifest.json:3-4`; `apps/wallet/src/app/layout.tsx:16`
- expected: "Paxeer Wallet" everywhere; the version line reads the package version
- change: `apps/wallet/src/app/privacy/page.tsx`
- proof: a case asserting the page text contains no other product name

### PAGES-39
- severity: inconsistent
- where: phone and desktop, settings › About
- what: the install row is always "unavailable": it listens for the install event itself after the provider has already taken it; the version is a hard-coded "v0.1.0" separate from the footer's package version
- evidence: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx:7,12,19,64`; `apps/wallet/src/pwa/InstallPrompt.tsx:34`
- expected: the row reads install state and `promptInstall` from the installable-app provider; version from the package version
- change: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx` (for settings)
- proof: render settings About on Android with install available

### PAGES-40
- severity: inconsistent
- where: phone and desktop, account pages, configuration error
- what: a configuration error shows its raw message in a bare card
- evidence: `apps/wallet/src/app/account/layout.tsx:54-62`
- expected: the shared unavailable state: "Your account is not available right now" with "Try again"
- change: `apps/wallet/src/app/account/layout.tsx`
- proof: render the account page with the configuration missing

### PAGES-41
- severity: inconsistent
- where: phone and desktop, Discover
- what: Discover lists two "Launchpad" entries (the in-wallet surface and the external site) with the same description
- evidence: `apps/wallet/src/widgets/discover/discoverApps.ts:26-34`; `apps/wallet/src/surfaces/routes.ts:21`
- expected: one entry; or the external one named "Launchpad site" with "Opens in a new tab"
- change: `apps/wallet/src/widgets/discover/discoverApps.ts` (for discover)
- proof: render `discover` at 390

### PAGES-42
- severity: polish
- where: phone and desktop, surface chips and descriptions
- what: descriptions use jargon: "Fetch, search and 402 draws", "Fund asks and view peer earnings"
- evidence: `apps/wallet/src/surfaces/routes.ts`
- expected: "Pay for web data", "Fund AI requests and see earnings"
- change: `apps/wallet/src/surfaces/routes.ts`
- proof: render `web-data` and `inference` heads

### PAGES-43
- severity: polish
- where: phone and desktop, exchange page
- what: the module throws at load when the USDL token is missing, taking down the whole page instead of showing the unavailable state
- evidence: `apps/wallet/src/surfaces/ExchangeView.tsx:57-59`
- expected: the page shows the unavailable state when the token is missing
- change: `apps/wallet/src/surfaces/ExchangeView.tsx`
- proof: a case without the token asserting the unavailable state

### PAGES-44
- severity: polish
- where: phone and desktop, installed app
- what: the manifest has no shortcuts, no install-dialog images (Android shows the plain install dialog) and one dark theme colour; the light theme gets a dark status bar
- evidence: `apps/wallet/src/pwa/manifest.ts:60-66`; `apps/wallet/src/app/layout.tsx:30`
- expected: shortcuts "Send", "Receive", "Swap"; at least one phone and one wide install-dialog image; viewport theme colour as a light/dark pair (`media: (prefers-color-scheme: light)` and `dark`)
- change: `apps/wallet/src/pwa/manifest.ts`, `apps/wallet/public/manifest.json`, `apps/wallet/src/app/layout.tsx`
- proof: a manifest case asserting shortcuts, install-dialog images and both theme colours

### PAGES-45
- severity: polish
- where: phone and desktop, notifications
- what: a tapped notification can only open the wallet start; any target address is replaced by the start
- evidence: `apps/wallet/src/pwa/sw.ts:110-125`
- expected: any same-origin address under the wallet base path is accepted as the target
- change: `apps/wallet/src/pwa/sw.ts`
- proof: a case passing a token address and asserting it is kept

### PAGES-46
- severity: polish
- where: phone, settings › notifications toggle
- what: the notification toggle uses old styling (12 px text, a hand-drawn switch, 50% opacity when disabled)
- evidence: `apps/wallet/src/components/pwa/PWAComponents.tsx:424-464`
- expected: the kit's switch row (height 44, body text, kit switch)
- change: `apps/wallet/src/components/pwa/PWAComponents.tsx`
- proof: render settings notifications at 390

### PAGES-47
- severity: polish
- where: code only
- what: dead code: an unused offline fallback component with old styling, an unused install prompt component, an `appinstalled` listener never removed, unused icon sets
- evidence: `apps/wallet/src/pwa/OfflineFallback.tsx:3`; `apps/wallet/src/pwa/InstallPrompt.tsx:81`; `apps/wallet/src/providers/PWAProvider.tsx:145`; `apps/wallet/public/icons/android`, `apps/wallet/public/icons/ios`, `apps/wallet/public/icons/windows`
- expected: removed; listener removed on unmount
- change: `apps/wallet/src/pwa/OfflineFallback.tsx`, `apps/wallet/src/pwa/InstallPrompt.tsx`, `apps/wallet/src/providers/PWAProvider.tsx`, `apps/wallet/public/icons/`
- proof: a type check passes with the files removed

### PAGES-48
- severity: polish
- where: server routes
- what: routes nothing in the wallet calls: the chat route, the token metadata route, the points balance route (the client calls the points service directly), and a retired candle catch-all that always answers 503
- evidence: `apps/wallet/src/app/api/chat/route.ts:76`; `apps/wallet/src/app/api/token-metadata/route.ts:131`; `apps/wallet/src/app/api/points/balance/[address]/route.ts`; `apps/wallet/src/app/api/candle/[...path]/route.ts:3-9`; `apps/wallet/src/lib/api.ts:525`
- expected: each route is either called by the wallet or removed
- change: `apps/wallet/src/app/api/chat/route.ts`, `apps/wallet/src/app/api/token-metadata/route.ts`, `apps/wallet/src/app/api/points/balance/[address]/route.ts`, `apps/wallet/src/app/api/candle/[...path]/route.ts`
- proof: a search for callers of each route

### PAGES-49
- severity: polish
- where: phone, account history and move pages, Back
- what: the fallback back target of an account sub-page has no trailing slash and goes through a redirect
- evidence: `apps/wallet/src/components/nav/ShellHeader.tsx:78-104`
- expected: `/wallet/account/`
- change: `apps/wallet/src/components/nav/ShellHeader.tsx` (for chrome)
- proof: a case on `fallbackBackTarget`

### PAGES-50
- severity: broken
- where: server, token icon route; phone and desktop, every token row without a bundled icon
- what: when any of the object store settings is missing the route answers 503 "Object store is not configured" for every token; 503 says "try again soon", so every icon in every list asks again on every mount, and no icon ever loads from this source
- evidence: `apps/wallet/src/app/api/token-icon/[address]/route.ts:18-20`; `apps/wallet/src/server/object-store-settings.ts`
- expected: a missing store setting is a permanent state of the deployment, not a passing failure: the route answers 404 `TOKEN_ICON_NOT_FOUND` with `Cache-Control: public, max-age=86400` (the same answer as an icon that does not exist), and logs the missing setting once at start; a store error keeps 502 with `Cache-Control: no-store`
- change: `apps/wallet/src/app/api/token-icon/[address]/route.ts`
- proof: a case with the store settings unset asserting 404 and the cache header

### PAGES-51
- severity: broken
- where: phone and desktop, signed in with notifications allowed
- what: the campaign announcement check fetches `/wallet/api/notifications/campaign`, a route that does not exist; every check answers 404 and is reported as a background failure, so no campaign announcement can ever reach the user
- evidence: `apps/wallet/src/lib/notification-delivery.ts:263-266`; `apps/wallet/src/lib/notification-triggers.ts:80-93`; no route under `apps/wallet/src/app/api/notifications/`
- expected: a route `apps/wallet/src/app/api/notifications/campaign/route.ts` that answers 204 when no campaign is current and the announcement object otherwise, read from the same campaign store as the push cron (`processPendingCampaigns`); the client calls it with the trailing slash (`/wallet/api/notifications/campaign/`)
- change: `apps/wallet/src/app/api/notifications/campaign/route.ts` (new), `apps/wallet/src/lib/notification-delivery.ts`
- proof: a route case for 204 and for a current campaign; a client case asserting the fetched address ends in `/campaign/`

### PAGES-52
- severity: wrong-flow
- where: phone and desktop, browsers that opened an earlier build of the wallet
- what: earlier builds registered a third-party worker from `/progressier.js` at the site root; the code no longer has that file or any mention of it, but those browsers keep the old registration and ask for `/progressier.js` on every update check (answered 404, which leaves the old worker installed); the current wallet never removes it
- evidence: no mention in `apps/wallet/src`, `apps/wallet/public` or `apps/wallet/next.config.mjs` (the release check refuses one: `apps/wallet/scripts/release-check.sh:64-69`); registration of the current worker only at `apps/wallet/src/pwa/register.ts:41`
- expected: on start the wallet lists its origin's worker registrations and unregisters every one whose script is not the wallet's own worker or whose scope is not `/wallet/`; and `/progressier.js` at the root is answered by a tiny worker that unregisters itself and clears its caches (served through a root rewrite with `basePath: false`) so browsers that never open the wallet again also drop it
- change: `apps/wallet/src/pwa/register.ts`, `apps/wallet/next.config.mjs`, `apps/wallet/public/retire-worker.js` (new)
- proof: a case on `register.ts` with a foreign registration asserting `unregister` is called on it and not on the wallet's own

### PAGES-53
- severity: inconsistent
- where: phone and desktop, token icons
- what: the icon address the client builds has no trailing slash, so every request goes through a 308 redirect first; a failed icon is remembered only by the icon component instance, so each new list, sheet or row asks the same failed address again
- evidence: `apps/wallet/src/lib/token-icons/icons.ts:47`; `apps/wallet/src/components/ui/identity.tsx:114-144`
- expected: the candidate is `/wallet/api/token-icon/<address>/`; failed addresses are kept in one module-level set for the page life and skipped by every icon
- change: `apps/wallet/src/lib/token-icons/icons.ts`, `apps/wallet/src/components/ui/identity.tsx` (for kit)
- proof: a case mounting two icons of one token whose address fails, asserting one request

### PAGES-54
- severity: polish
- where: server, push subscription (subscribe, renew, unsubscribe)
- what: the client writes to `/wallet/api/push/subscribe` without the trailing slash, so every write depends on a 308 redirect to `/subscribe/`
- evidence: `apps/wallet/src/lib/push.ts:10,295,411`; `apps/wallet/src/pwa/push-renewal.ts:97`
- expected: the client writes to `/wallet/api/push/subscribe/` directly
- change: `apps/wallet/src/lib/push.ts`, `apps/wallet/src/pwa/push-renewal.ts`
- proof: a case asserting the posted address ends in `/subscribe/`

### PAGES-55
- severity: polish
- where: server, site root
- what: `/favicon.ico` at the root answers 404; the wallet declares its icons under `/wallet/icons/app/` only, and browsers and link previews ask the root by default
- evidence: `apps/wallet/src/pwa/manifest.ts:45`; `apps/wallet/next.config.mjs` (rewrites; nothing for the root)
- expected: a root rewrite with `basePath: false` from `/favicon.ico` to the wallet's 32 favicon (or a 204), if the wallet service owns the root
- change: `apps/wallet/next.config.mjs`
- proof: a config case asserting the rewrite

### Server routes (list)
- `api/wallet/[...path]` — gateway proxy (GET, HEAD, PATCH, DELETE; 405 otherwise; 429 when limited)
- `api/sdk/[...path]` — SDK reads
- `api/market/[...path]`, `api/candle/{pax,sid,cv}/[...path]` — price and history proxies; `api/candle/[...path]` — always 503 (retired)
- `api/fx/latest/USD`, `api/pns/api/v1/*`, `api/points/balance/[address]` — read proxies through the wallet read proxy
- `api/media` — media proxy (400 bad address, 415 type refused, 502 upstream)
- `api/token-icon/[address]` — launchpad token icon from the object store (400 bad address, 404 none, 502 bad type or store error; today 503 when a store setting is missing — must answer 404 with a day of caching instead, PAGES-50)
- `api/notifications/campaign` — called by the client but does not exist (PAGES-51)
- `api/sidiora/logo/[...path]` (429, 502), `api/sidiora/metadata`, `api/token-metadata`
- `api/push/subscribe` (POST, DELETE), `api/push/send`, `api/push/cron`, `api/push/notify-tx` — the last three need the push admin credential
- `api/chat` — model proxy (429 when limited, 500 on failure)
- `api/health`, `api/health/live`

## Proposed tasks

1. Surface frame and shared pieces — PAGES-1, 5, 6, 16, 20, 24, 25, 26, 35, 42 — `apps/wallet/src/surfaces/Surface.tsx`, `apps/wallet/src/surfaces/SurfacePage.tsx`, `apps/wallet/src/surfaces/wording.ts`, `apps/wallet/src/surfaces/routes.ts`, `apps/wallet/src/surfaces/useSurface.ts` — views: bridge, launchpad (signed out, locked, loading, sent), 390 and 1280
2. Fee choice — PAGES-4, 27, 28, 29 — `apps/wallet/src/surfaces/FeeChoice.tsx` — views: fees, bridge, launchpad with sponsored chosen
3. Bridge — PAGES-15 — `apps/wallet/src/surfaces/BridgeView.tsx` — view: bridge
4. Exchange — PAGES-21, 36, 43 — `apps/wallet/src/surfaces/ExchangeView.tsx` — view: exchange
5. Inference — PAGES-17, 18, 19, 30, 31 — `apps/wallet/src/surfaces/InferenceView.tsx` (PAGES-18's check in `useSurface.ts` is done by task 1) — view: inference at 390, 1280, 1920
6. Launchpad — PAGES-12, 13, 14 — `apps/wallet/src/surfaces/LaunchpadView.tsx` — view: launchpad
7. Web data — PAGES-33, 34 — `apps/wallet/src/surfaces/WebDataView.tsx` — view: web-data
8. Installable app and offline — PAGES-2 (phone and provider part), 8, 9, 10, 11, 22, 23, 44, 45, 46, 47 — `apps/wallet/src/pwa/caching.ts`, `apps/wallet/src/pwa/sw.ts`, `apps/wallet/src/pwa/manifest.ts`, `apps/wallet/src/pwa/OfflineFallback.tsx`, `apps/wallet/src/pwa/InstallPrompt.tsx`, `apps/wallet/scripts/build-pwa.mjs`, `apps/wallet/public/manifest.json`, `apps/wallet/public/icons/`, `apps/wallet/src/providers/PWAProvider.tsx`, `apps/wallet/src/components/pwa/PWAComponents.tsx`, `apps/wallet/src/app/layout.tsx`, `apps/wallet/src/app/page.tsx`, `apps/wallet/src/app/offline/page.tsx` — views: offline, portfolio with update waiting, install sheet (iOS and Android)
9. Account and privacy pages — PAGES-7, 37, 38, 40 — `apps/wallet/src/app/account/`, `apps/wallet/src/app/privacy/` — views: account, account history, privacy at 390 and 1280
10. Server routes — PAGES-48, 50, 51 — `apps/wallet/src/app/api/chat/`, `apps/wallet/src/app/api/token-metadata/`, `apps/wallet/src/app/api/points/`, `apps/wallet/src/app/api/candle/[...path]/`, `apps/wallet/src/app/api/token-icon/`, `apps/wallet/src/app/api/notifications/` (new), `apps/wallet/src/lib/notification-delivery.ts` — no view
16. Old worker, push addresses and root files — PAGES-52, 54, 55 — `apps/wallet/src/pwa/register.ts`, `apps/wallet/src/pwa/push-renewal.ts`, `apps/wallet/src/lib/push.ts`, `apps/wallet/next.config.mjs`, `apps/wallet/public/retire-worker.js` (new) — no view
17. for kit (token icons) — PAGES-53 — `apps/wallet/src/lib/token-icons/icons.ts`, `apps/wallet/src/components/ui/identity.tsx` — view: portfolio token list at 390
11. for security — PAGES-3 — `apps/wallet/src/pwa/config.ts`, `apps/wallet/src/lib/security/csp.ts` — views: exchange, inference
12. for kit — PAGES-32 — `apps/wallet/src/components/ui/amount.tsx` — view: inference geometry at 390
13. for chrome — PAGES-2 (desktop footer part), 49 — `apps/wallet/src/components/nav/DesktopFooter.tsx`, `apps/wallet/src/components/nav/ShellHeader.tsx` — views: portfolio 1280 with update waiting
14. for settings — PAGES-39 — `apps/wallet/src/widgets/settings/pages/AboutPage.tsx` — view: settings About
15. for discover — PAGES-41 — `apps/wallet/src/widgets/discover/discoverApps.ts` — view: discover

Render work for every task in 1–7: the surface views were not rendered after the fee row change and have no desktop geometry baseline; add desktop (`d-`) views for bridge, exchange, inference, launchpad, web-data, fees and record their 1280 and 1920 geometry.
