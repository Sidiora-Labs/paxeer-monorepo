# Wallet phone interface — the shell, the Wallet tab and token detail

This file specifies the frame around every signed-in view of the wallet (the shell: header, tab bar, tab stacks,
page sheets, the status slot and the toasts), the shell's programming interface that every other view group is
written against, and the views of the Wallet tab: the Wallet tab root, the Manage tokens page sheet and the token
detail page. It is read together with `design-brief.md`, whose section numbers it cites (for example "token row
card, 6.9"); component names, colour roles, type styles and motion names are the brief's. Units are points
(1 pt = 1 CSS px); W is the column width (375 on the 375 x 812 frame); inset T is `env(safe-area-inset-top)` (44 at
812), inset B is `env(safe-area-inset-bottom)` (34 at 812). Repository paths are under `apps/wallet/src/` unless they
start with `tools/`. Kit components added for this wave are named by their kit name: `Toast` variant `destructive`,
`Button` text variant with status dot, `PinnedActions` tab-root variant, the header trailing-slot content shapes and
the masked-figures formatter.

## Addresses

| view | kind of surface | address | reached from | left by |
|---|---|---|---|---|
| Shell frame | frame around every signed-in view (header, tab bar, tab stacks, page-sheet host, overlay host, toast region) | every `?screen=` value of `## Shell interface` | a ready wallet after the gate | — (signing out returns to the gate) |
| Background status | status notice in the status slot (first block of the top surface) | none (no URL state) | `reportBackgroundFailure()` from anywhere | its dismiss button; the store is cleared |
| Toaster | toast | none | `toast()` / `useShell().toast()` from any view | 3000 ms auto-hide, swipe down, its action button |
| Wallet tab | tab root | bare URL or `?screen=portfolio` | Wallet tab item; bare URL; cold-link parent of `token-detail`, `send`, `receive`, `manage-tokens` | another tab; a push (token detail); a page sheet over it |
| Token row actions | bottom sheet (action sheet) | URL unchanged; overlay history entry (section 5.6) | long-press or `contextmenu` on a Wallet tab token row | drag, scrim tap, Escape, history back, a row action |
| Manage tokens | page sheet | `?screen=manage-tokens` (no params) | "Manage tokens" text button under the Wallet tab token list | X, drag down, history back, Escape |
| Token detail | pushed page in the current tab stack | `?screen=token-detail&token=<id>&symbol=<symbol>` | a token row tap (Wallet tab); a ranking row (Discover) | back chevron, edge swipe, history back, tab re-tap |
| Discard changes | action sheet over a dirty page sheet | URL unchanged; overlay `discard` | dismissing a sheet that called `setDirty(true)` | "Discard", "Keep editing", drag, scrim |

## Shell interface

The contract every other view task codes against. Module `widgets/shell/useShell.ts`; provider
`widgets/shell/ShellProvider.tsx`; pure reducer `widgets/shell/navigator.ts`; registration
`widgets/shell/registerShellRoute.ts`; route registry `widgets/shell/routeRegistry.tsx`; route names
`domains/shell/index.ts`. All functions of the interface keep a stable identity across renders.

### Navigator model

| container | holds | depth | history | rule |
|---|---|---|---|---|
| tab stack | one per tab: tab root + pushed pages | unlimited | push = `pushState`; tab switch = `replaceState` | every tab keeps its own stack while another tab shows |
| page sheet | sheet root + pushed sheet pages (`page` frames) | the sheet root plus at most 3 pushed page frames; the accounts host frame under Settings does not count | `pushState` per frame | a 3-segment `page` path opens one frame per segment up to the limit; deeper segments collapse into the last frame |
| page sheet over page sheet | a second page sheet opened from inside a sheet | max 2 sheets; a third `openSheet` replaces the top one | `pushState` | the first sheet scales to 0.94, its top moves to T, dimmed by `overlay.scrim` at 0.4 |
| overlay | bottom sheet, popover, dialog | 1 (+1 bottom sheet over a page sheet) | `pushState` with `state = {overlay: "<id>"}`; URL unchanged | `openOverlay(id)` returns its close (`history.back()`) |

- Pages kept mounted: the frame below the top frame stays mounted, `inert`, `aria-hidden="true"`, `visibility:
  hidden` after the push transition, so a pop restores its exact scrollTop. A page sheet never unmounts the page
  under it. `openSheet` while a pushed page is on top keeps that page under the sheet; closing the sheet returns to it.
- Scroll restoration (section 5.7): `history.scrollRestoration = 'manual'` at provider mount; each tab root's scrollTop
  is kept in a `Map<TabRoute, number>`, saved on switch and restored after the remounted root paints (two
  `requestAnimationFrame`s, clamped to the new scrollHeight); a pop restores the mounted frame; reload and deep link
  start at 0.
- History entry state: `{paxportRoute, paxportSession, paxportDepth, paxportLocation}`. `paxportLocation` is the
  whole serialised `ShellLocation`, so `popstate` restores the stacks exactly. `paxportDepth` counts in-session
  entries (0 on a cold load) and drives section 5.4 rule 1.
- `serializeRoute` writes only the top frame into the URL: the `?screen=` of the top sheet frame when a sheet is
  open, else of the top stack frame, plus its params and `page`.
- `switchTab` is a no-op while a sheet is open (the tab bar is covered); `pop()` from a tab root with depth 0 does
  nothing.
- Route guard recovery: `routeGuard(route, {custody: mode, unlocked, hasAccount})` returns a recovery that is applied
  with `replace(recovery)`, never as a pushed entry. `manage-tokens` recovers to `portfolio`.
- `parseRouteUrl` accepts `screen`, `token`, `symbol`, `hash`, `to` and `page`; unknown keys are dropped; duplicate
  keys are rejected. `page` must match `^[a-z0-9-]+(/[a-z0-9-]+){0,2}$` (`PAGE_RE`).

### Routes

| `?screen=` | kind | params | parent on a cold link (section 5.4) | tab bar | built by |
|---|---|---|---|---|---|
| (none) / `portfolio` | tab root | — | — | visible | this file |
| `swap` | tab root | — | — | visible | swap and activity views |
| `transactions` | tab root | — | — | visible | swap and activity views |
| `discover` | tab root | — | — | visible | discover, names and contacts views |
| `token-detail` | pushed page | `token` (required), `symbol` | `portfolio` | visible | this file |
| `pns` | pushed page | `page` (`register`, `name/<label>`) | `discover` | visible | discover, names and contacts views |
| `discover-tokens` | pushed page | — | `discover` | visible | discover, names and contacts views |
| `accounts` | page sheet | `page` | the tab under it, default `portfolio` | covered | settings and accounts views |
| `settings` | page-sheet frame inside the accounts sheet (host frame) | `page` | `accounts` sheet with Settings pushed | covered | settings and accounts views |
| `contacts` | legacy address: replaced on parse by `?screen=settings&page=contacts` (`replaceState`) | — | — | covered | discover, names and contacts views |
| `send` | page sheet | `token`, `to`, `page` | `portfolio` | covered | send and receive views |
| `receive` | page sheet | `page` | `portfolio` | covered | send and receive views |
| `tx-detail` | page sheet | `hash` (required) | `transactions` | covered | swap and activity views |
| `swap-review` | page sheet | `page` | `swap` | covered | swap and activity views |
| `manage-tokens` | page sheet | — | `portfolio` | covered | this file |

`SHELL_ROUTE_NAMES` holds every name above, including `accounts`, `swap-review`, `manage-tokens` and
`discover-tokens`. `ROUTE_KIND: Record<ShellRouteName, 'tab' | 'pushed' | 'sheet'>` and `ROUTE_PARENT` carry the kind
and parent columns. Pushed routes accept `page`; `ShellRoute` carries `page?: string` on sheet routes.

### Types and functions

```ts
type TabRoute = 'portfolio' | 'swap' | 'transactions' | 'discover';
type PushedRoute =
  | { screen: 'token-detail'; token: string; symbol?: string }
  | { screen: 'pns'; page?: string } | { screen: 'discover-tokens' };
type SheetRoute =
  | { screen: 'accounts' } | { screen: 'settings' }
  | { screen: 'send'; token?: string; to?: string } | { screen: 'receive' }
  | { screen: 'tx-detail'; hash: string } | { screen: 'swap-review' }
  | { screen: 'manage-tokens' };
// ShellRoute (domains/shell) = TabRoute statics | PushedRoute | SheetRoute, each optionally with page?: string

interface HeaderAction { icon: SvgIconName | ReactNode; label: string; onPress(): void; disabled?: boolean }
interface HeaderConfig {
  variant: 'root-account' | 'root-search' | 'pushed' | 'sheet-root' | 'sheet-pushed' | 'sheet-root-search';
  title?: string;                         // nav-title; ignored by root-account
  trailing?: HeaderAction[] | ReactNode;  // root: ≤ 2 actions (centres W−28, W−72) OR one node (a Chip 32 drawn /
                                          // 44 hit, right edge W−16, e.g. the Swap tab's chip); others: ≤ 1 action
                                          // (centre W−28). The tab root fills it.
  search?: { value: string; placeholder: string; onChange(v: string): void; onFocusChange?(f: boolean): void };
  onBack?(): boolean | void;              // return true = handled (e.g. leave an in-page step)
}
interface ToastInput {
  title: string; description?: string;
  variant?: 'default' | 'success' | 'destructive';
  icon?: SvgIconName;
  action?: { label: string; onPress(): void };
  duration?: number;                      // default 3000
}
interface ShellApi {
  location: ShellLocation;                // { tab, stack: ShellRoute[], sheets: SheetFrame[][], overlay: string | null }
  switchTab(tab: TabRoute): void;                         // replaceState
  push(route: PushedRoute): void;                         // pushState onto the current tab stack
  pop(): void;                                            // top sheet page → top sheet → pushed page; section 5.4
  replace(route: ShellRoute): void;                       // replaceState of the top frame (guard recovery, step change)
  popToRoot(): void;                                      // current tab
  openSheet(route: SheetRoute, opts?: { page?: string }): void;   // pushState; max 2 sheets, else replaces the top one
  pushSheetPage(page: string | SheetRoute): void;         // inside the top sheet; string = &page=<path>; the root plus at most 3 pushed frames
  closeSheet(opts?: { all?: boolean }): void;             // asks Discard / Keep editing when dirty
  setHeader(config: HeaderConfig): void;                  // for the calling frame; use the hook below
  setTabBarHidden(reason: string, hidden: boolean): void; // reasons are OR-ed; keyboard is a built-in reason
  setDirty(dirty: boolean): void;                         // for the calling sheet
  openOverlay(id: string): () => void;                    // pushState {overlay:id}; returns close (history.back)
  toast(input: ToastInput): { id: string; dismiss(): void };
  openExplorer(path: string): void;                       // openExplorerPath
  openTrade(pool: string): void;                          // opens the trade site for the pool in a new tab
}
interface ShellRouteDefinition {
  screen: ShellRouteName;                 // must also be in SHELL_ROUTE_NAMES (domains/shell)
  kind: 'tab' | 'pushed' | 'sheet';
  parent: TabRoute | ShellRouteName;      // cold-link parent (section 5.4)
  component: ComponentType<{ route: ShellRoute }>;
  pages?: Record<string, ComponentType<{ route: ShellRoute }>>;   // sheet pages keyed by `page` path
  dirtyAware?: boolean;                   // sheet may call setDirty
}
function registerShellRoute(def: ShellRouteDefinition): void;   // called at module load from the view group's own file
function useShell(): ShellApi;
function usePinnedArea(heightPt: number): void;   // PinnedActions calls it; the shell reserves bottom pad and toast offset
function useShellHeader(config: HeaderConfig, deps: unknown[]): void;   // calls setHeader for the frame it renders in
function useFrame(): { id: string; kind: 'tab-root' | 'pushed' | 'sheet-root' | 'sheet-page'; isTop: boolean;
                       scrollRef: RefObject<HTMLDivElement> };
```

### Route registration

- Each view group registers its own views with `registerShellRoute` in a file under its widget directory (for
  example `widgets/swap/routes.ts` registers `swap` as `tab` and `swap-review` as `sheet`, parent `swap`, with pages
  `progress` and `result` if it uses them); the file is imported once from `widgets/shell/routeRegistry.tsx`.
- Adding a route touches only `SHELL_ROUTE_NAMES` / `ROUTE_KIND` / `ROUTE_PARENT` in `domains/shell/index.ts` and the
  group's own file; the shell code does not change. `swap-review` is a route name (section 5.6), opened from the Swap
  tab with `openSheet({screen:'swap-review'})`.
- A `page` path that is not registered for its route is dropped: the route root shows and the URL is replaced.
- Widget props stay during the rebuild; `routeRegistry.tsx` adapts them: `onNavigate(route)` → tab: `switchTab`,
  sheet: `openSheet`, pushed: `push`; `onTokenDetail(id, sym)` → `push({screen:'token-detail', token:id,
  symbol:sym})`; `onTxDetail(hash)` → `openSheet({screen:'tx-detail', hash})`; `onSendToken(addr)` →
  `openSheet({screen:'send', token:addr})`; sheet `onBack` → `pop()`; `onPaxscan(path)` → `openExplorer(path)`;
  `onTokenTrade(pool)` → `openTrade(pool)`.
- `widgets/shell/useAppRoute.ts` keeps its exports `APP_ROUTES`, `AppRoute`, `AppRouteState`, implemented over
  `useShell`, for its importers until their views move to the interface.

### URL rules per route kind

| kind | URL | history | reload / cold link |
|---|---|---|---|
| tab root | `?screen=<tab>` (`portfolio`: bare URL) | `replaceState` | that tab |
| pushed page | `?screen=<name>[&page=<path>]` + params; `page` frames are pushed pages of the same route, each a history entry | `pushState` | stack = [parent tab root, route root, page frames]; depth 0 → back replaces to the parent frame (page → route root → tab root) |
| page sheet | `?screen=<name>[&page=<path>]` + params | `pushState` | parent tab + the sheet with its page frames already pushed |
| settings | `?screen=settings&page=<slug>` inside the accounts host sheet | `pushState` | accounts + settings + page frames |

Declared routes and pages:

| route | kind, parent | pages |
|---|---|---|
| `swap-review` | sheet, parent `swap` | as its view group registers them |
| `discover-tokens` | pushed, parent `discover` | — |
| `pns` | pushed, parent `discover` | `register`, `name/<label>`; the label is URL-encoded and must match `[a-z0-9-]+`, otherwise the page is dropped and the route root shows |
| `settings` | sheet frame in the accounts host sheet | `account`, `preferences`, `appearance`, `network`, `advanced`, `notifications`, `about`, `contacts`, `contacts/<…>`, `security`, `security/pin`, `security/auto-lock`, `security/device-lock`, `security/phrase`, `security/key` (registered by the settings and accounts views as `pages` of `settings`) |
| `contacts` | legacy address | `?screen=contacts` → `?screen=settings&page=contacts` (`replaceState`); Contacts is the `contacts` page of Settings |
| `manage-tokens` | sheet, parent `portfolio` | — |

A sheet holds its root plus at most 3 pushed page frames; the accounts host frame does not count.

### External navigation

- Window events `paxeer:deeplink` and `paxeer:push-navigate` (`detail.route` or `detail.url`), the service-worker
  message `{type:'PAXPORT_NAVIGATE', route}`, `web+paxeer:` URLs normalised to `/wallet/`, and same-origin URLs are
  applied. A bare route name uses `defaultRoute` (`token-detail` and `tx-detail` without params fall back to
  `portfolio`).
- The location is applied as: tab root → `switchTab`; pushed → close clean sheets, then push on the parent tab;
  sheet → close clean sheets, then `openSheet`. A dirty sheet first asks Discard / Keep editing.
- Header account button → `openSheet({screen:'accounts'})`; the gear inside the accounts sheet (settings and
  accounts views) → `pushSheetPage` to `settings`; the accounts sheet is the host frame of Settings.

### Header variants and slots

Built as `ShellHeader` (`components/nav/ShellHeader.tsx`), section 5.2. Fill transparent at scrollTop 0 of the active
frame; `overlay.glass` + blur 20 once scrollTop > 0 (150 ms fade); no hairline; z 10.

| variant | height | leading | centre | trailing |
|---|---|---|---|---|
| `root-account` | T + 56 (0–100 at 812); row y 44–88 | one 44-tall button at x 16: `Avatar` 40 + account name body-strong + chevron 16, `aria-label="Accounts"` | — (no title) | ≤ 2 `IconButton`s 36 drawn / 44 hit centred at W − 28 and W − 72, OR one node: a `Chip` 32 drawn / 44 hit with its right edge at W − 16 (takes the place of both icon slots) |
| `root-search` | y 44–96 | avatar 20 centred at x 28 (44 hit) | `SearchField` header variant from x 56 to W − 56, 36 tall | ≤ 1 icon button centred at W − 28 |
| `pushed` | T + 44 (0–88 at 812) | back chevron 24 at x 16, 44 hit, `aria-label="Back"` | nav-title centred, max width W − 144, one line, ellipsis | slot 44, ≤ 1 action centred at W − 28 |
| `sheet-root` | band 56 | X 20 centred at x 28, 44 hit, `aria-label="Close"` | nav-title centred | ≤ 1 action centred at W − 28 |
| `sheet-pushed` | band 56 | back chevron centred at x 28 | nav-title centred | close optional, centred at W − 28 |
| `sheet-root-search` | 108 (band 56 + search 36 + 16) | as `sheet-root` | as `sheet-root`, search field under the band | as `sheet-root` |

- Root account name: body-strong, one line, end ellipsis, max width W − 16 − 40 − 8 − 16 − 4 − 88.
- Avatar: `Avatar` 40 with the `account-avatar-art` slot = `getAvatarPath(address)` of `useWalletState().activeAccount`;
  name = `activeAccount.name`, default "Account 1".
- Titles of pushed pages are set per view with `useShellHeader`; tab roots carry no title (`root-account`); Discover
  uses `root-search`; Settings shows its title inside its sheet.

### Header outside the shell

- `ShellHeader` with `variant="pushed"` is exported for pages outside the shell and works standalone (no provider
  required; with no `ShellProvider` it listens to scroll on `window`). Props `{title, trailing?, backTarget}`.
- Back: `history.back()` when `history.length > 1` and `document.referrer` is same-origin (or
  `history.state?.paxportSession` exists), else `location.replace(backTarget)`.
- Fallback back targets: `/account` → `/wallet/?screen=settings&page=account`; `/account/history`, `/account/plan` →
  `/wallet/account`; `/surfaces/<id>` → `/wallet/?screen=discover`.
- These pages render no tab bar; the header pads inset T itself. They are reached by hard loads: `/account`,
  `/account/history`, `/account/plan` from the accounts sheet by `window.location.assign`; `/surfaces/<id>` from the
  Discover tiles by `<Link>`.
- `components/nav/UniversalHeader.tsx` keeps its props `title, showBack, onBack, rightAction` as a wrapper over the
  standalone pushed header for `/account*`.

### Tab bar

Built as `BottomNav` (`components/nav/BottomNav.tsx`) inside `nav[aria-label="Primary"]`, section 5.1.

| item | value |
|---|---|
| position | y 726–812 at 812 (52 + inset B), z 20, `overlay.nav` + blur 20 |
| items | 4, in order Wallet, Swap, Activity, Discover; each (W − 20)/4 wide (88.75 at 375) from x 10; hit full item width x 52 |
| icons | `SvgIcon` `wallet`, `swap`, `clock`, `compass`, 22 drawn in a 24 slot, centre 28 below the bar top (y 754 at 812); inactive `text.tertiary`, active `action.primary` |
| labels | none drawn; `aria-label` Wallet / Swap / Activity / Discover; the active item has `aria-current="page"` |
| indicator | 59 x 2 `action.primary` at the bar top, centred on the active item; slides 200 ms |
| tap | `switchTab(tab)` (`replaceState`); content cross-fade 120; `navigator.vibrate(8)` where supported |
| re-tap of the active tab | stack depth > 1 and the root not showing: first tap scrolls the top frame to 0 (300 ms smooth), a second tap in the same visit pops to the root (pop transition, `history.go(−n)` of the pushed entries); on the root: scroll to 0 |
| hidden | reasons OR-ed through `setTabBarHidden(reason, hidden)`; keyboard is a built-in reason: keyboard open when `visualViewport.height < innerHeight − 120`, the bar translates 100 % in 200 ms |
| covered | by every page sheet and bottom sheet (not rendered above them) |
| CSS | keeps writing `--bottom-nav-height`; `--shell-tabbar-h` = 52 + inset B |

### Pinned actions over a tab root

- The shell's frame owns the position; the kit's `PinnedActions` (with its tab-root variant) owns the drawing
  (buttons, the 24 gradient, the footnote) and reports its height with `usePinnedArea(heightPt)`.
- On a tab root or pushed page with the tab bar visible: the buttons' bottom edge 16 above the tab bar top
  (`bottom: calc(52 + inset B + 16)`, y 710 at 812, so a 48 button spans 662–710); gradient 24 tall (transparent →
  `surface.raised`) above the button top; z 30.
- In a sheet: bottom edge 16 above inset B (section 6.6).
- Hidden (not rendered) while any page sheet or bottom sheet covers the frame (the frame is `inert`).
- Keyboard open: the tab bar hides; bottom edge 8 above the `visualViewport` bottom; it follows with `ios-keyboard`
  250.
- The frame's bottom pad becomes area height + 16 + (tab bar or inset); on a tab root with one 48 button: tab bar +
  16 + 48 + 16. The toast sits 16 above the area top; the area top is published as CSS var `--shell-pinned-top`.

### Status slot

- The first block of the top surface: the topmost page sheet if one is open, else the top frame of the active tab;
  8 below the header (y 108 on a tab root, 96 on a pushed page, 118 in a page sheet under its 56 band); 16 above the
  next block; collapses when empty (no space taken).
- One notice at a time; content specified under `## Background status`.

### Other shell services

| service | rule |
|---|---|
| frame | one scroll container per frame `div[data-shell-frame]`, `overflow-y: auto`, `height: 100dvh`, `overscroll-behavior-y: contain`; padding top = header height, bottom = tab bar height (52 + inset B) + 24 |
| dirty sheets | `setDirty(true)` makes dismiss ask with an `ActionSheet` (6.44, overlay `discard`): "Discard" (destructive) / "Keep editing" |
| render errors | `ErrorBoundary` keyed per frame id; the error page (9.11) replaces only that frame |
| account change | `pendingSendRepository.remove()` runs when `activeAccount.address` changes (in `ShellProvider`) |
| notifications | `useNotificationLifecycle()` is called once in `ShellProvider` |
| external links | `shell.openTrade(pool)` opens the trade site for the pool in a new tab; `shell.openExplorer(path)` → `openExplorerPath` |
| CSS vars | `--shell-header-h`, `--shell-tabbar-h` (52 + inset B), `--shell-pinned-top`; `--bottom-nav-height` stays |
| z ladder | header 10, tab bar 20, pinned area 30, page sheet 40 (+10 for the second), bottom sheet 70, popover 80, dialog 90, toast 100, lock screen 110 (section 4.2) |

## Shell frame

**Purpose.** Hosts every signed-in view: one tab stack per tab, up to 2 page sheets, bottom sheets, dialogs and
popovers, the toast region, the status slot, the What's-new sheet and the offline indicator (both built by the
first-views group).

