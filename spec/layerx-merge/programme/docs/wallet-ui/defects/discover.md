# Wallet interface: open defects of discover, names and contacts

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

### DISC-1
- severity: broken
- where: phone and desktop, Discover root and Token rankings, every category (Top, Gainers, Losers, New, Volume, More…)
- what: every category shows the same list of 50 tokens; picking a category changes the selected chip but not the rows, and the "No tokens in this list yet" state never appears
- evidence: `apps/wallet/src/lib/discover/list.ts:41-56` (an empty or failed category ranking falls back to `readExplorerList()`, which ignores the category); `apps/wallet/src/widgets/discover/discoverRows.ts:53-72` (explorer rows are shown for any category)
- expected: a category shows only its own ranking. The plain token list is a fallback only for the default category ("Top"), and only when that ranking is empty or fails. While the fallback is shown, a single footnote says "Showing all tokens: rankings are not available right now". Every other category with no rows shows the empty state "No tokens in this list yet" with a 52 "Refresh" button
- change: `apps/wallet/src/lib/discover/list.ts`, `apps/wallet/src/widgets/discover/discoverRows.ts`
- proof: a case in `apps/wallet/src/widgets/discover/` where the ranking for "gainers" answers `items: []` and the row state is `empty`, not explorer rows; render `discover` with a non-default category selected

### DISC-2
- severity: broken
- where: phone, Discover root, search state
- what: after a reload, or a history forward into the search state, the page stays in search mode: the root list is hidden and the bar's Cancel does nothing
- evidence: `apps/wallet/src/widgets/discover/DiscoverWidget.tsx:200-204` (`cancelSearch` only calls the stored close function, which is null for a restored overlay); `apps/wallet/src/widgets/discover/DiscoverWidget.tsx:269` (`hidden={searching}`)
- expected: Cancel always leaves the search state. When no close function is held, it calls `shell.pop()`, which closes the restored overlay, the same way the names overlays already handle it (`apps/wallet/src/widgets/pns/NamesParts.tsx:24-30`)
- change: `apps/wallet/src/widgets/discover/DiscoverWidget.tsx`
- proof: a case that mounts Discover with location overlay `discover-search` already set, presses Cancel, and expects the overlay cleared and the root visible

### DISC-3
- severity: broken
- where: phone, Discover root and Token rankings, category and sort menus
- what: after a reload or a history forward with the menu open, the menu cannot be dismissed (tap outside, Escape and selecting an option leave it open)
- evidence: `apps/wallet/src/widgets/discover/DiscoverParts.tsx:197-202` (`dismiss` does nothing when `close.current` is null)
- expected: dismissing always closes the menu. With no held close function it calls `shell.pop()`
- change: `apps/wallet/src/widgets/discover/DiscoverParts.tsx`
- proof: a case that mounts `FilterMenu` with its overlay restored from history, presses Escape, and expects it closed

### DISC-4
- severity: broken
- where: phone, Names Register (price card), registration done page (facts card), name detail (facts card)
- what: the facts card is pushed 16 past the right edge of the screen, so values are cut off ("1 yea", "1.000 PA", owner address and copy button cut)
- evidence: `apps/wallet/src/widgets/pns/NamesMain.tsx:179`, `apps/wallet/src/widgets/pns/NamesProgress.tsx:132`, `apps/wallet/src/widgets/pns/NameDetail.tsx:154` each give `mx-gutter` to `FactsCard`, which is `w-full` (`apps/wallet/src/components/ui/primitives.tsx:1385`)
- expected: the card spans the column minus a 16 gutter on each side (x 16 to x 374 at 390). Wrap the card in a `px-gutter desktop:px-0` box instead of putting a margin on the card
- change: `apps/wallet/src/widgets/pns/NamesMain.tsx`, `apps/wallet/src/widgets/pns/NamesProgress.tsx`, `apps/wallet/src/widgets/pns/NameDetail.tsx`
- proof: render `names search`, `name detail` and the done state at 390 and check that the card's right edge is 374 and no value is clipped

### DISC-5
- severity: broken
- where: phone and desktop, every row list built on `GroupRow` (Discover token rows, app rows, search results, My names, Contacts) at 200% text
- what: at large text the row title is cut to an ellipsis ("Lau…") or collapses to zero width (the token name disappears) because the trailing price column never yields
- evidence: `apps/wallet/src/widgets/discover/RowGroup.tsx` `GroupRow` (title `truncate`, trailing `shrink-0`)
- expected: row titles never end in an ellipsis. The title wraps to a second line. When title and trailing cannot share one line, the trailing block moves under the title (stacked layout), and the title keeps at least 50% of the row width
- change: `apps/wallet/src/widgets/discover/RowGroup.tsx`
- proof: render `discover tokens` and `discover search` at 390 double-text and check that each token name is visible in full

### DISC-6
- severity: broken
- where: desktop, Names registration progress page (`pns`, page `register`)
- what: the progress state cannot be shown in the surface renders; the page ends in "Registration failed" because the commitment read has no prepared answer
- evidence: `tools/ui-check/surfaces/wallet.json` state `d-pns-progress` (the commitment `eth_call` to the registrar controller is not answered)
- expected: the state has a prepared answer for the commitment read (and for the commitment age, if the page reads it), so the page shows the three steps with step 1 done and step 2 running
- change: `tools/ui-check/surfaces/wallet.json`, `tools/ui-check/surfaces/wallet/` (a new answer file for the commitment read)
- proof: render `d-pns-progress` at 1280 and 1920 with zero load findings; the steps list is visible

