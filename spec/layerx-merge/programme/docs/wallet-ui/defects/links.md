# Wallet interface: open defects of links and navigation targets

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

### LINKS-1
- severity: broken
- where: phone and desktop, onboarding Welcome, signed out
- what: the "Privacy policy" footnote link opens the site root privacy address, outside the wallet's base path, and gives a not-found page
- evidence: `apps/wallet/src/components/onboarding/Welcome.tsx:71` (plain anchor from `apps/wallet/src/components/ui/controls.tsx:690`, which does not add the base path)
- expected: the link opens `/wallet/privacy/` (the same target as the desktop footer link), in the same tab, with a way back to the wallet
- change: `apps/wallet/src/components/onboarding/Welcome.tsx`
- proof: a case that renders Welcome and asserts the privacy anchor's `href` is `/wallet/privacy/`; render onboarding Welcome at phone 390 and desktop 1280

### LINKS-2
- severity: broken
- where: desktop, command palette, Settings group
- what: the palette entries "Change PIN", "Recovery phrase" and "Private key" open the Settings root, not the page they name
- evidence: `apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx:72`, `:75`, `:76` (pages `security/pin`, `security/phrase`, `security/key` are not registered; the registered pages are `security/change-pin`, `security/recovery-phrase`, `security/private-key`; unknown pages are dropped silently)
- expected: each entry opens its own page: `security/change-pin`, `security/recovery-phrase` (or `security/private-key` for a key-only wallet)
- change: `apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx`
- proof: a case that runs each Settings palette item and asserts the resulting route's `page` is a registered settings page; a case that fails for any palette page not in the settings page table

### LINKS-3
- severity: broken
- where: phone and desktop, Settings search, on-device wallet
- what: searching "PIN", "recovery phrase", "seed", "private key" or "export" finds nothing; the three entries are filtered out because their pages do not exist
- evidence: `apps/wallet/src/widgets/settings/settingsIndex.ts:48`, `:52`, `:53` (slugs `security/pin`, `security/phrase`, `security/key`), filtered at `apps/wallet/src/widgets/settings/settingsIndex.ts:90`
- expected: the entries use slugs `security/change-pin`, `security/recovery-phrase`, `security/private-key` and open those pages
- change: `apps/wallet/src/widgets/settings/settingsIndex.ts`
- proof: a case asserting every index entry's slug passes `hasPage` with the real settings page table; render Settings search with the query "seed" on phone 390 and desktop 1280

### LINKS-4
- severity: broken
- where: phone and desktop, token detail, About section, tokens with social links
- what: the Website, X and Telegram chips look like links but do nothing for any address outside a fixed six-origin list (any project website, any `http:` address, the older social domains); they render as disabled chips with no explanation
- evidence: `apps/wallet/src/widgets/tokenDetail/SocialLinks.tsx:27`, `:29`; list at `apps/wallet/src/lib/security/navigation.ts` (`EXTERNAL_NAVIGATION_ORIGINS`)
- expected: any `https:` project address opens in a new context with `noopener,noreferrer`; non-`https:` or malformed addresses are not shown at all (no dead chip)
- change: `apps/wallet/src/lib/security/navigation.ts`, `apps/wallet/src/widgets/tokenDetail/SocialLinks.tsx`
- proof: cases for an `https:` project site (opens), an `http:` site (chip hidden), a `javascript:` value (chip hidden); render token detail About with three links on phone 390 and desktop 1280

### LINKS-5
- severity: broken
- where: phone and desktop, Names, name detail, owned name
- what: the "Website" button does nothing: the name's website origin is never in the allowed external list, so the open call refuses silently
- evidence: `apps/wallet/src/widgets/pns/NameDetail.tsx:135`, address built at `apps/wallet/src/lib/pns.ts:348`
- expected: the button opens the name's website in a new context; when the address cannot be built (shell domain not configured) the button is not shown
- change: `apps/wallet/src/lib/security/navigation.ts`, `apps/wallet/src/widgets/pns/NameDetail.tsx`
- proof: a case asserting `openExternalUrl(websiteUrl('alice'))` calls `window.open` when the shell domain is set and the button is absent when it is not; render name detail on phone 390