**Layout.**

| region | component (brief section) | size and spacing | content |
|---|---|---|---|
| column | own markup (1.1) | `max-width: 480`, centred; outside `surface.base`, inside `surface.raised`; every fixed layer (header, tab bar, sheets, toast) `left: 50%; translateX(-50%); width: min(100%, 480px)` | — |
| header layer | `ShellHeader` (5.2) | y 0–100 on tab roots (T + 56), y 0–88 on pushed pages (T + 44), z 10 | per `## Shell interface` header variants |
| frame area | own markup | one scroll container per frame; padding top = header height, bottom = 52 + B + 24 | the frame's view |
| status slot | `Notice` warning (6.41) | first block of the top surface, 8 below the header | `## Background status` |
| tab bar | `BottomNav` (5.1) | y 726–812 (52 + 34), z 20, `overlay.nav` + blur 20 | 4 icon items |
| page-sheet host | `PageSheetHost`, own markup (4, 5.3) | z 40 (+10 for the second sheet); sheet top T + 10 (54), radius 10 top corners, `surface.raised` | the sheet's frames |
| behind a page sheet | — | `surface.base`; the frame below scaled 0.94 with its top at T, radius 10; a second sheet scales the first the same way and dims it with `overlay.scrim` at 0.4 | — |
| overlay host | `Sheet`, `Menu`, `Dialog` (6.44, 6.57, 6.43) | bottom sheet z 70, popover 80, dialog 90 | built by their view groups |
| toast region | `ToastRegion` (6.49) | z 100 | `## Toaster` |
| lock screen | 9.2 | z 110 | built by the first-views group |

