# Wallet phone interface — first views, lock and self-custody flows

This file specifies the twenty views a person meets before and around the unlocked shell: the splash, the welcome,
the managed-custody sign-in and its setup and callback pages, What's New, the install, notification, update and
offline prompts, the offline and privacy pages, the self-custody option list, the lock screen in its PIN and passkey
variants, Set PIN, the passkey opt-in, the proof prompt, and the create, restore, import and "all done" steps of the
self-custody flows. It is read together with `design-brief.md`: section numbers below ("section 6.12") point into
that brief, and its names for components, colour roles, type styles and motion apply. Kit components added for this
group are named by their kit name (`StatusPill`, `FootnoteLink`, `OrDivider`, `TextField` variant `code`, the action
`Toast`, the provider sign-in `Button`, the `PinField` lockout line).

All numbers are points at 1x on a 375 x 812 frame with top inset 44 and bottom inset 34 unless a line says
otherwise. Insets come from `env(safe-area-inset-top|bottom)`; in a browser tab and in the render check both are 0,
so every value "below the top inset" starts at 0 there and every value "above the bottom inset" ends at the
viewport bottom. W is the column width (fluid 320–430, 480 centred above 480, section 1.1). "Wallet-library `x.ts`" names a
file of the version-2 wallet library directory under `src/lib/wallet`. Code paths are under
`apps/wallet/` unless they start with `tools/`.

## Addresses

| View | Kind of surface | Address | Reached from | Left by |
|---|---|---|---|---|
| Splash | overlay (z 120) | none; no history entry | every cold load of `/` | timed fade (400 + 200 ms) |
| Welcome | page outside the shell (onboarding frame, carousel) | bare URL; `history.state.onboarding = 'welcome'` | signed out with no custody choice; sign-out; forget session | "Sign in with email or social" → Embedded sign-in; "Use a recovery phrase or key" → Self-custody options |
| Embedded sign-in | page outside the shell (onboarding pushed page; email step, code step) | bare URL; step `'embedded-signin'`, code sub-step pushed as `'embedded-code'` | Welcome primary | back → Welcome; provider redirect; verified code → Wallet setup → portfolio |
| Wallet setup | page outside the shell (status page, no header) | bare URL; step `'embedded-setup'` written with `replaceState` | status `connecting` with mode `embedded` | status `ready` → portfolio; error → "Back to start" → Welcome |
| Auth callback | page outside the shell (status page) | path `/auth/callback/` | sign-in provider redirect | `ready` → `router.replace('/')`; "Try again" → `/` |
| What's New | bottom sheet, content height | URL unchanged; `state = {overlay: 'whats-new'}` | first unlocked shell render while the stored version differs | close X, scrim, drag, Escape, history back, "Get started" |
| PWA prompts | install sheet and notification sheet (bottom sheets); update action toast; offline `StatusPill` | URL unchanged; sheets push `state = {overlay: 'install' \| 'notifications'}` | prompt timers on tab roots; network events | sheet buttons, drag, scrim; toast swipe; pill leaves when online |
| Offline | page outside the shell (status page) | path `/offline/` | service-worker fallback | "Try again" link → the shell |
| Privacy | page outside the shell, pushed header (section 5.2) | path `/privacy/` | welcome consent footnote; Settings › About | back → history back, or `/` on a cold load |
| Self-custody options | page outside the shell (onboarding pushed page) | bare URL; step `'self-custody'` | Welcome secondary | back → Welcome; a row → create, restore, import, browser wallet, unlock |
| Add or connect | page-sheet page of the accounts sheet | `?screen=accounts&page=add` | the accounts sheet's pinned "Add or connect wallet" | back → the accounts sheet root; a device row → create, restore or import in the onboarding frame above the shell; a browser-wallet row connects in place |
| Lock screen (PIN) | page outside the shell, full-screen lock (z 110) | URL unchanged; no history entry | status `locked` | right PIN → shell; "Forgot PIN?" (self-custody) or "Sign in again" (managed custody) |
| Lock screen (passkey) | same lock surface, passkey variant | URL unchanged; no history entry | status `locked` with a passkey enrolled | passkey proof → shell; "Use PIN" → PIN variant |
| Set PIN | page outside the shell (onboarding pushed page with keypad); also a page-sheet page in Settings | onboarding: step `'set-pin'`; Settings: `?screen=settings&page=security/pin` (change PIN), `?screen=settings&page=security/device-lock` (device lock of a managed-custody wallet) | create, restore and import flows; Settings › Security | confirmed PIN → next step; back → previous step |
| Passkey opt-in | page outside the shell (explanation page) | bare URL; step `'passkey'` | after the PIN step when passkeys are supported | "Use passkey" or "Not now" → All done |
| Proof prompt use | bottom sheet | URL of the calling view; `state = {overlay: 'proof'}` | a flow of another view that needs a proof | the proof or `null` returned to the caller |
| Create — phrase shown | page outside the shell (onboarding pushed page) | bare URL; step `'create-phrase'` | Self-custody options › "Create a new wallet" | "Continue" → phrase confirmed; back → options |
| Create — phrase confirmed | page outside the shell (onboarding pushed page) | bare URL; step `'create-confirm'` (picks are not history entries) | phrase shown › "Continue" | 3 right picks → PIN step; back → phrase shown |
| Restore — phrase entered | page outside the shell (onboarding pushed page) | bare URL; step `'restore-phrase'` | Self-custody options › "Restore with a recovery phrase"; lock › "Forgot PIN?" (phrase wallet) | "Import" → PIN step; back → options or the lock |
| Import — key entered | page outside the shell (onboarding pushed page) | bare URL; step `'import-key'` | Self-custody options › "Import a private key"; lock › "Forgot PIN?" (key wallet) | "Import" → PIN step; back → options or the lock |
| All done | page outside the shell (onboarding frame without back) | bare URL; step `'all-done'` written with `replaceState` | end of create, restore, import | "Open wallet" → `?screen=portfolio` (`replaceState`) |

History never holds a phrase, a key or a PIN: `history.state.onboarding` carries step names only.

---

# Part A — first views and PWA parts

## Splash

**Purpose.** Covers the first paint of every cold load of the shell while the providers hydrate. Not a route.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Surface | own markup | full viewport, `position: fixed`, z 120 (token `--z-splash: 120`, above the lock screen 110) | fill `surface.raised` (the page colour, so the handover to the welcome or the lock does not flash) |
| Brand mark | artwork slot `brand-mark` (6.58) | 64 x 64; centred horizontally; its centre at the viewport's vertical centre | the wallet's mark |

- Nothing else is drawn: no progress bar, no wordmark, no text. Nothing scrolls. No safe-area padding (the mark is centred in the full viewport). No keyboard.

**Content.**
- Timing from `src/theme/motion.ts` `motionDurations`: `SPLASH_MS = min(splash · 1000, 400)`, `EXIT_MS = min(exit · 1000, 200)`.
- `aria-hidden="true"`, `pointer-events: none`. Mounted by `src/app/page.tsx` as the outermost wrapper (`SplashScreen` wraps `LocaleProvider`).

**States.**
- Showing: mark only. Exiting: opacity 1 → 0 over `EXIT_MS`, linear. Gone: unmounted.
- Reduced motion: never shown. Loading, empty, error, offline, disabled, pending, success, failure: not applicable (a pure overlay).

**Interactions.**
- None. Taps pass through (pointer-events none throughout). Not in the focus order.

**Acceptance.**
1. On a cold load the splash shows a 64 x 64 `brand-mark` centred on `surface.raised` and no other element.
2. It fades out within 400 + 200 ms and is unmounted afterwards.
3. Under reduced motion no splash renders.
4. Its z-index is 120, read from `--z-splash`.

## Welcome

**Purpose.** The person picks one of two ways in: the managed-custody wallet (sign in with a provider or email; the
key is held by the wallet service's attestors) or a self-custody wallet (phrase or key encrypted on this device under
a PIN, with a timed session and a passkey proof).

**Layout.** Rendered by `ShellWidget` (`src/widgets/shell/ShellWidget.tsx`) through `<Onboarding/>` when
`status !== 'ready' || mode === null` and `status !== 'locked'`. Bottom-up anchors (the pinned area rules).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Status area | — | 0–44 (top inset) | system |
| Carousel | `Carousel` welcome variant (6.54): full-width pages, no peek | y 44 → (H − inset − 194) = 44–584; each page W wide; horizontal scroll-snap, mandatory, snap centre | 3 pages |
| Page art | artwork slot `onboarding-art` (6.58) | W − 32 x 240, centred horizontally; vertical centre = midpoint of (page top, title top − 24); at 812: 140–380; if the free space is < 272 the art height becomes (free − 32), width W − 32, contained | `onboarding-art-1..3`, `alt=""` (decorative) |
| Page title | title-1 (28/34/700) `text.strong`, centred, max 2 lines | left 16, width W − 32; bottom-anchored: a one-line title at 500–534 | page 1: h1 "Paxeer Wallet"; pages 2–3: h2 from wording slots `welcome.page2.title`, `welcome.page3.title` |
| Page support line | callout (16/21) `text.secondary`, centred, max width W − 64, max 2 lines | 8 below the title; bottom at the carousel bottom (542–584 for 2 lines) | page 1: "Pick how you want to manage your wallet on Paxeer Network."; pages 2–3: slots `welcome.page2.body`, `welcome.page3.body` (page 2 carries the "no seed phrase" promise of the managed-custody wallet) |
| Dot pager | `DotPager` (6.52) | dots 8, gap 8, centred; 16 below the carousel: 600–608 | 3 dots, `aria-hidden` |
| Consent footnote | footnote of `PinnedActions` (6.6) with a `FootnoteLink` | footnote 14/18 `text.tertiary`, centred, 12 above the primary: 628–646; the link is `action.text`, no underline, 44 hit by 13 transparent padding above and below | "By continuing you accept the " + link "Privacy Policy" → `/privacy/` |
| Primary | primary button (6.1), block | 48 x (W − 32); 658–706 | "Sign in with email or social"; no leading glyph; keeps the class `pax-wallet-choice` as a hook (no styling rule on it) |
| Secondary | secondary button (6.2), block; vertical button pair (6.5), gap 8 | 48 x (W − 32); 714–762 (bottom 16 above the bottom inset) | "Use a recovery phrase or key" |
| Bottom inset | — | 778–812 | — |