### DISC-7
- severity: wrong-flow
- where: phone and desktop, Names registration progress, error state and the "Registration failed" notice on Register
- what: raw technical messages reach the page ("Failed to fetch", "PNS registration failed", "PNS recovery failed"), and a user who cancels the signature sees "Registration failed"
- evidence: `apps/wallet/src/widgets/pns/usePnsRegistration.ts:63`, `apps/wallet/src/widgets/pns/usePnsRegistration.ts:132`, `apps/wallet/src/widgets/pns/usePnsRegistration.ts:150`; `apps/wallet/src/widgets/pns/NamesProgress.tsx:197-199`; `apps/wallet/src/widgets/pns/NamesMain.tsx:216-217`
- expected: a user cancel is not an error: the flow returns to the confirm step with no message. Other failures map to plain sentences: a network failure is "The name service could not be reached. Check your connection and try again."; a reverted transaction is "The network rejected the registration. No name was registered."; an expired commitment is "The reservation ran out before the second signature. Start again to register the name." No error codes or library names appear
- change: `apps/wallet/src/widgets/pns/usePnsRegistration.ts`, `apps/wallet/src/widgets/pns/NamesProgress.tsx`, `apps/wallet/src/widgets/pns/NamesMain.tsx`
- proof: cases in `apps/wallet/src/widgets/pns/pns-registration-lifecycle.test.ts`: a signer rejection leaves `error` empty; a fetch failure maps to the network sentence

### DISC-8
- severity: wrong-flow
- where: phone and desktop, registration progress error state, "Try again"
- what: when the first signature fails before a commitment exists, "Try again" calls resume with nothing to resume; the error clears and the page turns into "No registration in progress"
- evidence: `apps/wallet/src/widgets/pns/NamesProgress.tsx:211-219` (non-restartable path calls `registration.resume()`); `apps/wallet/src/widgets/pns/usePnsRegistration.ts:163` (`resume: () => run()` with no label)
- expected: with no commitment on record, "Try again" opens the confirm step for the same name and duration (the same path as an expired commitment). With a commitment on record, it resumes
- change: `apps/wallet/src/widgets/pns/NamesProgress.tsx`, `apps/wallet/src/widgets/pns/usePnsRegistration.ts`
- proof: a case in `apps/wallet/src/widgets/pns/names-register-page.test.tsx`: the start fails with no intent → "Try again" → the confirm dialog is open, not the "No registration in progress" state

### DISC-9
- severity: wrong-flow
- where: phone and desktop, Names, My names tab
- what: a failed read of the owned names shows "No names yet" (the error is swallowed). After an account switch, the previous account's names and primary name stay on screen until the new read returns
- evidence: `apps/wallet/src/widgets/pns/namesController.ts:125-141` (`catch { /* best-effort */ }` then `setOwnedLoaded(true)`; the lists are not cleared on a new address)
- expected: a failed read shows the region message "Your names could not be loaded" with a "Try again" button in the region. A new address clears `ownedDomains` and `primaryDomain` and shows the loading rows
- change: `apps/wallet/src/widgets/pns/namesController.ts`, `apps/wallet/src/widgets/pns/NamesMain.tsx`
- proof: a case in `apps/wallet/src/widgets/pns/names-view.test.tsx` with `fetchOwnedDomains` rejecting → the region failure, not "No names yet"; render `names mine` with the owned-names answer failing

### DISC-10
- severity: wrong-flow
- where: phone and desktop, name detail (`pns`, page `name/<label>`)
- what: a network failure while reading a name shows "Domain not found / has no record" with a Back button; the user cannot retry and is told something false
- evidence: `apps/wallet/src/widgets/pns/namesController.ts:195-197`; `apps/wallet/src/widgets/pns/NameDetail.tsx:85-95`
- expected: the controller keeps "not found" apart from "read failed". A failed read shows "This name could not be loaded" with "Try again" (it calls `openDetail` again). "Not found" says "Name not found" and "{label}.pax has no owner yet." and offers "Register it", which opens Register with the label filled in
- change: `apps/wallet/src/widgets/pns/namesController.ts`, `apps/wallet/src/widgets/pns/NameDetail.tsx`
- proof: a case with `fetchDomainDetail` rejecting → "Try again" is shown; render `name detail` with the domain answer failing

### DISC-11
- severity: wrong-flow
- where: phone and desktop, name detail actions (Set as primary name, Renew, Set website, Transfer) and the done page's "Set as primary name"
- what: the error box shows the raw library message (for example a long revert text or "user rejected action"), and a user cancelling the signature gets a red error
- evidence: `apps/wallet/src/widgets/pns/namesController.ts:211`, `apps/wallet/src/widgets/pns/namesController.ts:228`, `apps/wallet/src/widgets/pns/namesController.ts:246`, `apps/wallet/src/widgets/pns/namesController.ts:265`
- expected: a cancel sets no error. Other failures show one sentence per action: "The primary name was not changed.", "The name was not renewed.", "The website was not set.", "The name was not transferred.", followed by "Try again." No raw messages
- change: `apps/wallet/src/widgets/pns/namesController.ts`
- proof: a case in which each handler's signer rejects with a user-cancel code → `actionError` is empty

### DISC-12
- severity: wrong-flow
- where: phone and desktop, Renew, Set website and Transfer sheets/dialogs
- what: when the transaction fails, the sheet closes anyway and the error appears on the page behind it. The user loses the typed digest or recipient and has to reopen the sheet
- evidence: `apps/wallet/src/widgets/pns/NamesSheets.tsx:157`, `apps/wallet/src/widgets/pns/NamesSheets.tsx:223`, `apps/wallet/src/widgets/pns/NamesSheets.tsx:320` (`overlay.hide()` runs before the result is checked)
- expected: the sheet closes only on success. On failure it stays open with the error shown inside it, above the buttons, in the destructive tone, and the main button reads "Try again"
- change: `apps/wallet/src/widgets/pns/NamesSheets.tsx`
- proof: a case in which `handleRenew` resolves false → the sheet stays open and contains the error text