### LINKS-19
- severity: broken
- where: phone and desktop, every in-wallet "View on explorer" control (transaction detail, swap result, token header, Names, Discover token rows and section headers, Discover explorer app, account details, surface transaction rows)
- what: the explorer opens at the wallet's own host under `/explorer/...` (for example `/explorer/token/<address>/` and `/explorer/`), which the wallet host does not serve: the new tab shows a not-found page. Only the desktop footer and the send result reach the explorer, because they use the configured explorer base
- evidence: `apps/wallet/src/lib/security/navigation.ts:32` (address built on `window.location.origin`); callers `apps/wallet/src/widgets/discover/DiscoverWidget.tsx:77`, `:239`, `:401`, `apps/wallet/src/widgets/shell/useViewAdapters.ts:29`, `apps/wallet/src/widgets/txDetail/shell-route.tsx:30`, `apps/wallet/src/widgets/swap/SwapResult.tsx:141`; plain anchor `apps/wallet/src/surfaces/Surface.tsx:340`; working form `apps/wallet/src/components/nav/DesktopFooter.tsx:62`, `apps/wallet/src/components/TransferSuccess.tsx:245`
- expected: one helper builds every explorer address from the configured explorer base (chain-aware, see LINKS-14) and opens it in a new context with `noopener,noreferrer`; no explorer address is ever built on the wallet's own origin
- change: `apps/wallet/src/lib/security/navigation.ts`, `apps/wallet/src/components/nav/DesktopFooter.tsx`, `apps/wallet/src/components/TransferSuccess.tsx`, `apps/wallet/src/surfaces/Surface.tsx`
- proof: a case asserting `openExplorerPath('/token/0x…')` opens an address whose origin is the configured explorer base, not the window origin; a case asserting the footer, send result and tx-detail produce the same explorer address for the same transaction

### LINKS-33
- severity: broken
- where: phone and desktop, signed in with notifications on, every campaign check
- what: the wallet polls a campaign announcement address that has no route; each poll answers not-found and throws, so campaign announcements never arrive
- evidence: `apps/wallet/src/lib/notification-delivery.ts:264`; no route under `apps/wallet/src/app/api/notifications/`
- expected: the poll targets an existing route (add `apps/wallet/src/app/api/notifications/campaign/route.ts` answering 204 when none is active and the announcement otherwise), with the trailing slash; until such a route exists the poll is not made
- change: `apps/wallet/src/lib/notification-delivery.ts`, `apps/wallet/src/app/api/notifications/campaign/route.ts`
- proof: a case for the route (204 with no campaign, 200 with the announcement shape `parseCampaignAnnouncement` accepts); a case asserting the client requests `/wallet/api/notifications/campaign/`

### LINKS-36
- severity: broken
- where: phone and desktop, browsers that opened an earlier wallet release
- what: browsers still request a removed third-party push script and two banner images at the site root, without the `/wallet` base path; no source on the current code builds these addresses, so an earlier release's page or worker is still in control on those browsers and the current code never retires it
- evidence: current registration only at `apps/wallet/src/pwa/register.ts:41` (scope `/wallet/`), with no removal of other registrations; the script is banned by `apps/wallet/src/pwa/policy.test.ts:10`; the banners now carry the base path at `apps/wallet/src/widgets/discover/discoverApps.ts:81`, `:82`
- expected: on start the wallet removes every service-worker registration whose scope is not `/wallet/`, and the root addresses of the removed script answer with a script that unregisters itself (a base-path-free rewrite in `apps/wallet/next.config.mjs`) instead of not-found
- change: `apps/wallet/src/pwa/register.ts`, `apps/wallet/next.config.mjs`
- proof: a case asserting `registerServiceWorker` unregisters a registration with scope `/` and keeps `/wallet/`