- Fixed: everything; nothing scrolls vertically. No tab bar, no header (step 0 of the onboarding frame, section 7.7).
- The keyboard never opens on this page.
- At W > 480 the column is 480 centred; at 320 wide the title wraps to 2 lines (its top moves up 34; the art shrinks by the rule above).
- `main[data-view="welcome"]` is the page root.

**Content.**

| Element | Source | Format and truncation |
|---|---|---|
| Managed-custody availability | `useWallet().embeddedAvailable`, `useWallet().configError` (`src/wallet/WalletProvider.tsx`) | — |
| Self-custody availability | `useWallet().localAvailable`, `useWallet().injected` | — |
| Busy | `useWallet().busy` | disables both buttons |
| Error | local `error` (from the `connectInjected` fallback "The wallet did not connect") or `useWallet().error` | error box (6.41), full text, no truncation |
| Primary tap | `setStep('embedded-signin')` (`pushState`) | — |
| Secondary tap | `setStep('self-custody')` (`pushState`) | — |
| Titles and bodies of pages 2–3 | the wallet's copy file (wording slots, section 8) | ≤ 2 lines each; copy is written to fit 2 lines at 320 |

**States.**

| State | Picture |
|---|---|
| Default | as the layout |
| Managed custody unavailable (`!embeddedAvailable`) | primary disabled (6.0) with its label unchanged; a footnote line 14/18 `text.secondary` replaces the consent footnote: "Unavailable — " + (`configError` ?? "The embedded wallet is not configured on this build."); the word "Unavailable" is in the DOM only in this state |
| Self-custody unavailable (`!localAvailable && injected.length === 0`) | secondary disabled; nothing else changes |
| Busy (`wallet.busy`) | both buttons disabled; the button that started the work shows the loading state (spinner 20) |
| Error | error box (6.41), W − 32, 16 above the consent footnote, overlaying the carousel bottom (z page + 1); dismissed by the next action |
| Loading (hydration) | not this view: `ShellWidget` shows its loader until `hydrated && ready`: `Spinner` 32 (6.46) centred on `surface.raised`, `aria-label="Loading wallet"` |
| Offline | layout unchanged; the offline `StatusPill` shows 8 above the primary's top (618–650), over the consent footnote |
| Empty, pending, success, failure | not applicable |

**Interactions.**
- Swipe left or right on the carousel moves one page (scroll-snap); no auto-advance; the dot pager follows the snapped page; dots do not react to taps.
- Primary → Embedded sign-in (push 350). Secondary → Self-custody options (push 350). "Privacy Policy" → `/privacy/` (full navigation).
- Focus order: carousel region (`role="region"`, `aria-roledescription="carousel"`, `aria-label="Introduction"`; each page `role="group"`, `aria-label="1 of 3"` …) → "Privacy Policy" → primary → secondary. Arrow keys inside the focused carousel move pages.
- Accessible names: "Sign in with email or social", "Use a recovery phrase or key". Focus is shown by the CSS `:focus-visible` ring (6.0), no script-drawn ring.
- Android hardware back on the welcome: default browser behaviour (leaves the app).

**Acceptance.**
1. The welcome shows the art, an h1 "Paxeer Wallet" in title-1, a support line, 3 dots, the consent footnote and two 343-wide buttons with bottoms at 706 and 762.
2. A swipe on the carousel moves one page and the active dot follows.
3. With the managed-custody wallet unconfigured the primary is disabled and "Unavailable — …" shows; otherwise "Unavailable" is absent from the DOM.
4. The "Privacy Policy" link has a 44-tall hit area and opens `/privacy/`.
5. At 320 wide nothing scrolls sideways and the title wraps to 2 lines.

## Embedded sign-in

**Purpose.** Sign in to the managed-custody wallet with a provider or with an emailed code.

**Layout — email step.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | onboarding frame header (7.7) | 44–88; back icon button at x 16, glyph 24, 44 hit; no step indicator | back, `aria-label="Back"` |
| Title | title-1, left aligned | 24 below the header: 112–146; left 16, width W − 32 | h1 "Sign in to Paxeer" |
| Support | callout `text.secondary`, max 2 lines | 8 below: 154–175 (1 line) | "One wallet across every Paxeer app — no seed phrase." |
| Provider buttons | provider sign-in `Button`: secondary button (6.2) 48 x (W − 32), pill, leading provider glyph 20 at inset 20, label centred; stacked, gap 8 | first 24 below the support line: 199–247, 255–303, 311–359, 367–415, 423–471 (five enabled) | "Continue with <provider>" with the provider's glyph |
| "or" divider | `OrDivider` | 24 tall, 16 below the last provider; footnote "or" `text.tertiary` centred with 12 sides; on each side a 1-tall filled bar `surface.control` to the column edge (no border utilities) | "or" |
| Email label | row-sub, visible | 8 above the field | "Email" |
| Email field | text field (6.21) | 56 x (W − 32), 16 below the divider | `#signin-email`, `type="email"`, placeholder "you@example.com" |
| Helper / error line | 6.25 | 8 below the field | error text (states) |
| Pinned primary | `PinnedActions` (6.6) | 48 x (W − 32); bottom 16 above the bottom inset (714–762) | "Send code" |

- Fixed: header and pinned area. Scrolls between them: title → email field. No tab bar.
- Keyboard open (email focused): the pinned "Send code" rides 8 above the keyboard (sections 4.3, 9.18); the email field stays 16 above it; the providers scroll out of view upward.
- No autofocus on the email step (section 7.2).

**Layout — code step** (content cross-fades 200 in place; the step is a history entry).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | as the email step | 44–88 | back → email step |
| Title | title-1 | 112–146 | h1 "Check Your Inbox" (exact text) |
| Support | callout `text.secondary` | 154–196 (2 lines) | "Enter the code we emailed you, or open the sign-in link on this device." + a second line: the email address in body-strong `text.primary`, end ellipsis at W − 32 |
| Code field | `TextField` variant `code`: 56 tall, value 22/28/600 tabular, letter-spacing 4, centred, at most 10 digits | 56 x (W − 32), 24 below the support | `#signin-code`, `aria-label="Email code"`, `inputmode="numeric"`, `autocomplete="one-time-code"`, placeholder "000000" |
| Error line | 6.25 | 8 below | error text |
| Pinned pair | `PinnedActions` + vertical button pair (6.5) | primary 48 at 658–706; text button (6.4) 44 hit centred at 738 (714–762) | "Verify code"; "Use a different email" |

- Keyboard open: the pinned pair rides 8 above the keyboard; the code field stays 16 above the primary.
- The code field autofocuses on entering the code step (it follows an explicit "Send code").

**Content.**

| Element | Source | Format |
|---|---|---|
| Provider list | `isSignInMethodEnabled(id)` from `src/wallet/sign-in-methods.ts` over `google`, `discord`, `github`, `apple`, `twitter` (the label of `twitter` is "X") | fixed order as listed; a disabled method is not drawn |
| Provider tap | `wallet.signInWithProvider(id)` (writes custody `'embedded'`, then redirects) | that button's loading state while pending |
| Email block | `isSignInMethodEnabled('email')` | divider, label, field and "Send code" are absent when false |
| Send | `wallet.sendEmailCode(email.trim())` | valid when `/^\S+@\S+\.\S+$/` |
| Verify | `wallet.verifyEmailCode(email, code)`, then `connectEmbedded` | valid when `/^\d{6,10}$/` |
| Errors | `localError ?? wallet.error` | full text, no truncation; `#signin-error`, `role="alert"` |
| Busy | `wallet.busy` | — |

**States.**

| State | Picture |
|---|---|
| Email empty | "Send code" disabled |
| Email invalid | "Send code" disabled; on blur or Enter: field stroke `status.danger` + error line "Enter a valid email address." (Enter still submits, so the line shows) |
| Sending | "Send code" loading (spinner 20); field read-only; providers disabled |
| Code sent | the code step |
| Code invalid format | "Verify code" disabled; Enter → error line "Enter the code from the email." |
| Verifying | "Verify code" loading; field read-only |
| Server refusal (`wallet.error`, for example "Token has expired or is invalid") | code field stroke `status.danger` + error line with the server text; stays on the code step |
| Provider redirect pending | that provider button loading; every other control disabled |
| No provider and no email enabled | empty state (6.48) in place of the buttons: disc 80 accent, title-3 "Sign-in is not available", callout `configError` or "No sign-in method is enabled on this build." |
| Offline | the offline `StatusPill` above the pinned area; a send fails into the error line with the provider's message |

**Interactions.**
- Back (header, edge swipe, hardware back) = `history.back()`; from the code step it returns to the email step with the email kept. "Use a different email" clears email and code and returns to the email step (`replaceState`).
- Enter in a field submits (guarded against IME composition).
- Focus order, email step: back → providers in order → email field → "Send code". Code step: back → code field → "Verify code" → "Use a different email".
- Names: field labels "Email", "Email code"; buttons "Send code", "Verify code", "Continue with <provider>"; `aria-invalid` and `aria-describedby="signin-error"` on a field in error.

**Acceptance.**
1. The email step shows h1 "Sign in to Paxeer", provider buttons 48 tall at 8 gaps, the "or" divider and a pinned "Send code" at 714–762.
2. "invalid" + Enter shows "Enter a valid email address." under the field; "Send code" is disabled.
3. A valid email reaches "Check Your Inbox" with `#signin-code` focused and the pinned "Verify code" / "Use a different email".
4. With the keyboard open the pinned button sits 8 above it.
5. A disabled sign-in method draws no button; with none enabled the empty state shows.

## Wallet setup

**Purpose.** Waits while the managed-custody wallet generates or binds its EVM account.

**Layout.** Shown by `ShellWidget` when `status === 'connecting'` (`<Onboarding initialStep="embedded-setup"/>`) or by
`Onboarding` when `wallet.status === 'connecting' && wallet.mode === 'embedded'`.

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Group | — | vertically centred in the viewport between the insets | — |
| Spinner | `Spinner` (6.46) | 32, `action.primary` | `aria-hidden` |
| Title | title-2 (24/30/700), centred | 24 below the spinner | "Setting up your wallet" |
| Body | callout `text.secondary`, centred, max W − 64 | 8 below | "Generating an EVM account and binding it to your sign-in." |
| Pinned (error only) | `PinnedActions`, primary | 714–762 | "Back to start" |