### DISC-13
- severity: wrong-flow
- where: phone and desktop, Renew sheet/dialog
- what: "Renew" can be pressed while the price is still loading or after it failed to load, so the user signs without seeing the cost
- evidence: `apps/wallet/src/widgets/pns/NamesSheets.tsx:178` (disabled only while another action runs)
- expected: "Renew" is disabled while the price loads ("Getting the price…") and after a failure ("Price unavailable"). The failed cost row offers "Try again"
- change: `apps/wallet/src/widgets/pns/NamesSheets.tsx`
- proof: a case with `getRentPrice` pending → the Renew button is disabled with the loading label

### DISC-14
- severity: wrong-flow
- where: phone and desktop, Names Register entered from the Discover "Names" chip, a name search result or the command palette
- what: the name field never receives focus, although the entry asks for it
- evidence: `apps/wallet/src/widgets/pns/PNSWidget.tsx:40`, `apps/wallet/src/widgets/pns/PNSWidget.tsx:50-57` (`focusSearch` is set in an effect after mount); `apps/wallet/src/widgets/pns/NamesMain.tsx:119` (`autoFocus` only acts at mount)
- expected: the handoff is read during the first render (state initialiser), or the field is focused with a ref in an effect when `focusSearch` turns true. On the phone, entering from the chip puts the caret in the field
- change: `apps/wallet/src/widgets/pns/PNSWidget.tsx`, `apps/wallet/src/widgets/pns/NamesMain.tsx`
- proof: a case that hands a query with focus true and expects `document.activeElement` to be `#pns-search`