### LINKS-6
- severity: wrong-flow
- where: phone, any page outside the shell (surfaces, unified account, account history and plan), opened cold
- what: the header back arrow always goes to the wallet home, never to the account page or the surface list, because the fallback target is computed from the full address path including the base path, which never matches the account and surface cases
- evidence: `apps/wallet/src/components/nav/ShellHeader.tsx:473` passes `window.location.pathname`; `apps/wallet/src/components/nav/ShellHeader.tsx:80` expects a path without the base path; `:83` returns `/wallet/account` without the trailing slash (an extra redirect)
- expected: back from `/wallet/account/history/` goes to `/wallet/account/`; back from a surface goes to its parent; the fallback strips the base path first and every target ends with `/`
- change: `apps/wallet/src/components/nav/ShellHeader.tsx`
- proof: cases for `fallbackBackTarget` fed `/wallet/account/history/`, `/wallet/surfaces/bridge/`, `/wallet/privacy/`; render account history opened cold on phone 390 and press back

### LINKS-7
- severity: wrong-flow
- where: phone and desktop, swap result, not-enough-PAX-for-fees state
- what: the "Get PAX" button opens the explorer home page, which gives the user no way to get PAX
- evidence: `apps/wallet/src/widgets/swap/SwapResult.tsx:190`
- expected: "Get PAX" opens Receive with PAX preselected (or the swap form with PAX as the target token); it never leaves the wallet
- change: `apps/wallet/src/widgets/swap/SwapResult.tsx`
- proof: a case pressing "Get PAX" and asserting the route becomes `receive`; render the fees state on phone 390 and desktop 1280

### LINKS-8
- severity: wrong-flow
- where: phone and desktop, token detail, action band
- what: "Swap" opens the swap form without the token the user was looking at; the user must pick it again
- evidence: `apps/wallet/src/widgets/tokenDetail/TokenActions.tsx:51`; the swap route takes no token argument in `apps/wallet/src/domains/shell/index.ts` (`ROUTE_PARAMS`)
- expected: Swap from a token's page opens the swap form with that token as the "from" token, and the token survives a reload of the address
- change: `apps/wallet/src/widgets/tokenDetail/TokenActions.tsx`, `apps/wallet/src/domains/shell/index.ts`, `apps/wallet/src/widgets/swap/shell-route.tsx`
- proof: a case pressing Swap on token detail and asserting the serialized route carries the token; render swap opened from a token on phone 390

### LINKS-9
- severity: wrong-flow
- where: phone and desktop (installed app), push notification "Transaction received" and the nudge notification
- what: tapping the notification opens the wallet home, not the transaction, although the transaction hash is known when the notification is built
- evidence: `apps/wallet/src/server/push-service.ts:284`, `:300` (`url: '/'`); the in-page notification does the same at `apps/wallet/src/lib/notification-delivery.ts:258`
- expected: "Transaction received" opens `/wallet/?screen=tx-detail&hash=<hash>`; the nudge opens the view it talks about
- change: `apps/wallet/src/server/push-service.ts`, `apps/wallet/src/lib/notification-delivery.ts`
- proof: a case asserting the payload's `url` for a received transfer serializes to the tx-detail route with its hash

### LINKS-10
- severity: wrong-flow
- where: phone and desktop (installed app), any notification whose target is not the wallet root
- what: the service worker replaces every target other than `/wallet/` (surfaces, account, privacy, any campaign page) with `/wallet/`, so campaign links land on the home view
- evidence: `apps/wallet/src/pwa/sw.ts:116`; campaigns accept any same-origin path at `apps/wallet/src/server/push-service.ts:348`
- expected: the service worker accepts any same-origin path under `/wallet/` (and its query); the server refuses campaign targets outside `/wallet/` when the campaign is created, not silently at tap time
- change: `apps/wallet/src/pwa/sw.ts`, `apps/wallet/src/server/push-service.ts`
- proof: cases for `notificationTarget` with `/wallet/surfaces/bridge/`, `/wallet/?screen=tx-detail&hash=…`, an external origin (refused)

### LINKS-11
- severity: wrong-flow
- where: phone and desktop, sign-in callback
- what: after sign-in the wallet always opens the home view; an address the user opened before signing in (a token, a send with recipient, a surface) is lost
- evidence: `apps/wallet/src/app/auth/callback/CallbackClient.tsx:36`, `:43`
- expected: the address the user started from is stored before the sign-in redirect and restored after it (only same-origin addresses under `/wallet/`); home only when there was none
- change: `apps/wallet/src/app/auth/callback/CallbackClient.tsx`
- proof: a case starting sign-in from `/wallet/?screen=send&to=…` and asserting the callback replaces to that address