- Nothing scrolls. No header, no back, no tab bar; the step is written with `replaceState`. No keyboard.

**Content.**
- `wallet.status`, `wallet.mode`, `wallet.error` from `useWallet()`. The container is `role="status"`, `aria-live="polite"`, `aria-busy="true"` while loading. Texts are never truncated.

**States.**

| State | Picture |
|---|---|
| Loading (default) | spinner + title + body |
| Error (`wallet.error` set on this step) | spinner replaced by a tinted icon disc (6.35) 80 danger with an alert glyph 40; title "Setup did not finish"; error box (6.41) with `wallet.error` 24 below the body; pinned "Back to start" → `setStep('welcome')` (`replaceState`) |
| Success | status `ready` → `ShellWidget` renders the portfolio (cross-fade 200) |
| Offline | the offline `StatusPill` shows; the provider's error arrives through `wallet.error` |

**Interactions.**
- None while loading; back and hardware back are ignored (no history entry). In error: "Back to start" only.

**Acceptance.**
1. While connecting, a 32 spinner, "Setting up your wallet" and the body show, centred.
2. With `wallet.error` set, the danger disc, "Setup did not finish", the error box and a pinned "Back to start" show; the button returns to the welcome.

## Auth callback

**Purpose.** Finishes a provider sign-in at `/auth/callback/` (`src/app/auth/callback/page.tsx` → `CallbackClient.tsx`).
On mount it writes custody `'embedded'` (`custodyChoiceRepository.write('embedded')`), then renders
`<WalletProvider><CallbackInner/></WalletProvider>`.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Main | `main[data-view="auth-callback"]`, `min-height: 100dvh`, `surface.raised` | column W, centred | — |
| Loading group | `Spinner` 32 + title-2, centred vertically | as Wallet setup | title "Finishing sign-in"; no callout; spinner `aria-label="Finishing sign-in"` |
| Failure group | error page (9.11): tinted icon disc 80 danger + alert glyph 40; title-2; callout `text.secondary` max W − 64 | disc centre at 40 % of the viewport height; title 24 below the disc; callout 8 below | h1 "Sign-in failed"; the message |
| Pinned (failure) | `PinnedActions`, primary | 48 x (W − 32), 714–762 | "Try again" → `router.replace('/')`; no text button (the welcome is the only way out) |

- Nothing scrolls. No header, no tab bar, no keyboard.

**Content.**
- `status`, `error`, `configError` from `useWallet()`; `TIMEOUT_MS = 8000` → timed out.
- Message: `configError` → "Embedded wallet is not configured."; else `walletError`; else (signed out or timed out) "Sign-in did not complete. Please try again." Full text, no truncation.
- `status === 'ready'` → `router.replace('/')`.

**States.**
- Loading: spinner + "Finishing sign-in". Failure: as the layout. Success: redirect (no picture). Offline: failure after the 8 s timeout with the timeout message.

**Interactions.**
- "Try again" only. Focus moves to the h1 when the failure appears (`tabIndex=-1`, focus on mount). The message is `role="alert"`.

**Acceptance.**
1. While finishing, the 32 spinner labelled "Finishing sign-in" shows.
2. On failure: danger disc 80 centred at 40 % height, h1 "Sign-in failed", the message, and a pinned "Try again" at 714–762 that replaces to `/`.

## What's New

**Purpose.** Announces the features of `CURRENT_VERSION = '1.2.0'` once (`src/components/ui/WhatsNewModal.tsx`).

**Layout.** Bottom sheet (sections 4, 6.51), content-height detent, mounted in `ShellWidget` for the unlocked shell only.

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Scrim | `overlay.scrim` | full viewport, z 69 | tap dismisses |
| Sheet | bottom sheet `surface.base`, top radius 16, z 70 | width W; height = content, max 812 − 54 | `role="dialog"`, `aria-label="What's New"` |
| Grabber + header | 6.51 | grabber 28 x 4 at top 10; title-3 "What's New", cap top 28; close icon button (X glyph 20) centred at W − 28, 44 hit | close `aria-label="Close What's New"` |
| Version | footnote `text.tertiary`, centred | 4 below the title | "Version 1.2.0" |
| Items | 5 rows: tinted icon disc (6.35) 40 accent with a glyph 20 + text column (body-strong title, row-sub `text.secondary` description, max 2 lines) | rows 64 min, gap 8, inset 16; first row 24 below the version | Instant Swap, Discover Tokens, PNS Names, Portfolio Charts, Safer Approvals, each with its existing description and glyph |
| Pinned primary | `PinnedActions` inside the sheet | 48 x (W − 32); bottom 16 above the bottom inset | "Get started" with a trailing arrow glyph 20; carries `data-announcement-action` |

- The items scroll when the sheet reaches its max height; header and pinned button stay. No keyboard.

**Content.**
- Items: the constant list of `WhatsNewModal.tsx`; descriptions end-ellipsis after 2 lines. Persistence: `handleDismiss` → `announcementRepository.write(CURRENT_VERSION)`. Shown when `announcementRepository.read() !== CURRENT_VERSION`.

**States.**
- Shown; dismissed (unmounted). Item entrance staggered 40 ms per row; under reduced motion none.
- Never shown over the lock screen, onboarding or another sheet: it waits until the shell is the top surface.

**Interactions.**
- Close X, scrim tap, a drag down past 25 % of its height, Escape, history back and "Get started" each call `handleDismiss`.
- Focus moves to the sheet title on open, is trapped inside, and returns to the page on close.

**Acceptance.**
1. What's New is a bottom sheet with a grabber, the close X labelled "Close What's New", "Version 1.2.0", 5 rows and "Get started".
2. Each dismissal path writes the current version once; a reload does not show the sheet again.
3. The sheet's z-index is 70.

## PWA prompts (install, notification, update, offline pill)

**Purpose.** Four prompts from `src/components/pwa/PWAComponents.tsx`, driven by `usePWA()`
(`src/providers/PWAProvider.tsx`), mounted beside `WalletProvider` in `src/app/page.tsx`.

**Queue.** At most one of the install sheet and the notification sheet shows at a time; either shows only when the
unlocked shell is on a tab root with no sheet, dialog or onboarding step open; install first, notification after
the install sheet is closed (`usePromptQueue` in the same file).

**Layout — install sheet** (bottom sheet, content height).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Grabber | 6.51 | 28 x 4, top 10 | — |
| Disc | tinted icon disc (6.35) 56 accent, download glyph 32 | centred, 32 below the sheet top | — |
| Title | title-3, centred | 16 below the disc | "Install Paxeer Wallet" |
| Body | callout `text.secondary`, centred, max W − 64 | 8 below | non-iOS: "Add to your home screen for the best experience"; iOS: 'Tap the share button, then "Add to Home Screen"' |
| iOS steps (iOS only) | grouped list card (6.14) of 2 value rows 48: glyph 20 + body | 24 below the body | "1  Tap Share" (share glyph), "2  Add to Home Screen" (plus-square glyph) |
| Actions | vertical button pair (6.5) | 24 below; primary 48, then a text button 44 hit; bottom 16 above the bottom inset | non-iOS: "Install app" + "Not now"; iOS: only "Not now" (`aria-label="Dismiss installation prompt"`) |

**Layout — notification sheet** (bottom sheet, content height).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Grabber | 6.51 | 28 x 4, top 10 | — |
| Disc | tinted icon disc 56 accent, bell glyph 32 | 32 below the sheet top | — |
| Title | title-3, centred | 16 below | "Enable notifications" |
| Body | callout `text.secondary`, centred | 8 below | "Get alerts for transactions, price changes & more" |
| Error | error box (6.41) | 16 below the body, on failure only | "Notifications were allowed, but push setup failed. Please retry." |
| Actions | vertical button pair | 24 below | "Enable" (loading label "Enabling…", spinner 20) + text button "Not now" (`aria-label="Dismiss notification prompt"`) |

**Layout — update toast.** The action `Toast`: W − 32 x 56, radius 16, `action.primary` fill; refresh glyph 20 +
body-strong "A new version is ready" `action.on-primary` + a trailing text button "Refresh" in `action.on-primary`
(44 hit); no auto-hide; position by section 6.49 (16 above the tab bar, the pinned area or the inset).

**Layout — offline pill.** `StatusPill`: 32 tall, full radius, padding 12, fill `--color-status-warning-muted`,
wifi-off glyph 16 + row-sub-strong (15/600) "No connection" in `status.warning`; centred; bottom 8 above the highest of
the tab bar top, the pinned area top and the bottom inset; z 100; `pointer-events: none`; `role="status"`.

- The sheets do not scroll at content height; nothing in them opens the keyboard. The install path is also reachable in Settings through `InstallPrompt` (`src/pwa/InstallPrompt.tsx`); no floating install icon is drawn anywhere.

**Content.**

| Part | Source |
|---|---|
| Install | `showInstallPrompt`, `isStandalone`, `promptInstall`, `dismissInstallPrompt`; iOS by user agent (behaviour only) |
| Notification | `showNotificationPrompt && notificationPermission === 'default'`, `subscribePush`, `dismissNotificationPrompt` |
| Update | `updateAvailable`, `applyUpdate` |
| Offline | `navigator.onLine` + `online` / `offline` events |

- All texts fit one or two lines; none truncates.

**States.**
- Install: hidden when standalone or not offered; installing → "Install app" loading until the browser prompt resolves.
- Notification: default; subscribing (loading); failed (error box, buttons stay); done (sheet closes; toast slot "Notifications on").
- Update: shown until applied; "Refresh" loading while `applyUpdate` runs.
- Offline pill: shown offline, removed online (fade 200). Under the lock screen (z 110) the pill is hidden.

**Interactions.**
- Sheets: drag, scrim, Escape, history back and "Not now" → the matching dismiss function. Focus to the sheet title on open; back to the page on close.
- Toast: a swipe down hides it for this session (no persistence); "Refresh" → `applyUpdate()`.
- Pill: no interaction; announced once per change.