- Fixed: header, tab bar, sheet headers, toast, pinned area. Scrolling: each frame's own container; content passes
  under the header and the tab bar.
- Pinned action area: per `## Shell interface` (pinned actions over a tab root).
- Safe areas: the header covers inset T; the tab bar pads inset B; sheets pad inset B below their content.
- Keyboard open: the tab bar hides (translate 100 %, 200 ms); detection `visualViewport.height < innerHeight − 120`.

**Content.**

| element | shows | format, truncation |
|---|---|---|
| gate | `!hydrated || !ready` → centred `Spinner` 32 (6.46) with `aria-label="Loading wallet"` on `surface.raised`; `status === 'connecting'` → `<Onboarding initialStep="embedded-setup"/>`; `status !== 'ready' || mode === null` → `<Onboarding/>` | no header, no tab bar in the gate |
| root header avatar | active account artwork, `account-avatar-art` slot | `Avatar` 40 |
| root header name | active account name, default "Account 1" | body-strong, one line, end ellipsis, max width W − 16 − 40 − 8 − 16 − 4 − 88 |
| pushed title | per view through `useShellHeader` | nav-title, one line, ellipsis, max width W − 144 |
| tab icons | `SvgIcon` `wallet`, `swap`, `clock`, `compass` | 22 drawn in a 24 slot |
| status notice | the first `BackgroundFailure` | `## Background status` |
| toasts | `toast()` input | `## Toaster` |