### LINKS-12
- severity: wrong-flow
- where: phone and desktop, transaction detail sheet, transferred-token row
- what: tapping the token closes the sheet and then pushes token detail; the close goes back in history asynchronously after the push, so the token page can be popped again or the history entries end up out of order (back then lands on the wrong view)
- evidence: `apps/wallet/src/widgets/txDetail/shell-route.tsx:93`, `:94`
- expected: one navigation that replaces the sheet with the token detail page (a single `replace`/`navigate`), and Back from token detail returns to the view under the sheet
- change: `apps/wallet/src/widgets/txDetail/shell-route.tsx`, `apps/wallet/src/widgets/shell/ShellProvider.tsx`
- proof: a case that opens tx-detail over portfolio, taps the token, waits for history to settle, and asserts the route is token-detail and one Back returns to portfolio

### LINKS-13
- severity: wrong-flow
- where: desktop, accounts popover, Send / Receive actions
- what: the same close-then-navigate sequence as LINKS-12: the popover's close goes back in history after the action's navigation, so the action view can be undone or the back stack is wrong
- evidence: `apps/wallet/src/widgets/accounts/AccountsSheet.tsx:123`, `:124`
- expected: the action opens with one navigation; Back returns to the view under the popover
- change: `apps/wallet/src/widgets/accounts/AccountsSheet.tsx`
- proof: a case as in LINKS-12 for the desktop accounts popover action

### LINKS-14
- severity: wrong-flow
- where: phone and desktop, transaction detail and swap result, virtual-chain transactions
- what: "View on explorer" opens the main-chain explorer path for every transaction; a transaction on a virtual chain is not found there
- evidence: `apps/wallet/src/widgets/txDetail/shell-route.tsx:30`, `apps/wallet/src/widgets/swap/SwapResult.tsx:141`; the chain-aware explorer address exists in `apps/wallet/src/lib/networks.ts` and is used by the send result at `apps/wallet/src/components/TransferSuccess.tsx:245`
- expected: every explorer link for a transaction, address or token goes through one helper that takes the chain and builds the chain's explorer address
- change: `apps/wallet/src/lib/security/navigation.ts`, `apps/wallet/src/widgets/shell/ShellProvider.tsx`, `apps/wallet/src/widgets/txDetail/shell-route.tsx`
- proof: a case asserting the explorer address for a virtual-chain transaction contains the chain's explorer path; render tx-detail for a virtual-chain transfer

### LINKS-15
- severity: wrong-flow
- where: phone and desktop, token detail opened from portfolio, palette or activity, reload or shared address
- what: a token whose symbol has a space, a non-ASCII character or more than 20 characters (or an empty contract id) opens fine, but its address cannot be parsed back: reload or a shared link lands on the home view
- evidence: `apps/wallet/src/widgets/shell/useViewAdapters.ts:18`, `apps/wallet/src/widgets/portfolio/palette.ts:22`; symbol rule at `apps/wallet/src/domains/shell/index.ts:201`, failure at `apps/wallet/src/domains/shell/index.ts:336`
- expected: the route carries the contract address only (symbol optional and dropped when it fails the rule), and every pushed route round-trips through serialize then parse unchanged
- change: `apps/wallet/src/domains/shell/index.ts`, `apps/wallet/src/widgets/shell/navigator.ts`
- proof: a property case: for every route the navigator pushes, `parse(serialize(route))` equals the route; a case with symbol "Wrapped PAX 2"

### LINKS-16
- severity: wrong-flow
- where: phone and desktop, Settings search, on-device wallet
- what: the results "Passkey" and "Remove wallet" open Security but highlight nothing, because the Security page has no row with those row ids
- evidence: `apps/wallet/src/widgets/settings/settingsIndex.ts:50`, `:54`; no matching `data-settings-row` in `apps/wallet/src/widgets/security/SecurityPage.tsx`
- expected: each search result with a `row` scrolls to and highlights an existing row; entries whose row does not exist are removed
- change: `apps/wallet/src/widgets/settings/settingsIndex.ts`
- proof: a case asserting every `row` in the index has a matching row marker on its page