**Acceptance.**
1. The install and notification prompts are bottom sheets with a disc 56, title-3 and a vertical button pair; they never show together.
2. Neither sheet shows over a sheet, a dialog, onboarding or the lock.
3. An available update shows the toast "A new version is ready" with "Refresh" and no auto-hide.
4. Going offline shows a 32-tall "No connection" pill 8 above the tab bar or pinned area; it leaves when online.

## Offline

**Purpose.** Service-worker fallback page `/offline/` (`src/app/offline/page.tsx` → `src/pwa/OfflineFallback.tsx`,
metadata title "Offline - Paxeer Wallet"). Renders without the wallet providers and without network.

**Layout.** Error page (9.11).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Main | `main`, `min-height: 100dvh`, `surface.raised`, column W centred | — | — |
| Disc | tinted icon disc (6.35) 80 warning soft; wifi-off glyph 40 `status.warning`; `data-slot="status-disc"` | centre at 40 % of the viewport height | inline SVG glyph (no icon font, no network) |
| Title | title-2, centred | 24 below the disc | h1 "You are offline" |
| Body | callout `text.secondary`, centred, max W − 64 | 8 below | "Paxeer Wallet needs a connection to read your balances and sign. Nothing was sent while you were offline." |
| Pinned | link `<a>` with the primary look (6.1) | 48 x (W − 32), 714–762 | "Try again" → `SHELL_URL` (`src/pwa/caching.ts`) |

- Nothing scrolls. No header, no tab bar, no keyboard.

**Content.** Static texts above; no truncation.

**States.** One state (offline by definition). No loading, empty or error variants.

**Interactions.** The link is the only control; focus order: the link. No live region.

**Acceptance.**
1. `/offline/` shows a warning disc 80 at 40 % height, "You are offline", the body and a pinned "Try again" link at 714–762.
2. The page renders with the network off and loads no font or icon file.

## Privacy

**Purpose.** Static reading page `/privacy/` (`src/app/privacy/page.tsx`, metadata "Privacy Policy — Paxport").

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | pushed header (5.2), fixed, `surface.raised`, `overlay.glass` + blur 20 once scrolled | top inset + 44 | back chevron 24 at x 16 (44 hit, `aria-label="Back"`); nav-title "Privacy" |
| Title | title-1 | 24 below the header | h1 "Privacy Policy" |
| Date | footnote `text.tertiary` | 8 below | "Last updated: November 1, 2026" |
| Sections 1–10 | h2 title-3 (22/28/700), 32 above each section; h3 body-strong, 16 above; paragraphs body (17/22) `text.secondary`, 12 between paragraphs | inset 16 | the policy text, word for word as it stands |
| Lists | `ul` inside each `section`; bullet dot 6 `text.tertiary` at inset 4, text at inset 20, 8 between items | — | the policy's items |
| Section 5 table | grouped list card (6.14), one card per service; value rows (6.16) 48: label row-sub `text.secondary`, value row-sub-strong | 16 below the h3 | the table's rows, same cell text |
| Contact | `FootnoteLink` look inline (`action.text`) | 44 hit | mailto link |
| Bottom pad | — | 32 + bottom inset | — |

- The header is fixed; everything below scrolls. No tab bar, no keyboard. Column W with 16 sides, 480 centred on wide viewports.

**Content.** The text is unchanged word for word (`src/app/privacy/page.test.ts` and `recipient-disclosures.test.ts`
read it). Long values in the table wrap; nothing truncates.

**States.** One state, all static.

**Interactions.**
- Back: `history.back()` when there is history, else `location.replace('/')`. Focus order: back → the content links in order.

**Acceptance.**
1. `/privacy/` shows a pushed header with back and "Privacy", h1 "Privacy Policy" in title-1 and the date line.
2. Section 5's table renders as grouped cards with rows of 48.
3. On a cold load back goes to `/`.

## Self-custody options

**Purpose.** The second way in: create, restore, import, unlock the wallet already on this device, or connect a browser wallet.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | onboarding header (7.7) | 44–88 | back, `aria-label="Back"` |
| Title | title-1 (h1) | 112–146 | "Use your own keys" (slot `selfcustody.title`) |
| Support | callout `text.secondary`, max 3 lines | 8 below | "Your recovery phrase or key is encrypted on this device under a PIN. Only you can recover it." |
| Unlock row (Part C) | grouped list card (6.14) with one navigation row (6.15) 72, placed first | 24 below the support | shown when `hasLocalWallet`: "Unlock the wallet on this device" / the address in row form (section 8) |
| Group "This device" (Part C) | grouped list card of navigation rows 72 (9.14 option list: disc 40 + body-strong title + row-sub sub + chevron 16) | 24 below the support (or 24 below the unlock card) | "Create a new wallet" / "A new 12- or 24-word recovery phrase"; "Restore with a recovery phrase" / "12 or 24 words"; "Import a private key" / "A single account" |
| Footnote | footnote `text.tertiary` | 8 below the card, inset 16 | only when `!localAvailable`: "This browser cannot keep an encrypted wallet." |
| Group "Browser wallet" (Part A) | eyebrow (14/600 upper `text.secondary`) 24 above; grouped card of rows 72: wallet icon 40 (`detail.info.icon`, radius 10) + body-strong name + row-sub | — | one row per `wallet.injected`; sub "Connect the browser wallet you already hold the keys for."; the group is absent when empty |

- Header fixed; the content scrolls. No pinned area, no tab bar, no keyboard.

**Content.**
- `localAvailable`, `hasLocalWallet`, `localState.address`, `injected`, `busy`, `error` from `useWallet()`.
- Browser-wallet row → `connectInjected(detail.info.uuid)`, fallback error "The wallet did not connect".
- Unlock row → `connectLocal()` → the lock screen.
- Names end-ellipsis in one line; subs one line, end ellipsis.

**States.**
- Local unavailable: the three "This device" rows disabled (6.0); the footnote shows.
- No browser wallets: the "Browser wallet" group is absent.
- Busy: every row disabled; the tapped row shows `Spinner` 20 in place of its chevron.
- Error: error box (6.41) 16 below the support line.
- Wallet already on the device: the unlock row first; "Create a new wallet" and "Import a private key" disabled with the sub "Remove the wallet on this device first"; "Restore with a recovery phrase" stays enabled (a restore may replace).
- Loading, empty, offline: the page is static; offline shows the `StatusPill` at the bottom inset.

**Interactions.**
- A row pushes its flow (push 350); a browser-wallet row connects in place. Back → Welcome.
- Focus order: back → rows top to bottom. Each row is one button named title + ", " + sub.

**Acceptance.**
1. The welcome secondary opens "Use your own keys".
2. Every injected wallet is a 72 row that calls `connectInjected` with its uuid.
3. With a wallet on the device the unlock row is first, and create and import are disabled with "Remove the wallet on this device first".
4. With local storage unavailable the device rows are disabled and the footnote shows.

---

# Part B — lock and unlock

## Lock screen (PIN)

**Purpose.** Unlocks a locked session: a self-custody wallet, or a managed-custody session with a device lock.

**Layout.** `ShellWidget` branch `if (status === 'locked') return <LockScreen/>`, placed before the onboarding
branch. When the status turns `locked` while the shell is mounted (idle, hidden, age, manual, another page, pagehide;
wallet-library `session.ts`), the shell stays mounted under the lock with `inert` and `aria-hidden`, so its stack
and sheets stay where the person left them; on a cold start only the lock renders. Root `div[data-view="lock"]`.

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Surface | `LockScreen` (9.2) | full viewport, `surface.raised`, z 110 (`--z-lock`) | — |
| Brand mark | artwork slot `brand-mark` (6.58) 64 | 96 below the top inset: 140–204, centred | the wallet's mark; hidden when the viewport height is < 740, the avatar then starts 40 below the top inset (the keypad keeps its place) |
| Avatar | `Avatar` 40 (6.33) | 24 below the mark: 228–268, centred | initials or account glyph |
| Account name | body-strong `text.primary`, centred, one line | 8 below: 276–298; end ellipsis at W − 64 | account name |
| Prompt | callout `text.secondary`, centred; the h1 | 4 below: 302–323 | "Enter your PIN" |
| PIN field, six-digit variant (marker present) | `PinField` (9.1): 6 cells 44 x 56, radius 12, gap 8, row 304 wide, centred; `data-part="pin-field"` | 24 below: 347–403 | dots 14 `text.strong` |
| PIN field, single-field variant (marker absent) | `PinField` single-field variant for 6 to 12 digits (the passcode variant of 9.1): one field 56 tall, 304 wide, centred, radius 14, `surface.control`; dots 14 with gap 16, centred; `data-part="pin-field"` | 24 below: 347–403 | one dot per entered digit |
| Line | error line (6.25) or the `PinField` lockout line | 8 below: 411–429 | state text |
| Text button row | text buttons (6.4), muted | 8 below: hit 437–481; one button centred, or two buttons each centred in its half of W − 32 | "Forgot PIN?" (self-custody) or "Sign in again" (managed custody); in the single-field variant with a passkey enrolled, "Use passkey" in the left half and the other button in the right half |
| Keypad, six-digit variant | `Keypad` (9.1): 4 rows of 54, gap 8 = 240 tall; key (W − 48)/3 = 109 wide, radius 12, `surface.control`, pressed `surface.pressed` | bottom 16 above the bottom inset: 522–762 | 1–9; bottom row: passkey key (glyph 28, only when a passkey is enrolled) / 0 / delete (glyph 24) |
| Keypad, single-field variant | `Keypad` with the "Done" text key: same geometry | 522–762 | 1–9; bottom row: "Done" (text key, button 17/600, bottom-left, enabled from 6 digits) / 0 / delete (glyph 24, bottom-right; a long press clears) |

- Which variant shows: the six-digit marker (see "Six-digit marker" under Set PIN). Marker present → the six-digit variant with automatic submit at the 6th digit. Marker absent (a PIN set before this design may have 6 to 12 digits) → the single-field variant, submitted by "Done". The 6-cell field is never shown without the marker.
- Nothing scrolls. No system keyboard (the PIN takes no input focus, section 4.3). No tab bar, no header.

**Content.**