**States.**

| state | shown |
|---|---|
| gate loading | spinner 32 centred, nothing else |
| tab root at rest | header band transparent, tab bar, frame content |
| scrolled | header band `overlay.glass` + blur 20 |
| pushed page | pushed header 88, back chevron, tab bar visible, the tab of origin active |
| page sheet open | frame scaled 0.94 behind, sheet top at 54, tab bar covered (not rendered above the sheet) |
| two sheets | first sheet scaled 0.94 + scrim 0.4, second sheet top at 54 |
| keyboard open | tab bar hidden (translate 100 %, 200 ms) |
| route guard recovery | `replace(recovery)`; never a pushed entry |
| render error | the error page (9.11) replaces only the failing frame |
| offline | no shell change; the offline indicator (first-views group) |
| reduced motion | every transition a 120 cross-fade, no slide, no scale |

**Interactions.**

- Tab tap, re-tap and indicator: per `## Shell interface` tab bar.
- Push: page in from the right 350 ms (`push`), the frame below moves −30 % and dims 0.1, then stays mounted and
  `inert`.
- Pop: back chevron, edge swipe from x < 20 (interactive; finishes when dragged > 35 % of W or faster than 500
  pt/s), browser or Android back; 300 ms (`pop`).
- Page sheet: present spring 400 (`drawerSpringMotion`); dismiss 250 (`sheet-dismiss`); a drag from the sheet header
  band > 120 or faster than 800 pt/s dismisses; dirty sheets ask "Discard" / "Keep editing"; Escape = back.