### LINKS-17
- severity: wrong-flow
- where: phone and desktop, Settings search, developer mode off
- what: "Transaction fee" and "Custom nonce" are offered by search, but their rows exist only with developer mode on; the result opens Advanced and highlights nothing
- evidence: `apps/wallet/src/widgets/settings/settingsIndex.ts:61`, `:62`; rows gated at `apps/wallet/src/widgets/settings/pages/AdvancedPage.tsx:117`, `:158`
- expected: the two entries are offered only while developer mode is on
- change: `apps/wallet/src/widgets/settings/settingsIndex.ts`
- proof: a case searching "nonce" with developer mode off (no result) and on (one result)

### LINKS-18
- severity: wrong-flow
- where: phone and desktop, home action band
- what: the "Bridge" action only shows a "coming soon" toast, while a working Bridge page exists in the wallet
- evidence: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx:64`; the Bridge page is `apps/wallet/src/surfaces/routes.ts:17`
- expected: Bridge opens `/wallet/surfaces/bridge/` (the same target as Discover and the desktop palette)
- change: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx`
- proof: a case pressing Bridge and asserting the page navigation target; render home on phone 390

### LINKS-34
- severity: wrong-flow
- where: phone and desktop, Settings → Notifications (turn on, turn off) and the background subscription renewal
- what: the subscribe, renew and unsubscribe writes go to `/wallet/api/push/subscribe` without the trailing slash; the site answers each write with a permanent redirect and the write succeeds only because the browser repeats it; any client, proxy or worker that does not repeat a redirected write loses the subscription
- evidence: `apps/wallet/src/lib/push.ts:295`, `:411`; `apps/wallet/src/pwa/push-renewal.ts:97`
- expected: every write targets `/wallet/api/push/subscribe/` directly and gets 200 with no redirect
- change: `apps/wallet/src/lib/push.ts`, `apps/wallet/src/pwa/push-renewal.ts`
- proof: cases asserting the request address of subscribe, renew and unsubscribe ends with `/subscribe/`

### LINKS-35
- severity: inconsistent
- where: phone and desktop, every view that reads prices, charts, token icons, media, rates, names or indexer data
- what: the read addresses are written without the trailing slash, so every read first gets a permanent redirect and then the answer (two round trips per read, and a redirect for every token icon on every list)
- evidence: `apps/wallet/src/lib/api.ts:282`, `:283`, `:284`, `:562`, `:635`, `:676`, `:790`, `:830`; `apps/wallet/src/lib/market/price.ts:38`; `apps/wallet/src/lib/token-icons/icons.ts:47`; `apps/wallet/src/lib/security/media-policy.ts:30`; `apps/wallet/src/lib/currency.ts:17`; `apps/wallet/src/lib/pns.ts:58`; `apps/wallet/src/lib/constants.ts:13`, `:20`, `:21`, `:23`, `:24`; `apps/wallet/src/lib/swap/network.ts:6`
- expected: every hand-built address under `/wallet/api/` ends its path with `/` before the query (one shared helper builds them)
- change: `apps/wallet/src/lib/api.ts`, `apps/wallet/src/lib/market/price.ts`, `apps/wallet/src/lib/token-icons/icons.ts`, `apps/wallet/src/lib/security/media-policy.ts`, `apps/wallet/src/lib/currency.ts`, `apps/wallet/src/lib/pns.ts`, `apps/wallet/src/lib/constants.ts`, `apps/wallet/src/lib/swap/network.ts`
- proof: a case scanning the built addresses of these modules and asserting each `/wallet/api/` path ends with `/`

### LINKS-20
- severity: inconsistent
- where: phone and desktop, Discover
- what: Discover shows two "Launchpad" entries with the same description "Launch and trade tokens" that go to different places (one an in-wallet page, one an external site)
- evidence: `apps/wallet/src/surfaces/routes.ts:22`, `apps/wallet/src/widgets/discover/discoverApps.ts:30`
- expected: one Launchpad entry; if both targets stay, distinct names and descriptions that say which one opens outside the wallet
- change: `apps/wallet/src/widgets/discover/discoverApps.ts`
- proof: render Discover on phone 390 and desktop 1280 and look at the app list