| Element | Source | Format |
|---|---|---|
| Mode | `useWallet().mode` (`'local'` or `'embedded'`) | — |
| PIN variant | `readSixDigitPinMarker()` | true → six-digit variant; false → single-field variant |
| Account name | `useWalletState()` account `name` (identity email, `wallet.info.name`, or the address) | email end ellipsis; an address in row form (section 8) |
| Passkey enrolled | `useWallet().localState.hasPasskey` (the device lock is shared, so the flag serves the managed-custody lock when the shared-lock case below passes) | — |
| Unlock | self-custody: `unlockLocalPin(pin)`; managed custody: `unlockEmbeddedPin(pin)` | — |
| Wait | `localState.waitSeconds` after `refreshLocalState()`; the wait follows `pinWaitSeconds` of wallet-library `pin.ts`: 0 below 5 failures, then 30 s at the 5th failure, 60 s at the 6th, 5 min at the 7th, 15 min at the 8th, 1 h from the 9th on | `PinField` lockout line: "Try again in m:ss" (h:mm:ss at ≥ 1 h), `status.danger`; the kit formats the seconds it is given and holds no ladder of its own |
| Errors | `VaultError.code`: `PIN_REFUSED`, `PIN_WAITING`, `SESSION_LOCKED`, `VAULT_REFUSED`; `wallet.error` | wording below |

**States.**

| State | Picture |
|---|---|
| Entering | six-digit: cells fill left to right, the current cell has a stroke 1.5 `action.primary`; single-field: one dot per digit, the field stroke 1.5 `action.primary`, at most 12 digits (further digits are ignored), "Done" disabled below 6 digits |
| Checking (6th digit entered, or "Done" tapped) | keypad disabled; the dots stay; `Spinner` 20 replaces the line text; `aria-busy="true"` |
| Wrong PIN (`PIN_REFUSED`) | both variants: every stroke `status.danger`, a shake of 3 x 8 over 300 ms, then the field clears; error line "Wrong PIN. Try again."; it counts as one failure in either variant |
| Lockout (`PIN_WAITING` or `waitSeconds > 0`) | both variants alike: keypad keys disabled (`text.disabled`), field empty; lockout line "Too many attempts. Try again in 0:30" in `status.danger`, counting down each second from the wait of the ladder; at 0 the keypad re-enables and the line clears |
| Other failure | error line with the `wallet.error` text; cells clear |
| Success | status `ready` → the lock fades out over 200 (reduced motion: a 120 cross-fade); the shell underneath is live again |
| Offline | unchanged (unlocking is local); the offline pill stays under the lock (z 100 < 110) |
| Loading, empty, pending | not applicable |