- Focus: on push or sheet open, focus moves to the new header title (`tabIndex=-1`); on pop or close, focus returns
  to the trigger element recorded at open. Sheets: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` = the
  title id; everything below is `inert`.
- Focus order on a tab root: header account button → header trailing buttons → frame content → tab bar items.
- Accessible names: tab items Wallet / Swap / Activity / Discover with `aria-current="page"` on the active one;
  account button "Accounts"; back "Back"; sheet X "Close".

**Acceptance.**

1. Tab bar top at y 726, height 86, 4 icon buttons each 88.75 wide from x 10, no visible labels.
2. Indicator 59 x 2 centred over the active item at the bar top; icon centres at y 754.
3. Header row y 44–88 on Wallet; account button 44 tall starting at x 16 with a 40 avatar.
4. Header transparent at scroll 0, glass after scrolling 1 pt.
5. `?screen=settings` cold load shows the accounts sheet with Settings pushed, sheet top y 54, page behind scaled 0.94.
6. Back on a cold `?screen=token-detail&token=pax` lands on Wallet with `replaceState` (history length unchanged).
7. Switching Wallet → Activity → Wallet restores the Wallet scroll position.
8. No horizontal scroll at 320; at 834 header, tab bar and toast are 480 wide and centred.
9. Case `widgets/shell/navigator.test.ts`: push/pop depth, cold deep-link parents, sheet root plus 3 pushed frames and a refused fourth, settings deep link = accounts + settings, tab switch keeps stacks, history state round-trip.
10. Case `components/nav/BottomNav.test.tsx`: 4 buttons in order Wallet, Swap, Activity, Discover; `aria-current`; re-tap scrolls, then pops.

## Background status

**Purpose.** Tells the user that saved state (a repository write, a background sync) failed. Shown whenever
`getBackgroundFailures()` is non-empty.

**Layout.**

| region | component (brief section) | size and spacing | content |
|---|---|---|---|
| status notice | `Notice` variant `warning` (6.41) | W − 32 at x 16; 8 below the header (y 108 on a tab root, 96 on a pushed page, 118 in a page sheet); 16 above the next block; radius 14; padding 16, right padding 4 to hold the 44 button | — |
| leading icon | glyph 20 `status.warning` | top-aligned | `RotateCw` when `retryable`, `AlertTriangle` otherwise |
| title | body-strong `status.warning` | 12 after the icon | "Saved state needs attention" |
| message | callout `text.primary` | under the title | `failure.message` |
| more line | footnote `text.secondary` | under the message | "+{n} more" |
| dismiss | `IconButton` X 20 (6.7) | 44 hit, top-aligned at the right inset | — |

- In flow (not fixed): it scrolls with the frame's content and pushes the content below down.
- Only one notice (the first failure), in the top surface only (the topmost page sheet if one is open, else the top
  frame of the active tab).

**Content.**

| element | shows | format, truncation |
|---|---|---|
| list | `useSyncExternalStore(subscribeBackgroundFailures, getBackgroundFailures)` | first item shown |
| icon | `failure.retryable` | as Layout |
| message | `failure.message` | max 3 lines, then ellipsis; full text in the `title` attribute |
| more | `failures.length − 1` | "+{n} more", only when n > 0 |

**States.**

| state | shown |
|---|---|
| none | nothing rendered, no space taken |
| retryable | `role="status"`, `aria-live="polite"`, `RotateCw` icon |
| not retryable | `role="alert"`, `AlertTriangle` icon |
| dismissing | height collapses in 200 ms (120 cross-fade under reduced motion); the next failure, if any, takes its place |

**Interactions.**

- X → `clearBackgroundFailure(failure.id)`; accessible name "Dismiss status".
- Focus order: after the header, before the content. It never takes focus by itself.

**Acceptance.**

1. With a seeded failure the notice is the first block 8 below the header (y 108 on Wallet), W − 32 wide at x 16, and pushes the content down.
2. With no failure nothing is rendered and the Wallet balance starts at y 104.
3. A not-retryable failure renders `role="alert"`; a retryable one `role="status"` with `aria-live="polite"`.
4. With two failures the footnote "+1 more" shows; X shows the second failure.

## Toaster

**Purpose.** Short confirmations ("Copied", "Being integrated", "Contact saved"), opened by `toast()` or
`useShell().toast()`.

**Layout.**

| region | component (brief section) | size and spacing | content |
|---|---|---|---|
| toast | `Toast` in `ToastRegion` (6.49) | W − 32 x 56 at x 16, radius 16, padding 0 16; 72 tall with a description | — |
| fill | — | `action.primary`; `Toast` variant `destructive`: `status.danger` | — |
| icon | glyph 20 `action.on-primary` | leading | default `info`, success `check`, destructive `warning` |
| title | body-strong `action.on-primary` | 12 after the icon | one line, ellipsis |
| description | row-sub `action.on-primary` | under the title | one line, ellipsis |
| action | text button row-sub-strong `action.on-primary` | at the right inset, 44 hit | `action.label` |

- Position: bottom edge 16 above the highest of the tab bar top (y 710 at 812, so the toast spans y 654–710), the
  pinned action area top (`--shell-pinned-top`), or inset B (under a page sheet with no pinned actions: y 706–762).
- Keyboard open: 16 above the `visualViewport` bottom or the pinned area, whichever is higher.
- Fixed; z 100 (above everything except the lock screen).

**Content.**

- Store `components/ui/use-toast.tsx`: `toast()` returns `{id, dismiss, update}`; `useToast()`.
- One visible (`TOAST_LIMIT = 1`) with a FIFO queue of 3; a 4th drops the oldest queued.
- Display 3000 ms, then 200 ms out; `TOAST_REMOVE_DELAY` = display + out.
- Wording from the `toast.<event>` slots (section 8).
- Callers: the Bridge tile and the token row copy action (Wallet tab), the Contract row copy (token detail), and the
  copy and save confirmations of the send and receive, contacts and accounts views.

**States.**

| state | shown |
|---|---|
| idle | region empty; the `role="status"` `aria-live="polite"` region is always mounted |
| default / success | `action.primary` fill, icon `info` / `check` |
| destructive | `status.danger` fill, icon `warning`; the region announces with `aria-live="assertive"` |
| with description | 72 tall, description line under the title |
| queued | the next toast enters 100 ms after the previous one left |
| in / out | from 16 below + fade, 300 ms in (`springMotion`), 200 ms out |

**Interactions.**

- Swipe down > 24 or faster than 500 pt/s dismisses; a tap on the body does nothing; the action button runs
  `onPress`, then dismisses.
- Hover or focus pauses the timer.
- The toast is not focusable except its action button and a dismiss control that is invisible until focused, with
  `aria-label="Dismiss notification"`, for keyboard users.

**Acceptance.**

1. After a tap on the Bridge tile: toast 343 x 56 at x 16, bottom at y 710, `action.primary` fill.
2. Under a page sheet with no pinned actions the toast bottom is at y 762.
3. Case `components/ui/toaster.test.tsx`: one visible, queue of 3, 3000 ms display, region `role="status"`.
4. `components/ui/visual-system.acceptance.test.ts` still passes (`ToastRegion` export, border and glow bans).

## Wallet tab

**Purpose.** Shows the total balance, its day change and the PAX price; acts (Receive, Send, Swap, Bridge); lists
the tokens and opens one. Header variant `root-account`; tab bar visible, Wallet active.

**Layout.**

| region | component (brief section) | size and spacing | content |
|---|---|---|---|
| header band | `ShellHeader` `root-account` (5.2) | y 0–100, row 44–88; account button x 16 | trailing `IconButton` (6.7) centred at W − 28 (347): eye glyph 20 (`Eye` / `EyeOff`) |
| status slot | `Notice` warning (6.41) | from y 108, only when present; shifts everything below by its height + 16 | `## Background status` |
| balance | `AmountText` hero-amount 52/60/700 `text.strong` (3, 6.37) | y 104–164, centred, tabular figures | total in USD |
| change row | change text headline 20/600 by sign (6.37) + 8 gap + `ChangeChip` tinted (6.36) 24 tall, radius 6 | y 168–192, centred group | day change amount and percent |
| price line | footnote 14/18 `text.secondary` | y 200–218, centred, 8 below the change row | "PAX $0.0123" |
| action tiles | 4 x `ActionTile` (6.8) | (W − 56)/4 = 79.75 x 80, radius 14, gap 8, from x 16; y 242–322 | Receive (`qr-code`), Send (`send`), Swap (`swap`), Bridge (`bridge`) |
| failed-refresh slot | `Notice` error (6.41) | W − 32, y 346 (24 below the tiles); when present the list starts 16 below it | "Could not refresh portfolio. Showing last cached data." + "Retry" |
| token list | `section aria-label="Tokens"` > `ul` of `TokenRow` (6.9) | W − 32 x 72, radius 16, pitch 80; rows at y 354, 434, 514, … | PAX first, then the visible holdings in API order |
| filter footnote | footnote `text.tertiary`, centred | 16 below the last row | "{n} token(s) hidden by filter", only when n > 0 |
| Manage tokens | `Button` text variant with status dot, muted (6.4) | sliders icon 20 + label, centred, 44 hit; its label centre 32 below the footnote (or the last row) | "Manage tokens"; status dot 6 `action.primary` 4 after the label, centred on the label's x-height, when a filter is active |
| bottom pad | — | 24 + 86 (tab bar) below the button | — |

- Fixed: header band, tab bar. Everything from the balance down scrolls in the frame.
- Pinned action area: none.
- Safe areas: header covers inset T; the bottom pad includes the tab bar (52 + inset B).
- Keyboard state: no field on this view.
- No page glow and no background tint; the page fill is `surface.raised`.

**Content.**

Data comes from `usePortfolioQuery(address, opts)`, `useBalanceQuery(address, opts)` and `usePaxPriceQuery()`, with
`optimisticBlockUntilRef` gating `refetchOnWindowFocus` and `refetchOnReconnect`, and
`useApplyPendingSend({address, loading, optimisticBlockUntilRef})` applying a pending send.

| element | shows | format, truncation |
|---|---|---|
| total | `totalUsd` = `nativeValueUsd` + Σ `value_usd` of all holdings | section 8 fiat, full (no compact) |
| change amount | `balanceData.daily_pnl_usd` | sign + `formatUsd(abs)`: "+" for ≥ 0, U+2212 for < 0; zero → "+$0.00" in `text.secondary` |
| change chip | `balanceData.daily_pnl_percent` | `Number().toFixed(2)` + "%", sign always, U+2212; zero chip `surface.control` / `text.secondary` |
| change row visibility | hidden when `balanceData` is null or `daily_pnl_usd` is null | — |
| price line | `usePaxPriceQuery().data.latest` | "PAX " + `formatPrice(paxPrice)`; hidden when ≤ 0 |
| PAX row | name "Paxeer"; amount `formatBalance(raw, 18, …)` + " PAX"; value `nativeValueUsd`; second right line = unit price `formatPrice(paxPrice)` in `text.secondary`; logo `PAX_ICON_URL` | amount section 8 (6 significant decimals, trimmed) |
| holding row | name `name ?? 'Unknown'`; amount via `holdingBalance.ts` (`readTokenPrecision`; null → "Precision unavailable"; non-zero rounding to 0 → "<0.0001") + " " + `symbol ?? '???'`; value `formatUsd(value_usd)` ("<$0.01" when 0 < v < 0.01; "—" in `text.tertiary` when null); second right line = unit price `price_usd` via `formatPrice` in `text.secondary`, or nothing; logo `icon_url`, else `/wallet/default_icon.webp` | name ellipsis first; the value never truncates; row values compact fiat ≥ 1M |
| row change slot | the unit price (above); no per-token 24 h change is shown and none is derived from other figures | `text.secondary` |
| row `data-token-id` | `pax` or the lowercased `contract_address` | for tests and the render check |
| filters | `useTokenFilters()` → `{hideDust, hiddenTokens, toggleHideDust, toggleTokenVisibility, applyFilters}`; `DUST_THRESHOLD_USD = 1`; persisted by `portfolioFiltersRepository` | `holdings = applyFilters(allHoldings)` |
| hidden count | `allHoldings.length − holdings.length` | "1 token hidden by filter" / "{n} tokens hidden by filter"; all hidden → "All {n} tokens hidden by filters" |
| hide balance | a shell memory flag for the session (survives tab switches and remounts, not a reload; no store) | the kit's masked-figures formatter: total "••••••", change row "••••" with the chip hidden, price line "PAX ••••", row values and amounts "••••" |