### LINKS-21
- severity: inconsistent
- where: phone and desktop, surface chips, Discover surface tiles
- what: in-wallet page links are written without the trailing slash (`/surfaces/<id>`) while the site requires one, so each click goes through a redirect; the palette writes the same targets with the slash
- evidence: `apps/wallet/src/surfaces/routes.ts:13`, `:17`; chips at `apps/wallet/src/surfaces/SurfacePage.tsx:164`; palette at `apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx:138`
- expected: every in-wallet page address ends with `/`
- change: `apps/wallet/src/surfaces/routes.ts`
- proof: a case asserting every surface `href` ends with `/`

### LINKS-22
- severity: inconsistent
- where: phone and desktop, account details, "Unified account" row
- what: the row does a full page load of an address without the trailing slash (a redirect, then a cold start), unlike every other page link, which navigates within the app
- evidence: `apps/wallet/src/widgets/accounts/AccountDetails.tsx:14`, `:128`
- expected: the row opens `/account/` through the shell's page navigation (`openPage`) with the trailing slash
- change: `apps/wallet/src/widgets/accounts/AccountDetails.tsx`
- proof: a case asserting the row calls `openPage('/account/')`

### LINKS-23
- severity: inconsistent
- where: phone, Settings → About; desktop footer
- what: the phone has no way to reach the privacy policy from inside the wallet (only the desktop footer has the link, and the onboarding link is broken, LINKS-1); About has no privacy, terms or support link
- evidence: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx:64`; the only working link is `apps/wallet/src/components/nav/DesktopFooter.tsx`
- expected: About shows a "Privacy policy" row opening `/wallet/privacy/` on both interfaces
- change: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx`
- proof: render Settings → About on phone 390 and desktop 1280

### LINKS-24
- severity: inconsistent
- where: phone and desktop, Settings → About versus desktop footer
- what: About shows a fixed version text "v0.1.0" while the footer shows the package version; the two can differ
- evidence: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx:12`; `apps/wallet/src/components/nav/DesktopFooter.tsx:20`
- expected: both read the one package version
- change: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx`
- proof: a case asserting About renders the package version

### LINKS-25
- severity: inconsistent
- where: phone and desktop, Discover app tiles for in-wallet pages
- what: surface tiles navigate with a direct link, bypassing the shell's page navigation, so an unsaved form or a pending hold in the shell is not asked about; the same app from the palette goes through the shell
- evidence: `apps/wallet/src/widgets/discover/RankedTokenList.tsx:411`; the shell path at `apps/wallet/src/widgets/discover/DiscoverParts.tsx:30`, whose comment at `:13` says surfaces never reach it
- expected: every in-wallet page navigation from a shell view goes through `openPage`
- change: `apps/wallet/src/widgets/discover/RankedTokenList.tsx`, `apps/wallet/src/widgets/discover/DiscoverParts.tsx`
- proof: a case clicking a surface tile and asserting `openPage` is called

### LINKS-26
- severity: inconsistent
- where: desktop, header brand mark, any shell view
- what: clicking the brand reloads the whole document instead of switching to the home tab (the app restarts, the lock and data reload)
- evidence: `apps/wallet/src/components/nav/DesktopHeader.tsx:55`
- expected: inside the shell the brand switches to the portfolio tab; outside the shell it links to `/wallet/`
- change: `apps/wallet/src/components/nav/DesktopHeader.tsx`
- proof: a case clicking the brand inside the shell and asserting no document navigation

### LINKS-27
- severity: inconsistent
- where: phone and desktop, Discover section headers
- what: the "Open explorer" header action label is fixed English while every other label is translated
- evidence: `apps/wallet/src/widgets/discover/DiscoverWidget.tsx:239`, `:401`
- expected: the label comes from the locale catalogue (the same "View on explorer" wording used elsewhere)
- change: `apps/wallet/src/widgets/discover/DiscoverWidget.tsx`
- proof: render Discover in a non-English locale