**Interactions.**
- Digit keys append; delete removes one digit; a long press on delete (500 ms) clears all. Six-digit variant: the 6th digit submits. Single-field variant: "Done" submits from 6 digits. Physical keyboard digits, Backspace and Enter work while the lock is open (Enter submits the single-field variant from 6 digits).
- Passkey key (six-digit variant) or "Use passkey" text button (single-field variant) → the passkey variant, which prompts at once.
- "Forgot PIN?" (self-custody): an action sheet (6.44, rows 56) opens over the lock without a history entry; closed by drag, scrim, Escape or "Cancel".
  - Phrase wallet (`localState.kind === 'phrase'`): row "Restore with recovery phrase" → Restore — phrase entered, rendered by `LockScreen` as `<Onboarding initialStep="restore-phrase" returnTo="lock"/>`; the restore replaces the wallet on this device after the destructive confirmation (see Restore).
  - Key wallet (`localState.kind === 'single-key'`): row "Import your private key" → Import — key entered with `returnTo="lock"`; the import replaces the wallet on this device after the destructive confirmation (see Import; precondition: the key import's replace path).
- "Sign in again" (managed custody): alert dialog (6.43): title-3 "Sign in again?", body "This device forgets the lock and the session. Your embedded wallet stays with your sign-in.", buttons "Sign in again" (primary) / "Cancel" (secondary) → `forgetEmbeddedSession()` → Welcome.
- Focus: on open, focus goes to the h1 prompt. Keypad keys are buttons named "1" … "9", "0", "Delete", "Use passkey", "Done". The PIN field is `role="img"`, `aria-label="PIN, n of 6 digits entered"` (six-digit) or `aria-label="PIN, n digits entered"` (single-field). The line is `aria-live="assertive"`.

**Acceptance.**
1. A stored self-custody wallet on reload shows the lock, not the welcome.
2. Brand mark 140–204, avatar 228–268, PIN field at 347–403, keypad keys 109 x 54 ending at 762; every key and button is ≥ 44 tall.
3. Marker present: 6 cells of 44 x 56; six digits submit with no button; a wrong PIN shakes and shows "Wrong PIN. Try again.".
4. Five wrong PINs disable the keypad with a red "Try again in 0:30" countdown; a sixth wrong PIN after it waits 1:00 — in either variant.
5. At a viewport height below 740 the brand mark is hidden and the avatar starts 40 below the top inset.
6. An idle lock covers an open send sheet; unlocking shows the same sheet again.
7. "Forgot PIN?" offers "Restore with recovery phrase" for a phrase wallet and "Import your private key" for a key wallet.
8. Managed custody "Sign in again" asks in a dialog, then shows the welcome.
9. Marker absent (named case "lock with an 8-digit PIN"): a wallet whose PIN has 8 digits shows the single field and the "Done" key; "Done" is disabled below 6 digits, and 8 digits + "Done" unlock it. The render check has no state for it: an 8-digit PIN cannot be set through this design, and the check's step kinds (click, fill, press, wait, pause, `reload`) cannot remove the marker.
10. Render check: view `lock` reached by restoring a wallet and a `reload` step shows `div[data-view="lock"]` with the six-digit variant.

## Lock screen (passkey)

**Purpose.** The same lock surface in its passkey variant, used when a passkey is enrolled. The platform prompt
starts once automatically on open (`unlockLocalPasskey()` or `unlockEmbeddedPasskey()`).

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Brand mark, avatar, name | as the PIN variant | same positions | — |
| Disc | tinted icon disc (6.35) 80 accent, passkey glyph 40 | 40 below the name: 338–418, centred | — |
| Title | title-2, centred (h1) | 24 below: 442–472 | "Unlock with passkey" |
| Line | error line (6.25) | 8 below | state text |
| Pinned | vertical button pair (6.5): primary + text button | primary 658–706; text button 714–762 | "Use passkey"; "Use PIN" |

- Nothing scrolls; no keypad in this variant; no keyboard.

**Content.** As the PIN variant; the method name is always "passkey" (the platform decides face or fingerprint).
For the managed-custody lock this variant is offered only when a passkey enrolled on the shared device lock unlocks
it (the case "passkey on the shared device lock" of the managed-custody lock tests); otherwise the managed-custody
lock shows the PIN variant only and no passkey key.

**States.**

| State | Picture |
|---|---|
| Prompting | primary loading (spinner 20) while the platform sheet is up |
| Cancelled (`CANCELLED`) | primary back to default; no error line; failure count unchanged |
| Failed (`REFUSED`, `UNAVAILABLE`, `PRF_UNAVAILABLE`, `PASSKEY_MISSING`) | error line "The passkey did not unlock the wallet."; count + 1; at 3 the PIN variant replaces this one with the line "Use your PIN." |
| Success | as the PIN variant |

**Interactions.**
- "Use passkey" → prompt again; "Use PIN" → PIN variant (cross-fade 200), in its six-digit or single-field form by the six-digit marker. Names as written. Focus on the h1 on open.

**Acceptance.**
1. With a passkey enrolled the lock opens in this variant and the prompt starts exactly once.
2. "Use PIN" swaps to the keypad; three failed prompts swap automatically with "Use your PIN.".
3. A cancelled prompt leaves no error line.

## Set PIN

**Purpose.** Chooses the 6-digit PIN that encrypts a new self-custody wallet (create, restore, import), and serves
Settings › Security for changing the PIN (`changeLocalPin(proof, nextPin)`) and for the device lock of a
managed-custody wallet (`setEmbeddedLock(pin)`), which is offered there and nowhere else.

**Layout.** Onboarding pushed page (step `'set-pin'`); the confirm sub-step is not a history entry.

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | onboarding header with `StepIndicator` (6.53) | 44–88 | back; segments of the calling flow |
| Title | title-2 (h1) | 24 below the header: 112–142 | enter: "Create a PIN"; confirm: "Confirm your PIN" |
| Sub | callout `text.secondary`, max 2 lines | 8 below: 150–192 | "6 digits. You use it to unlock this wallet on this device." |
| PIN field | `PinField` (9.1) | 32 below: 224–280 | dots |
| Line | helper / error line (6.25) | 8 below: 288–306 | state text |
| Keypad | `Keypad` (9.1), no passkey key | 522–762 | digits, delete |

- Nothing scrolls. No system keyboard. No tab bar.

**Device PIN variant.** When the device already has a lock (`useWallet().embeddedLock` is set), the flow does not set
a new PIN: the same page layout asks for the existing device PIN once. Title "Enter your device PIN"; sub "This device
already has a PIN. The new wallet uses it too."; no confirm sub-step. The field and keypad follow the six-digit marker
as on the lock screen: marker present → the 6-cell `PinField` with automatic submit at the 6th digit; marker absent →
the single-field variant (6 to 12 digits, one field 56 tall, 304 wide, radius 14) with the keypad whose bottom row is
"Done" (bottom-left, enabled from 6 digits) / 0 / delete (bottom-right, a long press clears). The entered PIN goes to
the flow's wallet call; `PIN_REFUSED` shows the wrong-PIN state of the lock screen ("Wrong PIN. Try again.") and
counts as one failure in either variant; `PIN_WAITING` shows the same lockout line by the same ladder. Entering an
existing PIN never changes the marker.

**Six-digit marker.** Every PIN set or changed through this design has exactly 6 digits. When a PIN is set or
changed — Set PIN in create, restore and import (also on the "Forgot PIN?" path), change PIN and the device lock in
Settings › Security — the wallet records a non-secret marker, outside the vault, that the device PIN has six digits.
It is written after the wallet call succeeds. Removing the wallet (`removeLocalWallet`) or the device lock
(`removeEmbeddedLock`, and `forgetEmbeddedSession`, which forgets the lock) clears it. The marker holds no PIN, no
digit and no hash, only the fact. Part B owns it in `src/wallet/pin-length-marker.ts`, which exports
`readSixDigitPinMarker(): boolean` and `writeSixDigitPinMarker(present: boolean): void`. Every other view group that
sets, changes, enters or removes a PIN (Settings › Security, the proof prompt's callers) builds on these two
functions and keeps no marker of its own.

**Content.**
- Rule: `isValidPin(pin)` of wallet-library `pin.ts`; the page sets exactly 6 digits (the code accepts 6–12, so a 6-digit PIN always passes the length test); repeats and runs are refused.
- Result: `onPin(pin)` to the flow; the PIN lives only in the flow host's component state, never in history or storage. After the flow's wallet call succeeds, `writeSixDigitPinMarker(true)`.

**States.**

| State | Picture |
|---|---|
| Enter | cells fill; the 6th digit validates |
| Refused by the rule | shake, cells clear, error line "Choose a PIN that is not a repeated digit or a sequence." |
| Confirm | title changes, cells clear (cross-fade 200) |
| Mismatch | shake, error line "The PINs did not match. Create it again.", back to Enter |
| Submitting (the flow's wallet call runs) | keypad disabled, cells full, `Spinner` 20 in the line with the footnote "Encrypting your wallet…" |
| Flow failure | error line with the flow's message; back to Enter (each Part C flow names its codes) |
| Device PIN wrong / waiting | as the lock screen's wrong-PIN and lockout states |

**Interactions.**
- Keypad as the lock screen (append, delete, long-press clear, physical keys). Back = history back to the previous flow step; from confirm, back returns to the enter sub-step. Names as the lock.

**Acceptance.**
1. Set PIN refuses 111111 and 123456 with the rule line.
2. A valid PIN asks to confirm; a mismatch restarts at "Create a PIN".
3. A match calls `onPin` once; after the wallet call succeeds `readSixDigitPinMarker()` returns true.
4. With a device lock already set, the page reads "Enter your device PIN", asks once and has no confirm step; without the marker it shows the single field and "Done".
5. PIN field at 224–280 and keypad at 522–762.
6. Removing the wallet or the device lock leaves `readSixDigitPinMarker()` false.

## Passkey opt-in

**Purpose.** After the self-custody wallet is created, restored or imported, offers a passkey as the second proof.
Shown only when `usePasskeySupport()` is true; skipped otherwise.

**Layout.** Explanation page (7.6), onboarding step `'passkey'`, no back (the wallet exists).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | `StepIndicator` only | 44–88 | — |
| Disc | tinted icon disc 80 accent, passkey glyph 40 | 40 below the header: 128–208 | — |
| Title | title-1, centred (h1) | 24 below: 232–266 | "Unlock with a passkey" |
| Callout | `text.secondary`, centred, max W − 64 | 12 below | "Use your face, fingerprint or device screen lock instead of typing your PIN." |
| Bullets | 2 rows: tinted icon disc 40 + body | 32 below, 16 between | "Your PIN still works as a backup."; "The passkey stays on this device." |
| Pinned | vertical button pair | 658–706, 714–762 | "Use passkey"; "Not now" |

- Nothing scrolls at 812; on shorter viewports the content scrolls under the fixed header and pinned pair. No keyboard.

**Content.**
- `usePasskeySupport()` (`src/wallet/use-passkey-support.ts`) returns `boolean | null` (null while checking) from `isPasskeySupported({credentials: navigator.credentials, PublicKeyCredential: window.PublicKeyCredential})`; it also gates the lock's passkey key and the proof prompt's passkey path.
- "Use passkey": `addLocalPasskey({kind: 'pin', pin})`, then `unlockLocalPin(pin)` (the vault locks the session after enrolment) → All done.
- "Not now" → All done.

**States.**
- Enrolling: primary loading. Cancelled: back to default, no message.
- Failed: error box (6.41) "The passkey was not added. You can add it later in Settings."; the primary label becomes "Try again"; "Not now" stays.
- Unlock after enrolment fails: error line; the primary "Continue" retries `unlockLocalPin(pin)`.

**Interactions.** Two buttons; back and hardware back do nothing (no back on this step). Focus on the h1 on entry.

**Acceptance.**
1. With passkeys supported, the opt-in follows the PIN step with disc 80, "Unlock with a passkey", two bullets and the pinned pair.
2. "Use passkey" calls `addLocalPasskey({kind:'pin',pin})` then `unlockLocalPin(pin)` and reaches All done.
3. Without passkey support the step and its step-indicator segment are absent.

## Proof prompt use

**Purpose.** The proof prompt (9.2) that every signing or protected action of the other view groups calls.

**Layout.** Bottom sheet (`ProofPrompt`, exported from `src/components/ui/primitives.tsx`), overlay id `proof`:
grabber 28 x 4; tinted icon disc 56 accent with the method glyph 32; title-3; callout reason (which action); primary 48
"Confirm with passkey"; text button "Use PIN" → `PinField` + `Keypad` in the same sheet (content swap, cross-fade 200).
Bottom 16 above the bottom inset.

**Content.**
- API: `requestProof({reason, hasPasskey}): Promise<VaultProof | null>` (`VaultProof` from wallet-library `vault.ts`).
- Passkey first when `localState.hasPasskey` and `usePasskeySupport()` is true, else the in-sheet PIN field and keypad from the start.
- The in-sheet PIN entry follows the six-digit marker (`readSixDigitPinMarker()`): present → the 6-cell `PinField` with automatic submit at the 6th digit and the keypad's passkey key where a passkey is available; absent → the single-field variant (6 to 12 digits) with the keypad whose bottom row is "Done" (bottom-left, enabled from 6 digits) / 0 / delete (bottom-right, a long press clears), and the passkey proof, where available, as a text button "Use passkey" centred 8 under the field's line.
- Resolves `{kind: 'passkey'}` or `{kind: 'pin', pin}`; the caller passes it to `changeLocalPin`, `addLocalPasskey`, `removeLocalPasskey`, `showLocalPhrase`, `showLocalKey`, `removeLocalWallet` or `removeEmbeddedLock`.

**States.**
- Passkey prompting: primary loading. PIN entry: as the lock screen, in either variant. A wrong PIN returns from the caller's call as `PIN_REFUSED`; the sheet shows the lock screen's wrong-PIN state in place, and it counts as one failure in either variant. `PIN_WAITING`: the same lockout line by the same ladder.
- Cancel (drag, X, scrim, history back): resolves `null`.

**Interactions.** Focus to the sheet title on open; trapped inside; back to the trigger on close.

**Acceptance.**
1. `requestProof` with a passkey enrolled opens the sheet on the passkey path; "Use PIN" swaps to the keypad in the same sheet.
2. A wrong PIN shows "Wrong PIN. Try again." inside the sheet; a dismissal resolves `null`.
3. Without the six-digit marker the in-sheet entry is the single field with "Done", and an 8-digit PIN resolves `{kind: 'pin', pin}`.

---

# Part C — create, restore, import, all done

Flow host: `Onboarding` with the steps `'create-phrase' | 'create-confirm' | 'restore-phrase' | 'import-key' | 'set-pin' |
'passkey' | 'all-done'`. The phrase, the key and the PIN live in one `useRef` of the flow host and are wiped on unmount
and on "Open wallet". Before the wallet call the host calls `holdOnboarding(true)`: `ShellWidget` keeps rendering
`Onboarding` while the hold is on, even though `status` becomes `ready`; the host calls `holdOnboarding(false)` on
"Open wallet" or on a failure that returns to the start.

Step indicator segments: create = 6 (phrase, pick 1, pick 2, pick 3, PIN, passkey); restore and import = 3 (entry,
PIN, passkey). The passkey segment is dropped when passkeys are unsupported. The PIN segment is the Set PIN page, or
its device PIN variant when the device already has a lock.

## Create — phrase shown

**Purpose.** Shows a new recovery phrase to write down.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | onboarding header + `StepIndicator` (segment 1 of 6) | 44–88 | back |
| Title | title-1 (h1) | 112–146 | "Your recovery phrase" |
| Callout | `text.secondary` | 8 below; 2 lines: 154–196 | "Write these words down in order and keep them offline. They are the only way to recover this wallet." |
| Word count | segmented selector (6.28), 2 segments | 36 tall, W − 32; 24 below: 220–256 | "12 words", "24 words" (default 12) |
| Warning | warning box (6.41) | 16 below | "Anyone with these words can take your funds. Never share them." |
| Grid | phrase word grid (9.4), read-only: 2 columns, gap 8, fields 44 tall, radius 12, index micro at inset 12, word at inset 40 | 16 below; 12 words = 6 rows = 284 tall; 24 words = 12 rows = 572 | the words |
| Cover | cover of 9.16: blur 12 + `overlay.glass`, eye glyph 24 + body-strong "Tap to reveal", centred | covers the grid exactly | — |
| Copy | secondary button (6.2), inline (min 120), centred | 16 below the grid | copy glyph 20 + "Copy" |
| Check row | checkbox (6.32) + body label, one 44 row | 24 below the copy button | "I wrote down my recovery phrase" |
| Pinned | `PinnedActions`, primary | 714–762 | "Continue" |

- Content scrolls between the fixed header and the pinned area (24 words always scroll). No keyboard. No tab bar.

**Content.**
- `generateLocalPhrase(words)` from `useWallet()`, called on entry with 12 and again on a count change. Words split on single spaces; numbered 1..n; never truncated (each field fits the longest list word at 320: (320 − 40)/2 − 40 = 100 ≥ 8 letters of body 17).
- Copy: `navigator.clipboard.writeText(phrase)`, cleared after 60 s where supported; toast slot "Copied".

**States.**

| State | Picture |
|---|---|
| Generating | grid of skeleton fields (6.45) in the field geometry; cover hidden; "Continue" disabled |
| Covered | cover on; copy disabled; checkbox disabled |
| Revealed | words visible (reveal 300); hidden again after 60 s or on leaving the page |
| Ready | revealed + checked → "Continue" enabled |
| Count changed | a new phrase; the cover back on; the checkbox cleared |
| Error (generation throws) | error box (6.41) in place of the grid with a trailing text button "Try again" |

**Interactions.**
- Tap the cover → reveal. Segmented selector → regenerate. Back → options (the phrase is wiped). "Continue" → phrase confirmed.
- Focus order: back → segmented selector → cover (button "Reveal recovery phrase") → "Copy" → checkbox → "Continue". The words are `aria-hidden` until revealed.

**Acceptance.**
1. Create shows the 12 / 24 selector, the warning box and a covered grid; "Continue" is disabled.
2. Tapping the cover shows 12 numbered words in 2 columns of 44-tall fields.
3. "Continue" enables only after the reveal and the checkbox.
4. Switching to 24 words calls `generateLocalPhrase(24)` and covers the grid again.

## Create — phrase confirmed

**Purpose.** Proves the phrase was written down: 3 random positions, in ascending order, one at a time (9.5).

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | header + `StepIndicator` (segments 2–4 of 6 for picks 1–3) | 44–88 | back |
| Title | title-1 (h1) | 112–146 | "Confirm your phrase" |
| Callout | `text.secondary` | 154–175 | "Pick the right word." |
| Prompt | title-3 | 32 below: 207–235 | "Word #n" (n = 1-based position) |
| Choices | 6 chips (6.26) in a 3 x 2 grid, each (W − 48)/3 x 44 (109 x 44 at 375), gap 8, radius full | 24 below: 259–355 | the right word + 5 other distinct words of the same phrase, shuffled |
| Pinned | none (a right pick advances) | — | — |

- Nothing scrolls at 812. No keyboard. No tab bar.

**Content.**
- Positions: 3 distinct indices drawn with `crypto.getRandomValues`, sorted ascending. Choices from the phrase held by the flow host. Words never truncate.

**States.**
- Right pick: the chip fills `--color-status-success-muted` for 300 ms, then the next pick (cross-fade 200).
- Wrong pick: the chip fills `--color-status-danger-muted` and shakes; it stays; the other chips stay usable.
- Done: → the PIN step. There is no skip.

**Interactions.**
- Chips are buttons named by their word. The prompt is `aria-live="polite"`; focus moves to the prompt on each new pick. Back → phrase shown (the picks reset).

**Acceptance.**
1. Confirm shows "Word #n" and six 109 x 44 chips; a wrong chip shakes and stays.
2. After three right picks the "Create a PIN" keypad page shows (or "Enter your device PIN" when the device already has a lock); finishing it calls `createLocalWallet(phrase, pin)`.

## Restore — phrase entered

**Purpose.** Restores a wallet from a 12- or 24-word phrase; also the way back in after a forgotten PIN on a phrase wallet.

**Layout.** Phrase entry (9.4).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | header + `StepIndicator` (1 of 3) | 44–88 | back |
| Title | title-1 (h1) | 112–146 | "Restore your wallet" |
| Callout | `text.secondary` | 154–175 | "Enter your recovery phrase." |
| Word count | segmented selector 12 / 24 | 36 tall; 24 below: 199–235 | default 12 |
| Paste | paste pill (6.24), right-aligned on its row | 32 drawn / 44 hit; 16 below | "Paste" |
| Grid | word fields (9.4), editable, 2 columns, 44 tall | 16 below | inputs `aria-label="Word n"` |
| Suggestions | up to 3 chips (6.26) above the keyboard | 44-hit row, 8 above the pinned area | prefix matches from the English word list |
| Error | error box (6.41) | 16 below the grid | "These words are not a valid recovery phrase." |
| Pinned | `PinnedActions`, primary | 714–762; rides 8 above the keyboard | "Import" |

- Header and pinned area fixed; the grid scrolls between them. With the keyboard open the focused field stays 16 above the pinned area (9.18).

**Content.**
- Word list: `@scure/bip39` English (as wallet-library `phrase.ts`). Per-word check on blur and on space; the whole phrase `validatePhrase(normalizePhrase(text))` when every field is full.
- Paste, or any input of text with whitespace into a field, splits the text into the fields from that field on and sets the count to 24 when more than 12 words arrive.
- Fields: `autocapitalize="none"`, `autocomplete="off"`, `spellcheck="false"`, `autocorrect="off"`.
- "Import" → the PIN step; then `restoreLocalWallet(phrase, pin)`.
- From the lock's "Forgot PIN?": the PIN step, then the destructive confirmation "Replace the wallet on this device?" (below), then `restoreLocalWallet(phrase, pin, true)`.

**States.**

| State | Picture |
|---|---|
| Empty | "Import" disabled |
| Unknown word | that field's stroke 1.5 `status.danger` + its index in `status.danger` |
| Checksum failure | the error box under the grid; "Import" disabled |
| Valid | "Import" enabled |
| `WALLET_EXISTS` (after the PIN), or the "Forgot PIN?" path | destructive confirmation (7.5): disc 56 danger, title-3 "Replace the wallet on this device?", callout "The wallet on this device is replaced by the one from this phrase.", destructive pair "Cancel" / "Replace" (gap 12) → `restoreLocalWallet(phrase, pin, true)` |
| `REPLACEMENT_CONFIRMATION_REQUIRED` | the same sheet with title "This phrase opens a different wallet", callout "The wallet on this device will be lost unless you hold its recovery phrase.", and a checkbox "I have the recovery phrase of the wallet on this device" gating "Replace" → `restoreLocalWallet(phrase, pin, true, true)` |
| Submitting | as Set PIN "Submitting" |
| Other failure | back to this page with an error box carrying `wallet.error` |
| Success | → Passkey opt-in, or All done |

**Interactions.**
- Space and Return move to the next field; Backspace in an empty field moves back. A suggestion chip fills the field and moves on.
- Back with any field filled → action sheet "Discard" (destructive) / "Keep editing" (5.4 rule 2). Back returns to the options, or to the lock when reached from "Forgot PIN?".
- "Cancel" in the replacement sheet closes it and returns to this page with the words kept.

**Acceptance.**
1. Pasting 12 valid words fills the grid and enables "Import".
2. A typo marks its field red; a bad checksum shows "These words are not a valid recovery phrase.".
3. Restoring over a different wallet asks with a checkbox-gated "Replace".
4. From "Forgot PIN?" the replacement confirmation always shows before the wallet is replaced, and back returns to the lock.
5. With the keyboard open the pinned "Import" sits 8 above it.

## Import — key entered

**Purpose.** Imports one account from a raw private key; also the way back in after a forgotten PIN on a key wallet.

**Layout.** Import form (9.14).

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header | header + `StepIndicator` (1 of 3) | 44–88 | back |
| Title | title-1 (h1) | 112–146 | "Import a private key" |
| Callout | `text.secondary` | 154–196 | "Paste the 64-character key of one account. It is encrypted on this device." |
| Key field | multiline text field (6.21), 120 growing to 200 | 24 below: 220–340 | `aria-label="Private key"`, `autocomplete="off"`; masked by default with the blur 12 of 9.16; trailing slot: paste pill, then an eye icon button 20 (44 hit, `aria-label="Show key"` / "Hide key") |
| Error line | 6.25 | 8 below | state text |
| Pinned | `PinnedActions`, primary | 714–762; rides 8 above the keyboard | "Import" |

- No name field: the wallet holds one self-custody account and names it by its address.
- Header and pinned area fixed; the form scrolls between them when the keyboard is open.

**Content.**
- Valid when `/^(?:0x)?[0-9a-fA-F]{64}$/`. "Import" → the PIN step; then `importLocalKey(key, pin)`.
- From the lock's "Forgot PIN?": the PIN step, then the destructive confirmation "Replace the wallet on this device?" with the callout "The wallet on this device is replaced by the one from this key.", then the key import's replace path; a key that opens a different wallet asks with the checkbox "I have the private key of the wallet on this device" gating "Replace".
- The key is never shown unmasked unless the eye is on; it never truncates.

**States.**

| State | Picture |
|---|---|
| Empty | "Import" disabled |
| Invalid (on blur or submit) | stroke `status.danger`; line "Enter a 64-character hexadecimal key." |
| `WALLET_EXISTS` (from the options) | error box (6.41) "A wallet is already on this device. Unlock it, or remove it in Settings first." with a trailing text button "Unlock it" → `connectLocal()` |
| Replacement (from "Forgot PIN?") | destructive confirmation sheet as above |
| `VAULT_REFUSED` | line "This key was refused." |
| Submitting | as Set PIN "Submitting" |
| Success | → Passkey opt-in, or All done |

**Interactions.**
- The paste pill fills the field; the eye toggles the mask. Back with text → "Discard" / "Keep editing". Back returns to the options, or to the lock when reached from "Forgot PIN?".

**Acceptance.**
1. A 63-character key shows "Enter a 64-character hexadecimal key." on submit.
2. The key field is masked by default and the eye reveals it.
3. A valid key reaches the PIN step and then calls `importLocalKey(key, pin)`.
4. From "Forgot PIN?" on a key wallet, the replacement confirmation shows before the wallet is replaced.

## Add or connect

**Purpose.** The same choices as "Use your own keys", offered from inside the wallet: the accounts sheet's pinned "Add or connect wallet" opens this page.

**Layout.**

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Header band | `SheetHeader` (6.50), pushed variant | 56; back 44 hit | nav-title "Add or connect wallet" |
| Group "This device" | the option list of "Self-custody options" (9.14): grouped list card of navigation rows 72 | first card 16 below the band, W − 32 | "Create a new wallet"; "Restore with a recovery phrase"; "Import a private key", each with its sub |
| Group "Browser wallet" | eyebrow 24 above; grouped card of rows 72 | — | one row per `wallet.injected`; absent when empty |
| Footnote | footnote `text.tertiary` | 8 below the last card, inset 16 | slot `accounts.add.switch-note`: "This device switches to the wallet you add. Sign out to return to the one you use now." |

- The page is one pushed page frame of the accounts sheet. Header band fixed; the content scrolls. No pinned area. No unlock row: the page is reachable only while no wallet is kept on this device.
- The accounts sheet shows its pinned "Add or connect wallet" (primary 48, block, pinned bottom action area 6.6) exactly when `useWallet().localAvailable && !useWallet().hasLocalWallet`.

**Content.** As "Self-custody options": the same component, the same rows, the same data.

**States.** Busy, error and no browser wallets as "Self-custody options". Offline: the rows stay enabled; the `StatusPill` shows.

**Interactions.**
- A device row opens its flow (create, restore, import) in the onboarding frame, full screen above the shell and the sheet, entered at the flow's first page. The flow's pages are the pages of this file; they are not sheet frames and have no address: the URL stays `?screen=accounts&page=add` while the flow is open.
- Back on the flow's first page returns to this page. Back on this page returns to the accounts sheet root.
- A browser-wallet row calls `connectInjected(detail.info.uuid)` in place.
- When the flow succeeds, the wallet provider selects the new wallet as the connection; "Open wallet" on "All done" closes the sheet and lands on `?screen=portfolio` (replaceState).

**Acceptance.**
1. With `localAvailable && !hasLocalWallet` the accounts sheet shows the pinned "Add or connect wallet"; with `hasLocalWallet` it is absent.
2. The button pushes `?screen=accounts&page=add`; the page shows the three device rows at 72 and the footnote.
3. A device row shows that flow's first page above the shell; back returns to the page with the URL unchanged.
4. After a completed flow, "Open wallet" shows `?screen=portfolio` with the sheet closed.

## All done

**Purpose.** Confirms the new self-custody wallet is ready (9.6).

**Layout.** Onboarding frame without back.

| Region | Component (brief section) | Size and spacing | Content |
|---|---|---|---|
| Disc | `success-art` = tinted icon disc 80 success with a tick 40 | 120 below the top inset: 164–244, centred | — |
| Title | title-1, centred (h1) | 24 below: 268–302 | "Your wallet is ready" |
| Callout | `text.secondary`, centred, max W − 64 | 12 below | "It is encrypted on this device and unlocks with your PIN." |
| Bullets | 2 rows: tinted icon disc 40 + body, 16 between | 32 below | "Keep your recovery phrase offline." (phrase wallet) or "Keep your private key offline." (key wallet); "The wallet locks itself after 5 minutes of inactivity." (the number from `localIdleMinutes`) |
| Pinned | `PinnedActions`, primary | 714–762 | "Open wallet" |

- Nothing scrolls at 812. No header, no back, no keyboard.

**Content.** `localState.kind`, `localIdleMinutes` from `useWallet()`.

**States.** One state. "Open wallet" → `holdOnboarding(false)`, `history.replaceState` to `?screen=portfolio`; the shell renders.

**Interactions.** One button; focus on the h1 on entry; back does nothing.

**Acceptance.**
1. All done shows the success disc 80 at 164–244, "Your wallet is ready" and "Open wallet".
2. "Open wallet" lands on `?screen=portfolio` and `history.state` holds no phrase, key or PIN.

## Parts

| Part | Views | What a task that builds this part must deliver |
|---|---|---|
| A | Splash, Welcome, Embedded sign-in, Wallet setup, Auth callback, What's New, PWA prompts, Offline, Privacy, Self-custody options (page and "Browser wallet" group) | the onboarding frame (header with back 44 and optional step indicator, content 24 below the header, pinned slot) and the step host with history (`history.state.onboarding`, `pushState` / `replaceState`, `popstate`; step names only); every view of the part at its numbers; token `--z-splash: 120`; the `ShellWidget` loader (Spinner 32, `aria-label="Loading wallet"`); the prompt queue; removal of the floating install icon and of the old sign-in and welcome-card styling rules (the class `pax-wallet-choice` stays as a hook); assets `onboarding-art-1..3` (W − 32 x 240 at 2x and 3x); unit cases: the welcome renders both ways in, a disabled primary and "Unavailable" without managed custody, back from step 1 returns to the welcome, history holds step names only, a browser-wallet row calls `connectInjected(uuid)`; render-check parts: `onboarding` and `wallet-shell` `main` → `main[data-view="welcome"]`, `primary-control` → `button.pax-wallet-choice`, `self-custody-control` = `button:has-text("Use a recovery phrase or key")`, `welcome-art` = `[data-slot="onboarding-art"] >> nth=0`; `auth-callback` `main[data-view="auth-callback"]` and `status` = `h1:has-text("Sign-in failed")`; `offline` `icon-card` → `main [data-slot="status-disc"]`; new `onboarding` states "sign-in page" and "self-custody options"; the stored geometry of these views recorded again at its existing widths in one pass |
| B | Lock screen (PIN), Lock screen (passkey), Set PIN with its device PIN variant, Passkey opt-in, Proof prompt use | the lock branch before the onboarding branch, the shell kept mounted under the lock (`inert`, `aria-hidden`), `holdOnboarding` in `ShellWidget`; `PinField`, `Keypad`, `ProofPrompt` (if the kit has not delivered them); `--z-lock: 110` if absent; `usePasskeySupport()`; the six-digit marker module `src/wallet/pin-length-marker.ts` with `readSixDigitPinMarker()` and `writeSixDigitPinMarker(present)`, written after every PIN set or change and cleared on removal of the wallet or the device lock; both PIN entry variants (six-digit with automatic submit, single-field with "Done") on the lock screen, the proof prompt and the device PIN page; unit cases: wrong PIN line and clear, `PIN_WAITING` countdown from `waitSeconds`, the passkey prompt once on open, 3 passkey failures switch to the PIN, managed-custody "Sign in again" calls `forgetEmbeddedSession`, Set PIN refuses 111111 and 123456, a set PIN writes the marker, removal clears it, the named case "lock with an 8-digit PIN" (marker absent: single field, "Done" disabled below 6 digits, 8 digits + "Done" unlock), a wrong PIN counts once in either variant, a mismatch returns to Enter, a match calls `onPin` once, and the case "passkey on the shared device lock" (`addLocalPasskey({kind:'pin',pin})` after `setEmbeddedLock(pin)`), whose result decides whether the managed-custody lock offers the passkey variant; the render check's one new step kind `reload` and the view `lock` (path `/wallet/`; steps restore a wallet with the 12-word test phrase of all-zero entropy and a valid test PIN, then `reload`; parts `main` = `div[data-view="lock"]`, `first-heading` = `h1`, `primary-control` = `button[aria-label="1"]`, `pin-field` = `[data-part="pin-field"]`) |
| C | Create — phrase shown, Create — phrase confirmed, Restore — phrase entered, Import — key entered, Add or connect, All done; Self-custody options "This device" group and unlock row; the lock's "Forgot PIN?" wiring | the accounts sheet's pinned "Add or connect wallet" with its condition, the page `add` registered for `accounts`, the return target `accounts` of the flow host, unit cases for the four acceptance lines of "Add or connect"; the flow host steps, the secrets ref and its wipe, the `holdOnboarding` calls, the `returnTo="lock"` path, the replacement confirmation sheets, the phrase word grid if the kit has not delivered it; unit cases: `generateLocalPhrase(12)` then `(24)`, "Continue" gated by reveal and checkbox, a wrong pick stays, 3 right picks reach the PIN step, the PIN calls `createLocalWallet(phrase, pin)`, a 12-word paste fills the grid, an unknown word marks its field, `REPLACEMENT_CONFIRMATION_REQUIRED` opens the sheet and its checkbox gates `restoreLocalWallet(phrase, pin, true, true)`, an invalid key line, `importLocalKey(key, pin)`, the device PIN variant when a device lock exists (six-digit or single-field by the marker), the marker written after create, restore and import (also on the "Forgot PIN?" path), the opt-in calls, "Open wallet" lands on `?screen=portfolio`, no secret in `history.state`; new `onboarding` render-check states "create phrase covered", "restore entry", "set PIN", "all done" with parts `first-heading` h1 and `primary-control` the pinned button; geometry recorded with Part B |

Part B uses Part A's frame; Part C uses Part A's frame and Part B's PIN pages.

## Preconditions

- The kit delivers `StatusPill`, `FootnoteLink`, `OrDivider`, `TextField` variant `code`, the action `Toast` (trailing text button, no auto-hide), the provider sign-in `Button` (secondary with a leading glyph slot whose loading state replaces the glyph), and the `PinField` lockout line that formats a wait in seconds given by its caller.
- The kit delivers the `PinField` single-field variant for 6 to 12 digits and the `Keypad` with a "Done" text key bottom-left in place of the passkey key (delete stays bottom-right).
- Settings › Security builds on `readSixDigitPinMarker()` and `writeSixDigitPinMarker(present)` of Part B for change PIN, the device lock and its removal, and for every entry of an existing PIN there.
- Settings › Security registers `security/pin` and `security/device-lock` as pages of `settings` and uses Set PIN there; the device lock of a managed-custody wallet is offered only there.
- Part C: the wallet provider's key import has a replace path (replace the wallet on this device from a key, with the same loss confirmation as the phrase restore), delivered before Part C is built; Part C uses it and changes no vault logic.
- The views of other groups call `requestProof` for every action that needs a proof.

## Slots for the wallet's own assets and wording

| Slot | Size | What fills it |
|---|---|---|
| `onboarding-art-1..3` (welcome pages) | W − 32 x 240 | the wallet's own illustrations, one per page |
| Welcome page titles and bodies | title-1 / callout, 2 lines each | page 1: "Paxeer Wallet" and its tagline; pages 2–3: wording slots `welcome.page2.*`, `welcome.page3.*` |
| Consent line under the pager | footnote 14/18 + 44-hit link | "By continuing you accept the Privacy Policy" (no checkbox gate) |
| Welcome primary and secondary wording | 48 / 48 | "Sign in with email or social" / "Use a recovery phrase or key" |
| `brand-mark` (splash, lock) | 64 | the wallet's shield mark |
| Provider sign-in glyphs | 20 | each sign-in provider's glyph from the wallet's icon set, with the wallet's labels |
| Setup loading wording | title-2 / callout | "Setting up your wallet" + its body |
| PIN entry | 6 cells 44 x 56 + keypad | `PinField` + `Keypad` (section 9.1) |
| Passkey art | disc 80 | tinted icon disc 80 accent with the wallet's passkey glyph 40 |
| Phrase page notice | warning box | "Anyone with these words can take your funds. Never share them." |
| `success-art` (all done) | disc 80 | tinted icon disc 80 success + tick 40 |
| Notification and install prompt art | disc 56 | tinted icon disc 56 accent + bell or download glyph 32 |
| What's New row glyphs | 20 | the existing glyphs of the five items |
| Account name field on import | — | not drawn: one self-custody account, named by its address |
| `accounts.add.switch-note` | footnote, max 2 lines | "This device switches to the wallet you add. Sign out to return to the one you use now." |