**States.**

| state | shown |
|---|---|
| first load (`loading && !portfolio && !balanceData`) | `PortfolioSkeleton` (6.45): balance bars 180 x 12 and 100 x 12, 12 apart, centred at y 128 and 152; tiles real and enabled; 4 skeleton rows (card `surface.card`, circle 48 and bars `overlay.shimmer-strong`, row geometry); no "Manage tokens" |
| refreshing | content stays; no spinner |
| populated | as Layout |
| empty (no holdings) | PAX row, then footnote "No tokens yet" centred 16 below it, then "Manage tokens" |
| all hidden | PAX row, then footnote "All {n} tokens hidden by filters", then "Manage tokens" |
| error with cached data | `Notice` error "Could not refresh portfolio. Showing last cached data." with text button "Retry" → `portfolioQuery.refetch()` + `balanceQuery.refetch()`; rows stay below |
| error without data | balance "—" in `text.tertiary`, change row and price line hidden, the same notice, no rows, no "Manage tokens" (failed list state, 9.11) |
| pending send | optimistic balance through `useApplyPendingSend` |
| offline | cached content; queries paused; the offline indicator |
| hidden balance | masks as Content |
| pressed row / tile | `surface.control` + scale 0.97 |
| zero balance | every tile enabled; Send opens the send sheet, whose insufficient-balance state handles the amount |

**Interactions.**

- Tiles: Receive → `openSheet({screen:'receive'})`; Send → `openSheet({screen:'send'})` (enabled at any balance);
  Swap → `switchTab('swap')`; Bridge → `toast({title: 'Being integrated'})` (wording slot `toast.bridge-pending`).
- Row tap → `push({screen:'token-detail', token: id, symbol})` (`id` = `pax` or the contract address).
- Row long-press 500 ms (or `contextmenu`; press feedback starts at 120 ms) → `ActionSheet` (6.44) with
  `navigator.vibrate(8)` on open: "View details" (`chart`) → the row tap's push; "Copy address" for PAX (the account
  address) or "Copy contract address" for a token (`copy`) → clipboard + `toast({title:'Copied', variant:'success'})`;
  "Hide token" (`minus`) for non-PAX rows → `toggleTokenVisibility(addr)`.
- Eye button toggles the mask; accessible name "Hide total balance" / "Show total balance".
- "Manage tokens" → `openSheet({screen:'manage-tokens'})`; with an active filter its accessible name announces the
  dot.
- Tab re-tap → scroll to top.
- Accessible names: each row is one `button` named "{name}, {amount} {symbol}, {value}"; the balance block is
  `section aria-label="Total balance"`; the change row `aria-label` "Today {amount} ({percent})".
- Focus order: header → eye → tiles left to right → notice → rows → "Manage tokens" → tab bar.

**Acceptance.**

1. Balance 52 bold centred, line box y 104–164; change row centred at y 180 with a 24-tall tinted chip.
2. "PAX $…" footnote centred at y 200–218.
3. Four tiles 79.75 x 80 at y 242, gap 8, labels Receive, Send, Swap, Bridge.
4. First token row at y 354, 343 x 72, pitch 80, logo 48 at x 28, PAX first; the second right line shows the unit price.
5. "Manage tokens" centred under the list; tapping it shows the sheet at y 54 with the search 48 tall at y 126.
6. Tapping Bridge shows the "Being integrated" toast (see `## Toaster`).
7. Case `widgets/portfolio/portfolio-balances-and-pending-sends.test.ts`: the single list under `[aria-label="Tokens"]` (the 2-holding case has 3 rows); the five '7' amounts and five "Precision unavailable"; the filter flow through "Manage tokens", the toggle "Show UNIT0" and "Hide dust (<$1)".
8. Case `widgets/portfolio/TokenList.test.tsx`: a 500 ms press on a row opens the action sheet with "View details", the copy action and (non-PAX) "Hide token"; copy fires the "Copied" toast.
9. Case `widgets/portfolio/TokenList.test.tsx`: the eye toggle masks the total "••••••" and keeps the mask across a remount within the session.

## Manage tokens

**Purpose.** Hide small balances and hide or show single tokens. Changes apply at once: every switch persists through
`portfolioFiltersRepository`; there is no Apply button.

**Layout.** (page sheet, top y 54)

| region | component (brief section) | size and spacing | content |
|---|---|---|---|
| header | `SheetHeader` sheet root (6.50) | band 56, y 54–110; X `aria-label="Close"` centred at x 28 | title "Manage tokens" |
| search | `SearchField` sheet variant (6.22) | 48 tall, radius 4, W − 32; y 126–174 (16 below the band) | placeholder "Search tokens" |
| dust group | `ListGroup` (6.14) with one `ListRow` kind `toggle` (6.17) + `Switch` (6.29) | row 56; y 190–246 (16 below the search) | "Hide dust (<$1)" |
| token list | `TokenRow` toggle variant (6.9) | 72 tall, pitch 80, from y 270 (24 below the dust group); `Switch` 51 x 31 at right inset 12 | every holding except PAX; on = visible |
| bottom pad | — | last row + inset B + 16 | — |

- Fixed: the sheet header band and the search field. The dust group and the list scroll under them.
- Pinned action area: none.
- Safe areas: the bottom pad includes inset B.
- Keyboard open: the list scrolls under the fixed header and search; nothing is pinned.

**Content.**

| element | shows | format, truncation |
|---|---|---|
| holdings | `usePortfolioQuery(address).data.token_holdings` (cache shared with the Wallet tab) | name and amount + symbol as the Wallet tab rows; no fiat; name ellipsis first |
| switch state | `!hiddenTokens.has(contract_address.toLowerCase())` | on = shown on the Wallet tab |
| dust switch | `hideDust` | — |
| search | local state | matches a `name` or `symbol` prefix, case-insensitive, or a contract-address substring |

**States.**

| state | shown |
|---|---|
| loading | 4 skeleton toggle rows (6.45) |
| no holdings | `EmptyState` (6.48) text only: "No tokens to manage" callout `text.secondary` centred 32 below the dust group |
| no match | "No matching tokens" callout `text.secondary` centred 32 below the search; the dust group is hidden while a query exists |
| dust on | rows under $1 stay listed with their switch; the Wallet tab list drops them |
| error without data | `Notice` error (6.41) + "Retry" → `portfolioQuery.refetch()` |
| offline | cached rows; switches still persist locally |

**Interactions.**

- Row tap or switch → `toggleTokenVisibility(addr)`; dust row tap or switch → `toggleHideDust()`.
- Search focus raises the keyboard; Escape clears the query; a second Escape closes the sheet.
- Close: X, drag down from the band (> 120 or faster than 800 pt/s), history back.
- Switches: `role="switch"`, `aria-checked`; accessible name "Show {symbol}"; dust row "Hide dust (<$1)".
- Focus order: X → title → search → dust row → token rows.

**Acceptance.**

1. Sheet top at y 54; header band 56; search field 48 tall at y 126.
2. Dust row 56 tall at y 190; first token toggle row at y 270, 72 tall, switch 51 x 31 at right inset 12.
3. Case `widgets/portfolio/ManageTokensSheet.test.tsx`: search by name prefix filters the rows.
4. Case `widgets/portfolio/ManageTokensSheet.test.tsx`: a query with no match shows "No matching tokens" and hides the dust group.
5. Case `widgets/portfolio/ManageTokensSheet.test.tsx`: a switch persists through the repository and the Wallet tab list drops the token.

## Token detail

**Purpose.** Price, chart with ranges and scrubbing, actions, the user's balance in the token, market figures, links
and the token's activity. Pushed on the current tab's stack; cold link parent Wallet; header `pushed`; tab bar
visible with the tab of origin active.

**Layout.**