### DISC-15
- severity: wrong-flow
- where: phone and desktop, registration done page
- what: "Owner" shows the address that is active now, not the address that registered. "Duration" shows the segment currently selected on Register, not the registered term (wrong after an account switch or a resume in a new session)
- evidence: `apps/wallet/src/widgets/pns/NamesProgress.tsx:127`, `apps/wallet/src/widgets/pns/NamesProgress.tsx:135`
- expected: both values come from the registration record (`intent.account`, the intent's duration shown as "1 year", "2 years", …)
- change: `apps/wallet/src/widgets/pns/NamesProgress.tsx`
- proof: a case with an intent of 3 years while the Register segment is "1 year" → the done page says "3 years"

### DISC-16
- severity: wrong-flow
- where: phone and desktop, Discover, desktop search field
- what: on desktop, recent searches and the trending list are never shown: the result panel opens only once a query is typed, although Enter records recent searches
- evidence: `apps/wallet/src/widgets/discover/DiscoverWidget.tsx:406` (`searching = query !== ''`), `apps/wallet/src/widgets/discover/DiscoverWidget.tsx:423-424`
- expected: focusing the empty search field opens the inline panel with "Recent" (up to 5, with "Clear") and "Trending", the same groups as the phone search state
- change: `apps/wallet/src/widgets/discover/DiscoverWidget.tsx`
- proof: render `d-discover` with the search field focused and empty, and check the Recent and Trending groups

### DISC-17
- severity: wrong-flow
- where: phone and desktop, Discover app list and app cards, every in-wallet app (Launchpad, Trading and the other wallet surfaces)
- what: in-wallet apps carry the "opens elsewhere" glyph but open in the same tab, through a plain link that bypasses the shell (no page transition, no recent entry)
- evidence: `apps/wallet/src/widgets/discover/RankedTokenList.tsx:396-421` (`AppTarget` renders a `Link` for surfaces); `apps/wallet/src/widgets/discover/discoverApps.ts` (surfaces marked `leaves: true`)
- expected: in-wallet apps open through `shell.openPage` and show a chevron. Only apps that leave the wallet show the external glyph and open in a new tab
- change: `apps/wallet/src/widgets/discover/RankedTokenList.tsx`, `apps/wallet/src/widgets/discover/discoverApps.ts`
- proof: a case that taps the Launchpad row and expects `openPage` to be called; render `discover` and check the trailing glyphs

### DISC-18
- severity: wrong-flow
- where: phone and desktop, Discover category chips and phone category menu, while the plain token list is shown
- what: the category controls look active but have no effect on the rows (see DISC-1)
- evidence: `apps/wallet/src/widgets/discover/DiscoverWidget.tsx:288-295`, `apps/wallet/src/widgets/discover/DiscoverWidget.tsx:472`
- expected: while the plain list (no ranking) is shown, the category controls are disabled and the footnote from DISC-1 is shown
- change: `apps/wallet/src/widgets/discover/DiscoverWidget.tsx`
- proof: render `discover` with the ranking answer empty and check that the chips are disabled

### DISC-19
- severity: wrong-flow
- where: phone and desktop, name transfer
- what: the recipient may be the current owner's own address (the transfer then does nothing but costs a fee). Typed input is lost without a prompt when the sheet is dismissed
- evidence: `apps/wallet/src/widgets/pns/NamesSheets.tsx:298`, `apps/wallet/src/widgets/pns/NamesSheets.tsx:375-405`
- expected: the owner's own address is refused under the field with "This address already owns the name". Dismissing with a typed recipient asks "Discard changes?" (the same discard sheet as the contact form)
- change: `apps/wallet/src/widgets/pns/NamesSheets.tsx`
- proof: a case that types the owner address → Continue is disabled and the field shows the error

### DISC-20
- severity: wrong-flow
- where: phone and desktop, contact form (new and edit), duplicate address
- what: saving an address that is already in the book shows an English library message ("A contact with this address already exists" / "Another contact already uses this address") in a box at the end of the form, not at the address field, and the text is not translated
- evidence: `apps/wallet/src/lib/contacts.ts:28-30`, `apps/wallet/src/lib/contacts.ts:58-63`; `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:162-164`
- expected: the form checks for a duplicate before saving (`findByAddress`). The address field shows its own error "{name} already uses this address", with "Edit {name}" as a link to that contact. The text comes from the locale messages
- change: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx`, `apps/wallet/src/lib/contacts.ts`, `apps/wallet/src/lib/locale/messages.ts`
- proof: a case in `apps/wallet/src/widgets/contacts/contacts-view.test.tsx`: two contacts, the second saved with the first's address → the field error names the first contact; render `contact validation` with the duplicate

### DISC-21
- severity: wrong-flow
- where: phone and desktop, contact form, invalid address
- what: the address check is a character pattern only. A mixed-case address with a wrong checksum is saved, and the user's own account address is saved without a word
- evidence: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:145`
- expected: validate with the same checksum-aware check as the send recipient step. A wrong checksum reads "This address has a typing error (checksum). Check it and try again". One of the user's own accounts shows the note "This is one of your accounts" (warning tone; saving is still allowed)
- change: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx`, `apps/wallet/src/lib/locale/messages.ts`
- proof: a case that saves a mixed-case address with one letter's case flipped → an error is shown, nothing is stored

### DISC-22
- severity: wrong-flow
- where: phone and desktop, edit contact, delete confirmation
- what: after a reload or a history forward with the delete confirmation open, the confirmation is not shown, but the history entry stays: the first back press closes an invisible sheet and seems to do nothing
- evidence: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:93-109` (`deleteOpen` starts false while the overlay is already in the location), `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:273`, `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:285`
- expected: the confirmation's open state follows the location (`overlayOpen` alone). Closing a restored confirmation uses `shell.pop()`
- change: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx`
- proof: a case that mounts the edit page with overlay `delete-contact` in the location → the confirmation is visible; Cancel clears the overlay

### DISC-23
- severity: wrong-flow
- where: phone and desktop, name detail, website record
- what: a failed read of the website record shows the raw message ("Failed to load website record" or the library text) with no way to retry
- evidence: `apps/wallet/src/widgets/pns/namesController.ts:118`; `apps/wallet/src/widgets/pns/NameDetail.tsx:155`
- expected: the Website row shows "—" and the region message "The website record could not be loaded" with "Try again" inside the facts region
- change: `apps/wallet/src/widgets/pns/namesController.ts`, `apps/wallet/src/widgets/pns/NameDetail.tsx`
- proof: a case with `getWebsite` rejecting → the Website row shows "—" and a "Try again" button

### DISC-24
- severity: inconsistent
- where: phone, Discover root (carousel), 360 and 390
- what: the featured carousel moves the page content when it advances on its own (layout shift 0.187 at about 9 s, the second advance), and it keeps advancing in a hidden tab
- evidence: `apps/wallet/src/widgets/discover/DiscoverCarousel.tsx:385-397` (4500 ms timer, no visibility check); `apps/wallet/src/widgets/discover/DiscoverParts.tsx` `ImageSlide` (fixed `h-[var(--size-card-row)]` while the text cards size to their content)
- expected: every slide has the same fixed height, so an advance never changes the section's height (layout shift 0 after load). Autoplay pauses while the page is hidden, while the user touches the carousel, and when reduced motion is set
- change: `apps/wallet/src/widgets/discover/DiscoverCarousel.tsx`, `apps/wallet/src/widgets/discover/DiscoverParts.tsx`
- proof: render `discover` at 360 and 390 for 10 s and see no layout-shift finding

### DISC-25
- severity: inconsistent
- where: phone, Discover root, featured cards at 200% text
- what: the icon of the next slide is drawn over the "Open" pill of the current slide, and the card's text overflows its fixed height
- evidence: `apps/wallet/src/widgets/discover/DiscoverParts.tsx:298-337` (`FeaturedCard`)
- expected: each slide clips its own content (`overflow-hidden`). At large text the card grows to fit (all slides equal, see DISC-24), the title wraps to at most two lines, and the "Open" pill stays inside the card with 16 padding
- change: `apps/wallet/src/widgets/discover/DiscoverParts.tsx`
- proof: render `discover` at 390 double-text and see no overlap

### DISC-26
- severity: inconsistent
- where: phone and desktop, Discover app list and search
- what: "Launchpad — Launch and trade tokens" appears twice, once as the external site and once as the in-wallet surface, with identical title and subtitle
- evidence: `apps/wallet/src/widgets/discover/discoverApps.ts` (`launchpad-site` and the `launchpad` surface built from `apps/wallet/src/surfaces/routes.ts:18-23`)
- expected: one Launchpad entry, the in-wallet surface. The external site is removed from `DISCOVER_APPS`
- change: `apps/wallet/src/widgets/discover/discoverApps.ts`
- proof: a case asserting the app ids are unique by title; render `d-discover` and `discover search` with "la"

### DISC-27
- severity: inconsistent
- where: phone and desktop, Token rankings with the plain token list
- what: the sort pill reads "Rank", although rank is not among the offered sorts, and no option in the menu is ticked
- evidence: `apps/wallet/src/widgets/discover/DiscoverTokensPage.tsx:49`, `apps/wallet/src/widgets/discover/DiscoverTokensPage.tsx:67`; `apps/wallet/src/widgets/discover/discoverTokens.ts:117-129` (`EXPLORER_SORTS`)
- expected: when the active sort is not offered, it falls back to the first offered sort ("Price"), and that option is ticked
- change: `apps/wallet/src/widgets/discover/DiscoverTokensPage.tsx`
- proof: a case with explorer rows → the pill reads "Price" and "Price" is checked

### DISC-28
- severity: inconsistent
- where: desktop, Token rankings
- what: three sort controls act on the same table: the sort pill, a separate direction arrow, and the sortable table header (the "Token" column sorts by market cap)
- evidence: `apps/wallet/src/widgets/discover/DiscoverTokensPage.tsx:90-97`; `apps/wallet/src/widgets/discover/RankedTokenList.tsx:145`, `apps/wallet/src/widgets/discover/RankedTokenList.tsx:157-259`
- expected: desktop sorts only through the table header (click sorts, a second click flips direction, `aria-sort` set). The pill and arrow are phone only. The "Token" column sorts by name A–Z
- change: `apps/wallet/src/widgets/discover/DiscoverTokensPage.tsx`, `apps/wallet/src/widgets/discover/RankedTokenList.tsx`
- proof: render `d-discover tokens` at 1280 and check that only the header row carries sort controls

### DISC-29
- severity: inconsistent
- where: phone and desktop, Discover token list, failure and empty states
- what: a failed read with no rows shows the stale-data line "The token list did not answer. Rows may be out of date." over nothing. The empty state's "Refresh" is a small secondary button placed outside the empty state
- evidence: `apps/wallet/src/widgets/discover/RankedTokenList.tsx:300`, `apps/wallet/src/widgets/discover/RankedTokenList.tsx:333-337`
- expected: no rows + failure → the region shows "Tokens could not be loaded" and a "Try again" button inside the region. Rows + failure → the stale line stays. Empty → the empty state with its own inline 52 "Refresh" button (the empty state's `action`)
- change: `apps/wallet/src/widgets/discover/RankedTokenList.tsx`
- proof: render `discover` with the ranking and the token list both failing; a case for the three states

### DISC-30
- severity: inconsistent
- where: phone and desktop, every titled `RowGroup` (Discover "Top tokens", My names "Primary name" / "Your names", name detail "Actions")
- what: the group title is inset twice. On the phone it starts at 32 instead of 16. On the desktop it starts 16 inside a column whose cards start at 0
- evidence: `apps/wallet/src/widgets/discover/RowGroup.tsx:32` (`px-gutter` on the h3 inside a section that callers also pad); callers `apps/wallet/src/widgets/pns/NamesMain.tsx:302`, `apps/wallet/src/widgets/pns/NamesMain.tsx:316`, `apps/wallet/src/widgets/pns/NameDetail.tsx:162`
- expected: the title lines up with the card's inner text: 16 from the card edge, so x 32 on the phone and x 16 from the column on the desktop. Give the h3 `px-4` (the card's inner padding), not `px-gutter`
- change: `apps/wallet/src/widgets/discover/RowGroup.tsx`
- proof: render `names mine` (390) and `d-pns-name` (1280) and check the title x against the row text x

### DISC-31
- severity: inconsistent
- where: phone and desktop, Names Register availability and Discover search name result
- what: a taken name is red (error tone) on Register but neutral grey on the Discover search
- evidence: `apps/wallet/src/widgets/pns/NamesMain.tsx:147`; `apps/wallet/src/widgets/discover/DiscoverSearch.tsx:86-113` (`NameResult`)
- expected: "taken" is a refusal, not a failure: warning tone in both places, with the same wording "{label}.pax is taken"
- change: `apps/wallet/src/widgets/pns/NamesMain.tsx`, `apps/wallet/src/widgets/discover/DiscoverSearch.tsx`
- proof: render `names search` with a taken name and `discover search` with the same name

### DISC-32
- severity: inconsistent
- where: phone, Names confirm, Renew, Set website and Transfer sheets
- what: the buttons are part of the scrolling content (`mt-6` after the body) instead of being pinned to the sheet's foot. At large text they scroll out of view
- evidence: `apps/wallet/src/widgets/pns/NamesSheets.tsx:47-50`
- expected: pass the buttons as the Sheet's `footer`, which pins them at the bottom with the safe area below
- change: `apps/wallet/src/widgets/pns/NamesSheets.tsx`
- proof: render `names confirm` at 390 double-text and check that the buttons stay on screen

### DISC-33
- severity: inconsistent
- where: phone and desktop, Renew, Set website and the phone Transfer confirmation while the transaction runs
- what: the close button stays enabled-looking but does nothing (the close handler ignores the press while busy)
- evidence: `apps/wallet/src/widgets/pns/NamesSheets.tsx:164-166`, `apps/wallet/src/widgets/pns/NamesSheets.tsx:230-232`, `apps/wallet/src/widgets/pns/NamesSheets.tsx:350-352`
- expected: the Sheet and Dialog receive `closeDisabled` while busy, so the close disc shows the disabled look and is announced as unavailable
- change: `apps/wallet/src/widgets/pns/NamesSheets.tsx`
- proof: a case with `actionLoading='renew'` → the close control is disabled

### DISC-34
- severity: inconsistent
- where: phone, name transfer confirmation vs contact delete confirmation
- what: two destructive confirmations look different: the transfer uses a centred sheet with a two-button row, the contact delete uses an action sheet
- evidence: `apps/wallet/src/widgets/pns/NamesSheets.tsx:346-373`; `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:284-298`
- expected: on the phone, a destructive final confirmation is an action sheet: title "Transfer {label}.pax?", message "{address} becomes the owner. You cannot undo this.", a destructive "Transfer" action and "Cancel"
- change: `apps/wallet/src/widgets/pns/NamesSheets.tsx`
- proof: render the transfer confirmation at 390 next to `contact delete sheet`

### DISC-35
- severity: inconsistent
- where: phone and desktop, name transfer recipient field vs contact form and send recipient
- what: the invalid-address wording differs: "Invalid address" for a name transfer, "This is not a valid wallet address" for contacts
- evidence: `apps/wallet/src/widgets/pns/NamesSheets.tsx:403`; `apps/wallet/src/lib/locale/messages.ts:1163`
- expected: one sentence everywhere: "This is not a valid wallet address", read from the locale messages
- change: `apps/wallet/src/widgets/pns/NamesSheets.tsx`
- proof: a case typing "0x12" and leaving the field → the shared sentence

### DISC-36
- severity: inconsistent
- where: phone and desktop, My names list vs name detail
- what: a name that expires within 30 days is shown in warning tone on the detail page but in plain tone in the My names list
- evidence: `apps/wallet/src/widgets/pns/NamesMain.tsx:237-242`; `apps/wallet/src/widgets/pns/NameDetail.tsx:103-109`
- expected: the list uses the same rule as the detail: expired → destructive "Expired"; under 30 days → warning "Expires in {n} days"
- change: `apps/wallet/src/widgets/pns/NamesMain.tsx`
- proof: a case with a name expiring in 10 days → the row's sub line has the warning tone

### DISC-37
- severity: inconsistent
- where: phone and desktop, registration progress, step 2
- what: once the commitment has matured (status "ready"), step 2 reads "Commitment matured" but still shows the running spinner, and step 3 stays pending
- evidence: `apps/wallet/src/widgets/pns/namesController.ts:86` (`ready` is mapped to `waiting`); `apps/wallet/src/widgets/pns/NamesProgress.tsx:250`
- expected: "ready" marks step 2 done (tick) and step 3 active, with the line "Sign the second transaction to finish"
- change: `apps/wallet/src/widgets/pns/namesController.ts`, `apps/wallet/src/widgets/pns/NamesProgress.tsx`
- proof: a case with an intent in status `ready` → step 2 `data-names-step="done"`

### DISC-38
- severity: inconsistent
- where: phone and desktop, registration done page
- what: the "Set as primary name" row stays after the name has been set as primary (pressing it again signs again). The name detail page hides that row for the primary name
- evidence: `apps/wallet/src/widgets/pns/NamesProgress.tsx:150-158`; `apps/wallet/src/widgets/pns/NameDetail.tsx:163`
- expected: once the registered name is the primary name, the row is replaced by the line "Primary name" with a tick, and the row is not offered again
- change: `apps/wallet/src/widgets/pns/NamesProgress.tsx`
- proof: a case where `handleSetPrimary` succeeds → the row is gone

### DISC-39
- severity: inconsistent
- where: phone, Discover token rankings and name detail at 200% text (pushed bar title); also every pushed page
- what: the bar title shrinks continuously to sizes outside the type scale (17.83 on Token rankings, 14.64 on name detail) and becomes too small to read
- evidence: `apps/wallet/src/components/nav/ShellHeader.tsx:161-197` (`titleFit` scales freely down to 0.4×)
- expected: the title steps only through sizes of the type scale (one step at a time, at most two steps below its own size), then wraps to two lines. It never takes a size outside the scale and never shows an ellipsis
- change: `apps/wallet/src/components/nav/ShellHeader.tsx`
- proof: render `discover tokens` and `name detail` at 390 double-text with no scale findings

### DISC-40
- severity: inconsistent
- where: phone, Discover root header search field at 200% text
- what: the search field in the root header shrinks to 31 wide (88 high) and the placeholder is cut off at the right edge
- evidence: `apps/wallet/src/components/nav/ShellHeader.tsx` (root search row)
- expected: at large text the search field keeps the full row width (gutter to gutter) on its own line under the title, at least 44 high and at least 44 wide for its hit area
- change: `apps/wallet/src/components/nav/ShellHeader.tsx`
- proof: render `discover search` and `discover search empty` at 390 double-text with no touch findings

### DISC-41
- severity: inconsistent
- where: phone and desktop, every page empty state (contacts without rows, no names yet, Discover search with no results)
- what: the glyph inside the 96 empty-state disc draws at 16 instead of 48
- evidence: `apps/wallet/src/components/ui/EmptyState.tsx:66-67` (the disc sizes `svg` children, but `SvgIcon` draws a masked `span` with its default `w-4 h-4`)
- expected: the glyph is 48 inside the 96 disc (and 32 in the compact 56 disc). Give `SvgIcon` the class `size-empty-glyph` (compact: `size-8`)
- change: `apps/wallet/src/components/ui/EmptyState.tsx`
- proof: render `contacts without rows` and `discover search no results` and check that the glyph is 48

### DISC-42
- severity: inconsistent
- where: desktop, Discover root, featured carousel
- what: the carousel's single card is inset 16 from the column (x 112 while every other block starts at x 96) and fills the whole column width
- evidence: `apps/wallet/src/components/ui/media.tsx:164-207` (`px-4`, cards `calc(100%-1.5rem)`)
- expected: on desktop the carousel aligns with the column (no inner inset) and shows two cards per view with a 16 gap. The phone keeps its peek layout
- change: `apps/wallet/src/components/ui/media.tsx`
- proof: render `d-discover` at 1280 and 1920 and check that the carousel left edge is x 96

### DISC-43
- severity: inconsistent
- where: phone and desktop, contacts without rows
- what: the "Add contact" button is a separate secondary button below the empty state, not the empty state's own action
- evidence: `apps/wallet/src/widgets/contacts/ContactsPage.tsx:95-110`
- expected: pass `action={{ label: 'Add contact', onClick: onAdd }}` to the empty state, so it shows the same inline 52 primary button as every other page empty state
- change: `apps/wallet/src/widgets/contacts/ContactsPage.tsx`
- proof: render `contacts without rows` at 390 and 1280

### DISC-44
- severity: inconsistent
- where: phone and desktop, contact form validation
- what: every form error appears in one red box at the end of the form. The address field is marked invalid for any error that is not the name error, including errors that have nothing to do with the address
- evidence: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:211`, `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:225`, `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:242-251`
- expected: each error shows under its own field through the field's `error` prop (as in the name-transfer and website fields). The box at the end is kept only for a storage failure
- change: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx`
- proof: render `contact validation` and check that the error sits under the address field

### DISC-45
- severity: inconsistent
- where: phone, contact delete confirmation vs desktop
- what: the phone action sheet does not say which contact is deleted, while the desktop dialog names it and shows its address
- evidence: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:281`, `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:288`
- expected: both read "Delete {name}?" as the title and "{short address}. The contact leaves your address book. Nothing is sent and no funds move." as the message
- change: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx`, `apps/wallet/src/lib/locale/messages.ts`
- proof: render `contact delete sheet` at 390

### DISC-46
- severity: inconsistent
- where: phone and desktop, Discover search "Names" result vs Discover app card "Names"
- what: opening Names from the app card hands focus false, while the Names chip hands focus true, so the same destination behaves differently
- evidence: `apps/wallet/src/widgets/discover/DiscoverParts.tsx:106-130` (`handPnsQuery('', false)`)
- expected: every entry to Register from Discover focuses the name field (`handPnsQuery('', true)`)
- change: `apps/wallet/src/widgets/discover/DiscoverParts.tsx`
- proof: a case that taps the Names app → `takePnsQuery()` returns focus true

### DISC-47
- severity: polish
- where: phone and desktop, contact edit form
- what: the 42-character address is cut off at the field's right edge and cannot be read in full without scrolling inside the field
- evidence: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:217-231`
- expected: the address field is a two-line text area in the mono face that wraps the full address. The "Paste" pill stays at the top right
- change: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx`
- proof: render `contact edit` at 390 and check that the full address is visible

### DISC-48
- severity: polish
- where: phone and desktop, contact edit form
- what: "Save changes" is enabled when nothing has changed
- evidence: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:189-192`
- expected: with no change the button is disabled and reads "No changes"
- change: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx`, `apps/wallet/src/lib/locale/messages.ts`
- proof: a case that opens edit and expects the disabled "No changes" button

### DISC-49
- severity: polish
- where: phone and desktop, contact saved/updated/deleted toasts
- what: the toast text is built as "{name as typed, untrimmed} added", which cannot be translated with a different word order
- evidence: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:152`, `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:159`, `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx:172`; `apps/wallet/src/lib/locale/messages.ts:1164-1166`
- expected: whole-sentence messages with a placeholder: "{name} added", "{name} updated", "{name} deleted", filled with the trimmed name
- change: `apps/wallet/src/widgets/contacts/ContactFormScreen.tsx`, `apps/wallet/src/lib/locale/messages.ts`
- proof: a case saving "  Ada  " → toast "Ada added"

### DISC-50
- severity: polish
- where: phone and desktop, Names Register
- what: the page mixes heading forms: "Find a name" is a sentence-case title, "DURATION" is an upper-case label
- evidence: `apps/wallet/src/widgets/pns/NamesMain.tsx:108`, `apps/wallet/src/widgets/pns/NamesMain.tsx:166`
- expected: both are section headings in sentence case at the same size ("Find a name", "Duration")
- change: `apps/wallet/src/widgets/pns/NamesMain.tsx`
- proof: render `names` at 390

### DISC-51
- severity: polish
- where: phone and desktop, Names Register signed out or on another network
- what: the same message appears twice: the button reads "Sign in to register" and the footnote under it says "Sign in to register a name."
- evidence: `apps/wallet/src/widgets/pns/NamesMain.tsx:64-72`, `apps/wallet/src/widgets/pns/NamesMain.tsx:88-92`
- expected: the disabled button alone says what is missing. The footnote is removed
- change: `apps/wallet/src/widgets/pns/NamesMain.tsx`
- proof: render `names` with no account

### DISC-52
- severity: polish
- where: phone and desktop, Names Register button when the search failed; Discover search name result
- what: the disabled main button reads "Search failed", which does not say what is missing or what to do
- evidence: `apps/wallet/src/widgets/pns/NamesMain.tsx:66`; `apps/wallet/src/widgets/discover/DiscoverSearch.tsx:86-113`
- expected: the button reads "Name service unavailable", and the Discover result reads "Name service unavailable" with "Try again"
- change: `apps/wallet/src/widgets/pns/NamesMain.tsx`, `apps/wallet/src/widgets/discover/DiscoverSearch.tsx`
- proof: render `names search` with the availability read failing

### DISC-53
- severity: polish
- where: phone and desktop, registration error state
- what: "Registration failed" is shown twice, once as the page heading and once as the error box title
- evidence: `apps/wallet/src/widgets/pns/NamesProgress.tsx:196-197`
- expected: the heading "Registration failed" stays, and the box carries only the plain reason (no title)
- change: `apps/wallet/src/widgets/pns/NamesProgress.tsx`
- proof: render the progress error state

### DISC-54
- severity: polish
- where: phone and desktop, name detail facts
- what: "Registered" is a numeric date (6/1/2026) and "Expires" is a terse duration ("4y 181d")
- evidence: `apps/wallet/src/widgets/pns/NameDetail.tsx:123`, `apps/wallet/src/widgets/pns/NameDetail.tsx:125`
- expected: both show a medium date ("1 Jun 2026"). "Expires" adds the relative time in secondary text ("1 Jun 2031 · in 4 years")
- change: `apps/wallet/src/widgets/pns/NameDetail.tsx`
- proof: render `d-pns-name` at 1280

### DISC-55
- severity: polish
- where: desktop, name detail
- what: the 64 avatar sits alone on its own row under the page heading, wasting a 96 row
- evidence: `apps/wallet/src/widgets/pns/NameDetail.tsx:192-201`
- expected: on desktop the avatar is 40 and sits on the heading row before the name, with the "Primary" badge after the name. The phone keeps its centred layout
- change: `apps/wallet/src/widgets/pns/NameDetail.tsx`
- proof: render `d-pns-name` at 1280

### DISC-56
- severity: polish
- where: phone and desktop, Discover app list, "Web data" app
- what: the subtitle "Fetch, search and 402 draws" is internal jargon
- evidence: `apps/wallet/src/widgets/discover/discoverApps.ts`
- expected: "Search the web and pay per request"
- change: `apps/wallet/src/widgets/discover/discoverApps.ts`
- proof: render `discover`

### DISC-57
- severity: polish
- where: phone and desktop light, Discover app rows and cards, explorer app icon
- what: the explorer app artwork is white on the light control fill and almost invisible
- evidence: `apps/wallet/src/widgets/discover/RankedTokenList.tsx:373-393` (`AppIcon` on `bg-pax-control`)
- expected: app icons sit on a fill that contrasts with their art in both themes (the brand's dark tile for white art), with at least 3:1 contrast
- change: `apps/wallet/src/widgets/discover/RankedTokenList.tsx`
- proof: render `discover` and `d-discover search` in light

### DISC-58
- severity: polish
- where: phone, Token rankings
- what: the phone list has no column header, so the user cannot tell what the right-hand figures are (price or market cap)
- evidence: `apps/wallet/src/widgets/discover/DiscoverTokensPage.tsx`
- expected: a 32 header row above the list: "#  Token" on the left and the active sort's name ("Price" / "24h change") on the right, in footnote secondary text
- change: `apps/wallet/src/widgets/discover/DiscoverTokensPage.tsx`
- proof: render `discover tokens` at 390

### DISC-59
- severity: polish
- where: phone, Discover search
- what: recent searches are kept only in memory and are gone after a reload
- evidence: `apps/wallet/src/widgets/discover/DiscoverSearch.tsx` (recents held in a module variable)
- expected: recent searches (up to 5) are stored on the device and survive a reload, and "Clear" removes them
- change: `apps/wallet/src/widgets/discover/DiscoverSearch.tsx`
- proof: a case that adds a recent, re-imports, and expects it listed

### DISC-60
- severity: polish
- where: desktop, contacts forms in Settings
- what: the contacts module exports the desktop forms of its pages, but Settings ignores the export and keeps its own copy of the same table, so the two can drift
- evidence: `apps/wallet/src/widgets/contacts/shell-route.tsx:25-28`; `apps/wallet/src/widgets/settings/shell-route.tsx:18-22`
- expected: Settings spreads `contactsDesktopPages` from the contacts module, and its local copy is removed
- change: `apps/wallet/src/widgets/settings/shell-route.tsx`
- proof: render `d-contacts` add and edit at 1280 as 420 dialogs

## Proposed tasks

### T1 — Discover token list: categories, sorts, states
- defects: DISC-1, DISC-17 (the `AppTarget` half), DISC-27, DISC-28, DISC-29, DISC-57, DISC-58
- paths: `apps/wallet/src/lib/discover/list.ts`, `apps/wallet/src/widgets/discover/discoverRows.ts`, `apps/wallet/src/widgets/discover/discoverTokens.ts`, `apps/wallet/src/widgets/discover/DiscoverTokensPage.tsx`, `apps/wallet/src/widgets/discover/RankedTokenList.tsx`
- render views: shell-discover, shell-d-discover

### T2 — Discover root, search, apps and carousel
- defects: DISC-2, DISC-3, DISC-16, DISC-17 (the `discoverApps.ts` half), DISC-18, DISC-24, DISC-25, DISC-26, DISC-46, DISC-56, DISC-59, plus the Discover half of DISC-31 and DISC-52
- paths: `apps/wallet/src/widgets/discover/DiscoverWidget.tsx`, `apps/wallet/src/widgets/discover/DiscoverParts.tsx`, `apps/wallet/src/widgets/discover/DiscoverCarousel.tsx`, `apps/wallet/src/widgets/discover/DiscoverSearch.tsx`, `apps/wallet/src/widgets/discover/discoverApps.ts`
- render views: shell-discover, shell-d-discover

### T3 — Row group layout
- defects: DISC-5, DISC-30
- paths: `apps/wallet/src/widgets/discover/RowGroup.tsx`
- render views: shell-discover, shell-names, shell-d-names, shell-contacts

### T4 — Names flow: errors, progress, register and detail
- defects: DISC-4, DISC-7, DISC-8, DISC-9, DISC-10, DISC-11, DISC-14, DISC-15, DISC-23, DISC-36, DISC-37, DISC-38, DISC-50, DISC-51, DISC-53, DISC-54, DISC-55, plus the Names half of DISC-31 and DISC-52
- paths: `apps/wallet/src/widgets/pns/` (every file except `NamesSheets.tsx`)
- render views: shell-names, shell-d-names

### T4b — Names sheets and dialogs
- defects: DISC-12, DISC-13, DISC-19, DISC-32, DISC-33, DISC-34, DISC-35
- paths: `apps/wallet/src/widgets/pns/NamesSheets.tsx`
- render views: shell-names, shell-d-names

### T5 — Contacts form and list
- defects: DISC-20, DISC-21, DISC-22, DISC-43, DISC-44, DISC-45, DISC-47, DISC-48, DISC-49
- paths: `apps/wallet/src/widgets/contacts/` (all files), `apps/wallet/src/lib/contacts.ts`, `apps/wallet/src/lib/locale/messages.ts`
- render views: shell-contacts, shell-d-contacts

### for shell
- defects: DISC-39, DISC-40
- paths: `apps/wallet/src/components/nav/ShellHeader.tsx`
- render views: shell-discover, shell-names

### for kit
- defects: DISC-41, DISC-42
- paths: `apps/wallet/src/components/ui/EmptyState.tsx`, `apps/wallet/src/components/ui/media.tsx`
- render views: shell-contacts, shell-discover, shell-d-discover

### for settings
- defects: DISC-60
- paths: `apps/wallet/src/widgets/settings/shell-route.tsx`
- render views: shell-d-contacts

### for render data
- defects: DISC-6
- paths: `tools/ui-check/surfaces/wallet.json`, `tools/ui-check/surfaces/wallet/`
- render views: shell-d-names

Note on overlaps: DISC-17 is split as written above (T1 changes `RankedTokenList.tsx`, T2 changes `discoverApps.ts`). DISC-31 and DISC-52 are split the same way between T2 (`DiscoverSearch.tsx`) and T4 (`widgets/pns`).