### LINKS-28
- severity: polish
- where: code, shell
- what: the shell listens for deep-link events and a `web+paxeer:` protocol that nothing sends or registers; the manifest declares no protocol handler and no shortcuts
- evidence: `apps/wallet/src/widgets/shell/ShellProvider.tsx:61`, `:461`
- expected: either remove the dead branches or register the protocol handler and dispatch the events; no handler without a sender
- change: `apps/wallet/src/widgets/shell/ShellProvider.tsx`
- proof: a case for whichever path stays

### LINKS-29
- severity: polish
- where: code, swap
- what: a second swap success component is not used anywhere
- evidence: `apps/wallet/src/components/SwapSuccess.tsx:1`
- expected: the unused component is removed
- change: `apps/wallet/src/components/SwapSuccess.tsx`
- proof: typecheck passes with the file removed

### LINKS-30
- severity: polish
- where: code, external links
- what: the external and explorer open helpers report failure every time, because a window opened with `noopener` always returns no handle; callers cannot tell a refused address from an opened one
- evidence: `apps/wallet/src/lib/security/navigation.ts:24`, `:26`, `:38`, `:40`
- expected: the helpers return whether the address passed validation and `window.open` was called
- change: `apps/wallet/src/lib/security/navigation.ts`
- proof: a case asserting `true` for an allowed address and `false` for a refused one

### LINKS-31
- severity: polish
- where: code, settings route
- what: the contacts desktop pages are declared a second time inside the settings route, so a contacts page change must be made twice
- evidence: `apps/wallet/src/widgets/settings/shell-route.tsx:19`, `:132`
- expected: the settings route imports the contacts page table from the contacts directory
- change: `apps/wallet/src/widgets/settings/shell-route.tsx`
- proof: a case asserting every contacts page is registered once

### LINKS-32
- severity: polish
- where: code, Discover
- what: the app-open handler's comment says in-wallet pages never reach it, while it has a branch for them (see LINKS-25)
- evidence: `apps/wallet/src/widgets/discover/DiscoverParts.tsx:13`, `:30`
- expected: the comment states the real path
- change: `apps/wallet/src/widgets/discover/DiscoverParts.tsx`
- proof: none beyond review

### LINKS-37
- severity: polish
- where: phone and desktop, any document the browser opens without the wallet's icon link (an API answer, an image, a redirect)
- what: the browser asks for `/favicon.ico` at the site root and gets not-found; the wallet's icon exists only under the base path
- evidence: `apps/wallet/src/pwa/manifest.ts:45` (`/wallet/icons/app/favicon-32.png`); no root rewrite in `apps/wallet/next.config.mjs`
- expected: `/favicon.ico` at the root answers with the wallet icon (a base-path-free rewrite to the 32-pixel icon)
- change: `apps/wallet/next.config.mjs`
- proof: a configuration case asserting the rewrite list maps `/favicon.ico` with `basePath: false`

### LINKS-38
- severity: polish
- where: phone and desktop, every list with token logos: portfolio list and table, manage tokens, token detail and position, send token step, receive, swap form, chooser, review and chart, transactions, transaction detail, Discover ranked list
- what: a token whose icon request fails is requested again by every logo that mounts (each logo keeps its own failure memory), so one failing icon is fetched once per row, per view, per visit
- evidence: `apps/wallet/src/components/ui/identity.tsx:119` (failure state local to one logo); candidate built at `apps/wallet/src/lib/token-icons/icons.ts:47`
- expected: a failed icon address is remembered for the session in one shared store and not requested again; the monogram shows at once
- change: `apps/wallet/src/components/ui/identity.tsx`, `apps/wallet/src/lib/token-icons/icons.ts`
- proof: a case mounting two logos for one failing token and asserting one request

## Proposed tasks