| region | component (brief section) | size and spacing | content |
|---|---|---|---|
| header | `ShellHeader` `pushed` (5.2) | y 0–88; back at x 16 | title = token name; trailing `IconButton` `external-link` 20 "View on explorer" when the id is not `pax` |
| price | `AmountText` hero-amount 52/60 `text.strong` (6.37) | y 104–164, centred | unit price |
| change row | change text headline 20/600 by sign + 8 + `ChangeChip` filled (6.36) 22 tall, radius 4, chip-label 16 | y 168–192, centred | change over the selected range |
| chart | `PriceChart` (6.38) | full bleed x 0 to W, 200 tall, y 208–408; scrub label at the block top (y 208–226); line plotted in y 232–404; plot x 0 → W − 16 | price line |
| range selector | `SegmentedControl` range variant (6.28) | 32 drawn / 44 hit, 5 slots across W − 32, y 424–456 | 1H, 1D, 1W, 1M, All |
| actions | 3 x `ActionTile` (6.8) | (W − 48)/3 = 109 x 80, gap 8, y 480–560 | Receive (`qr-code`), Send (`send`), Swap (`swap`) |
| precision footnote | footnote `text.secondary` | at x 16, y 568 | "Token precision unavailable; sending and swapping are disabled." (only when the precision is unknown) |
| balance heading | body-strong `text.secondary` | at x 16, y 592 (32 below the tiles), 12 above the card | "Your balance" |
| balance card | `TokenRow` roomy (6.9) | 80 tall, padding 16, logo 48; y 626–706 | name; amount + symbol; value; value change over the range |
| sections | heading body-strong `text.secondary` at x 16, 12 gap, `ListGroup` (6.14) of `ListRow` kind `value` (6.16) rows 56 | from 32 below the card; 32 between sections | Market (PAX / WPAX), 24h performance (pool tokens), Security, Info |
| links | `Chip` row (6.26) | 24 below the last section, 8 gap, from x 16 | Website (`globe` 16), X, Telegram |
| activity | "Activity" heading, then activity row cards (6.10) | 32 below the links; cards 72, pitch 80; up to 30 | the token's transactions |
| bottom pad | — | 86 + 24 below the last card | — |

- Fixed: header and tab bar. Everything from the price down scrolls in the frame.
- The chart block has `touch-action: none`.
- Pinned action area: none.
- Safe areas: header covers inset T; bottom pad includes the tab bar.
- Keyboard state: no field on this view.
- Chart rest: stroke 2 in `status.success` or `status.danger` by the range change; no fill, no grid, no axis; end
  dot 6 in the stroke colour with a 2 ring of `surface.raised`, inset 16 from the right edge.

**Content.**

Identity from `resolveTokenDetailIdentity(routeTokenId, chainId)` (pax, wpax, address); data from
`usePortfolioQuery`, `usePaxPriceQuery`, `useTokenDetailHistoryQuery(address, chainId)`,
`useTokenMetaQuery(tokenId, isPax, isWpax, {queryKey})`, `useCrossversePriceQuery(getCrossverseSymbol(tokenId))`,
`useTokenPoolDataQuery(pool_address)`, `useTokenCandlesQuery(tokenId, period, pool, isPax, isWpax, {queryKey})` and
`useMarketDayQuery` (`widgets/tokenDetail/detailQueries.ts`).

| element | shows | format, truncation |
|---|---|---|
| title | PAX "Paxeer", WPAX "Wrapped PAX", else `public.name ‖ holding.name ‖ chain.name ‖ 'Unknown Token'`; before data: the `symbol` param, then "Token" | nav-title, one line, ellipsis |
| price | `priceUsd`: PAX / WPAX `paxPrice` > crossverse > pool `price/1e18` > `holding.price_usd` > `value_usd / balance` | `formatPrice` (section 8 tiny fiat, ≤ 8 significant) |
| change | `periodChange` = last − first close of `chartPoints` | amount "+$x" / "−$x" (`formatPrice(abs)`, U+2212); chip "+x.xx%" |
| chart | `chartPoints = candles.map(c => ({time: c.timestamp, price: c.close}))`; `period` default `1D`; `TIME_PERIODS` | stroke colour by the sign of `periodChange` only |
| scrub label | the point's `time` | `toLocaleString` with month short, day numeric, hour, minute |
| tiles enabled | Receive always; Send and Swap need `tokenDecimals !== null` | — |
| balance card | `balanceNum` (`formatBalance(raw, decimals, 8)`); `valueUsd = balanceNum × priceUsd`; change = `balanceNum × periodChange.dollar` | amount section 8 + symbol; value fiat; change fiat coloured by sign, zero "$0.00" in `text.secondary` with no sign |
| Market (PAX / WPAX, `paxPrice > 0`) | Market cap `paxPrice × 500,000,000`; Circulating "500M PAX"; 24h high / 24h low from `useMarketDayQuery` when coverage is complete | fiat; group footnote "Window {from} – {to}" (local date + 24 h clock) |
| 24h performance (`pool_address` present, stats non-null) | Volume (`volume24h/1e6`, compact ≥ 1000), Trades (`buyCount24h + sellCount24h`), Unique traders (> 0), 24h high / 24h low (`/1e18`, `formatPrice`) | values only, no change |
| Security (top 10 > 0 or risk ≠ null) | Top 10 holders "x.xx%" with `shield` 16 after the label; Risk score "n/100" coloured ≤ 30 `status.success`, ≤ 60 `status.warning`, else `status.danger` | — |
| Info | Name; Symbol; Network "Paxeer"; Contract (not PAX) in row short form 6+4 + copy icon 16; Decimals (not PAX; "Unknown" when null); Total supply (> 0, compact); Market cap (> 0, compact ≥ 1000); Holders (> 0, grouped); Created (date "30 Nov 2025") | values never truncate except Name (ellipsis) |
| links | `public.socials.website / twitter / telegram`; X and Telegram handles prefixed by `ensureUrl`; gated by `validatedExternalUrl`; opened by `openExternalUrl` | an invalid URL → the chip disabled (`aria-disabled`) |
| activity | PAX: native transactions; a token: transfers whose `tokenAddress` = id; same chain; first 30 | title "Sent" / "Received" body-strong; sub "To 0x12ab...cd34" / "From …" (6+4); trailing amount signed: received `status.success` "+", sent `text.primary` U+2212; amount section 8 + symbol; `decimals === null` → "Unknown amount {symbol}" in `text.secondary`, no sign; disc 40 with `arrow-up-right` / `arrow-down-left` |

**States.**

| state | shown |
|---|---|
| loading (portfolio pending, or meta pending for a non-PAX token) | `TokenDetailSkeleton` (6.45): bars 180 x 12 and 100 x 12 centred at y 120 and 144; chart skeleton block 200 `overlay.shimmer`; range selector disabled; tiles real (Send and Swap disabled until the precision is known); balance card skeleton row 80; one section skeleton (heading bar 100 x 12 + a card of 3 rows) |
| no price (`displayPrice <= 0`) | price slot "No price data" callout `text.secondary` centred; change row hidden; chart empty state |
| chart empty (< 2 points, not loading) | flat line `text.tertiary` at mid height + footnote "No chart data available" centred under it inside the block |
| chart refetch (`candlesQuery.isFetching` after a range change) | previous line drawn in `text.tertiary`; `Spinner` 20 centred, `aria-label="Loading chart"` |
| chart error (`candlesQuery.isError`) | `Notice` error (6.41) in the block "Chart unavailable" + "Retry" → `candlesQuery.refetch()` |
| scrubbing | see Interactions |
| precision unknown | Send and Swap tiles disabled (6.0 disabled); the precision footnote under the tiles |
| zero balance | balance card "0 {symbol}", "$0.00", change "$0.00"; Send stays enabled and opens the send sheet, whose insufficient-balance state handles the amount |
| market 24h incomplete | Market group keeps Market cap and Circulating; footnote "24h range unavailable: incomplete coverage" |
| activity loading | 3 skeleton activity rows |
| activity empty | one card 72 with "No activity yet" row-sub `text.secondary` centred |
| activity unavailable (other chain or query error) | `Notice` info "Activity unavailable for this network" |
| offline | cached figures; the offline indicator |

**Interactions.**

- Range segment → `setPeriod(id)`; the selection moves in 200 ms.
- Scrub: a pointer down on the chart block starts at once; the cursor follows the nearest point:
  - vertical line 1 `text.tertiary` through the plot height at the point's x;
  - marker 10 in the range colour with a 2 ring of `surface.raised`; the end dot hides;
  - the line left of the cursor keeps the range colour, right of it turns `text.tertiary`;
  - dashed baseline 1 (4 on / 4 off) `text.tertiary` across the plot at the first point's price;
  - time label footnote `text.secondary` centred on the cursor x at the block top, clamped 16 from both edges;
  - hero price = the point's price; change = point − first point, coloured by its own sign (the chip too); the line
    colour never follows the scrub sign.
  Pointer up, cancel or leave returns to rest (price and range change).
- Chart keyboard: `tabIndex=0`, `role="img"`, `aria-label` "Price chart, {range}, {change}"; Left / Right move the
  cursor one point, Home / End jump, Escape ends.
- Tiles: Receive → `openSheet({screen:'receive'})`; Send → `onSendToken(tokenId)` = `openSheet({screen:'send',
  token})`; Swap → `switchTab('swap')` with no preselected token.
- Balance card: not pressable.
- Contract row tap → copy + toast "Copied"; explorer icon → `openExplorer('/token/' + tokenId)`.
- Activity row → `openSheet({screen:'tx-detail', hash})`.
- Link chip → `openExternalUrl`.
- Back: chevron, edge swipe, history back, re-tap of the origin tab.
- Focus order: back → title → explorer → chart → ranges → tiles → sections → links → activity → tab bar.

**Acceptance.**

1. Header 88, title the token name, price centred at y 104–164, chart 200 tall full width from y 208.
2. Range selector 5 slots at y 424, the selected slot filled `surface.control`, radius 10.
3. Tiles Receive, Send, Swap 109 x 80 at y 480; "Your balance" card 80 tall below.
4. Info rows 56 tall in a radius 16 card; activity cards 72 with pitch 80.
5. Tab bar visible on token detail with Wallet active; no gradient fill under the chart line.
6. Case `widgets/tokenDetail/PriceChart.test.tsx`: a pointer move sets the hero price and the scrub change; release restores; colour from the range sign; empty and error states.
7. Case `widgets/tokenDetail/token-detail-market-and-precision.test.ts`: "24h range unavailable: incomplete coverage", "$3.00", "Activity unavailable for this network", "Unknown amount SAME"; "Sent" rows call `onTxDetail`; tiles disabled through `aria-disabled`; the amount reads '−42 SAME'.
8. Case `widgets/tokenDetail/token-detail-market-and-precision.test.ts`: at a zero balance with known precision the Send tile is enabled.

## Parts

| part | views | what a task that builds this part must deliver |
|---|---|---|
| A | Shell frame, Background status, Toaster, and `## Shell interface` | Lands first; every other view task builds on it. The whole `## Shell interface` (navigator, route table and registration, URL rules, header variants with the standalone pushed header and its fallback back targets, tab bar, pinned-action placement over a tab root, header trailing-slot placement, status slot, host frame); the `manage-tokens` route name; the gate; Background status in the status slot; the toast region with one bottom toast and the queue; `UniversalHeader` and `useAppRoute` kept as wrappers. Cases: `domains/shell/navigation.test.ts`, `domains/shell/recipient-route-history.test.ts`, `domains/shell/send-recipient-roundtrip.test.ts` (`page` accepted and validated, unknown keys dropped, duplicate keys rejected, legacy contacts replace, new route names round-trip), `widgets/shell/navigator.test.ts`, `components/nav/BottomNav.test.tsx`, `components/ui/toaster.test.tsx`; `components/ui/visual-system.acceptance.test.ts` passing. Render check `tools/ui-check/surfaces/wallet.json`, view `wallet-shell`: the Settings reach becomes `header button[aria-label="Accounts"]` then the gear `button[aria-label="Settings"]` in the sheet (or a `?screen=settings` URL step), returning by `press Escape` twice; every wait for "Total Balance" waits for "Manage tokens"; the account-menu state uses `header button[aria-label="Accounts"]`; the `typeScale` of section 11; geometry recorded again after the wave. |
| B | Wallet tab, Manage tokens, Token detail | Builds on part A's interface only. The three views as specified; `manage-tokens` registered through the route registration; the Wallet tab header through `useShellHeader({variant:'root-account', trailing:[eye]})`, token detail through `useShellHeader({variant:'pushed', title, trailing})`; the queries, the pending-send guard, `useTokenFilters`, `holdingBalance.ts`, `detailQueries.ts` and `resolveTokenDetailIdentity` unchanged; the hide-balance flag in shell memory. Cases: the Acceptance cases of the three views (the row action sheet and the chart scrubbing are covered by these unit cases, not by the render check). Render check `wallet-shell`: state `portfolio expanded` becomes `toast visible`, its last step `click button:has-text("Bridge")`; `portfolio filters` clicks `button:has-text("Manage tokens")`; `asset detail` clicks `[data-token-id="pax"]`; no new step kind; geometry of these states recorded again after the wave. |

## Preconditions

- The theme and kit of the design brief (sections 2, 3, 6, 10), including the kit additions `Toast` variant
  `destructive`, `Button` text variant with status dot, `PinnedActions` tab-root variant (shape and gradient), the
  header trailing-slot content shapes (`IconButton` 36/44 or `Chip` 32/44) and the masked-figures formatter.
- `ActionSheet` (6.44), `Notice` (6.41), `TokenRow` (6.9: default, toggle, roomy), `ActionTile` (6.8),
  `ChangeChip` (6.36), `ListGroup` / `ListRow` (6.14–6.17), `SearchField` (6.22), `Chip` (6.26),
  `SegmentedControl` (6.28), `Switch` (6.29), `Spinner` (6.46), `Skeleton` (6.45), `EmptyState` (6.48),
  `SheetHeader` (6.50), `Avatar` (6.33), `IconButton` (6.7) exported from `components/ui/primitives.tsx`.
- Part B: part A's `## Shell interface`, delivered and merged.
- The onboarding views, the What's-new sheet and the offline indicator from the first-views group (the gate renders
  them; the shell hosts them).
- The accounts sheet, its gear and the Settings pages from the settings and accounts group (the shell routes to
  them).

## Slots for the wallet's own assets and wording

| slot | size | what fills it |
|---|---|---|
| page background behind the header and balance | full width x 300 | `surface.raised`; no glow, no tint by the day change |
| `account-avatar-art` | 40 | `getAvatarPath(address)` of the active account |
| root header name line | 44 row | one line: account name + chevron 16 |
| root header trailing | 44 hit at W − 28 (W − 72 empty) | the eye toggle |
| tab glyphs | 22 in a 24 slot | `SvgIcon` `wallet`, `swap`, `clock`, `compass`; the active item changes colour only |
| `token-logo` | 48 (rows), 40 (activity) | `icon_url`, else `/wallet/default_icon.webp`; PAX `PAX_ICON_URL` |
| `network-badge` | 20 on a 48 logo | hidden on Paxeer (the default network) |
| Wallet tab action tiles | tile 79.75 x 80 | Receive, Send, Swap, Bridge; token detail: Receive, Send, Swap |
| empty Wallet tab | — | the PAX row + "No tokens yet"; no promotional cards |
| watch-only notice | — | none |
| token description | — | none |
| earning card | — | none |
| 24h performance changes | row-sub | none; values only |
| link chip icons | 16 | Website: `globe` 16; X and Telegram: the letters "X" and "TG" in chip-label |
| range labels | segment | `TIME_PERIODS`: 1H, 1D, 1W, 1M, All |
| tabs | — | four: Wallet, Swap, Activity, Discover |
| wording | — | "Manage tokens", "Search tokens", "No matching tokens", "No tokens to manage", "No tokens yet", "Your balance", "Saved state needs attention", "Being integrated" (`toast.bridge-pending`), "Copied", "Hide dust (<$1)", "Token precision unavailable; sending and swapping are disabled.", "No chart data available", "Chart unavailable", "No price data", "No activity yet" |