1. **Onboarding privacy link** — LINKS-1 — paths: `apps/wallet/src/components/onboarding/Welcome.tsx` — renders: onboarding Welcome.
2. **Desktop palette targets** — LINKS-2 — paths: `apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx` — renders: desktop palette, Settings group.
3. **Settings search, About and route table** — LINKS-3, 16, 17, 23, 24, 31 — paths: `apps/wallet/src/widgets/settings/settingsIndex.ts`, `apps/wallet/src/widgets/settings/pages/AboutPage.tsx`, `apps/wallet/src/widgets/settings/shell-route.tsx` — renders: Settings search, Settings → About.
4. **Header back and brand** — LINKS-6, 26 — paths: `apps/wallet/src/components/nav/ShellHeader.tsx`, `apps/wallet/src/components/nav/DesktopHeader.tsx` — renders: account history cold (phone), any shell view (desktop).
5. **Swap result targets** — LINKS-7, 29 — paths: `apps/wallet/src/widgets/swap/SwapResult.tsx`, `apps/wallet/src/components/SwapSuccess.tsx` — renders: swap result fees state.
6. **Home Bridge action** — LINKS-18 — paths: `apps/wallet/src/widgets/portfolio/PortfolioWidget.tsx` — renders: home.
7. **Notification targets and push addresses** — LINKS-9, 10, 33, 34 — paths: `apps/wallet/src/server/push-service.ts`, `apps/wallet/src/pwa/sw.ts`, `apps/wallet/src/lib/notification-delivery.ts`, `apps/wallet/src/app/api/notifications/campaign/route.ts`, `apps/wallet/src/lib/push.ts`, `apps/wallet/src/pwa/push-renewal.ts` — renders: Settings → Notifications.
8. **Sign-in return address** — LINKS-11 — paths: `apps/wallet/src/app/auth/callback/CallbackClient.tsx` — renders: none (case).
9. **Accounts navigation** — LINKS-13, 22 — paths: `apps/wallet/src/widgets/accounts/AccountsSheet.tsx`, `apps/wallet/src/widgets/accounts/AccountDetails.tsx` — renders: desktop accounts popover, account details.
10. **Discover links** — LINKS-20, 25, 27, 32 — paths: `apps/wallet/src/widgets/discover/discoverApps.ts`, `apps/wallet/src/widgets/discover/RankedTokenList.tsx`, `apps/wallet/src/widgets/discover/DiscoverParts.tsx`, `apps/wallet/src/widgets/discover/DiscoverWidget.tsx` — renders: Discover.
11. **Surface page addresses** — LINKS-21 — paths: `apps/wallet/src/surfaces/routes.ts` — renders: any surface page.
12. **for lib/security (external and explorer links)** — LINKS-4, 5, 19, 30 — paths: `apps/wallet/src/lib/security/navigation.ts`, `apps/wallet/src/widgets/tokenDetail/SocialLinks.tsx`, `apps/wallet/src/widgets/pns/NameDetail.tsx`, `apps/wallet/src/components/nav/DesktopFooter.tsx`, `apps/wallet/src/components/TransferSuccess.tsx`, `apps/wallet/src/surfaces/Surface.tsx` — renders: token detail About, name detail, send result, desktop footer.
13. **for shell (route codec, sequencing, chain-aware explorer)** — LINKS-8, 12, 14, 15, 28 — paths: `apps/wallet/src/domains/shell/index.ts`, `apps/wallet/src/widgets/shell/navigator.ts`, `apps/wallet/src/widgets/shell/ShellProvider.tsx`, `apps/wallet/src/widgets/tokenDetail/TokenActions.tsx`, `apps/wallet/src/widgets/swap/shell-route.tsx`, `apps/wallet/src/widgets/txDetail/shell-route.tsx` — renders: swap opened from a token, tx-detail transfer row, tx-detail on a virtual chain. Run after task 12 lands (LINKS-14 uses the chain-aware explorer helper of task 12) or put the helper's chain argument in this task and leave task 12 to the base change only.
14. **for lib (read addresses and token logos)** — LINKS-35, 38 — paths: `apps/wallet/src/lib/api.ts`, `apps/wallet/src/lib/market/price.ts`, `apps/wallet/src/lib/token-icons/icons.ts`, `apps/wallet/src/lib/security/media-policy.ts`, `apps/wallet/src/lib/currency.ts`, `apps/wallet/src/lib/pns.ts`, `apps/wallet/src/lib/constants.ts`, `apps/wallet/src/lib/swap/network.ts`, `apps/wallet/src/components/ui/identity.tsx` — renders: portfolio list, swap chooser.
15. **for pwa (retire earlier releases, root icon)** — LINKS-36, 37 — paths: `apps/wallet/src/pwa/register.ts`, `apps/wallet/next.config.mjs` — renders: none (cases).
