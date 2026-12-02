# Wallet interface: open defects of first run, setup, lock and sign-in

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

### ENTRY-1
- severity: broken
- where: phone and desktop · first run · create, restore and import · "All done" step
- what: "Open wallet" on the last step does nothing; the person stays on "All done" and reaches the wallet only by reloading the page, which then shows the lock screen
- evidence: `apps/wallet/src/components/onboarding/Onboarding.tsx:119` (`onDone={() => undefined}`); `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx:91` (flow holds `first-run` while mounted); `apps/wallet/src/widgets/shell/ShellWidget.tsx:61` (shell never shown while the hold is `first-run`); `apps/wallet/src/widgets/walletSetup/machine.ts:561,564` (after `exit: 'done'` every further event is ignored)
- expected: "Open wallet" unmounts the setup flow, releases the first-run hold and shows the open wallet (portfolio) at once, unlocked, with no reload
- change: `apps/wallet/src/components/onboarding/Onboarding.tsx`, `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx`, `apps/wallet/src/widgets/walletSetup/machine.ts`, `apps/wallet/src/widgets/walletSetup/hold.ts`
- proof: case "first run create → Open wallet shows the shell" (and the same for restore and import) asserting the portfolio is mounted after one click; render `shell-setup` and `shell-d-setup` state done → after-open

### ENTRY-2
- severity: broken
- where: phone and desktop · first run · restore or import · failure notice "a wallet is already on this device" → "Unlock it"
- what: "Unlock it" locks the device wallet and, after the PIN is entered, the person is left on the setup page instead of the wallet
- evidence: `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx:259-262` (`provider.unlockExisting().then(onDone)`); `apps/wallet/src/widgets/walletSetup/provider.ts:66` (`unlockExisting: () => connectLocal()`); `apps/wallet/src/components/onboarding/Onboarding.tsx:119`
- expected: "Unlock it" leaves the setup flow, shows the lock screen for the existing wallet, and a correct PIN opens the wallet
- change: `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx`, `apps/wallet/src/widgets/walletSetup/provider.ts`, `apps/wallet/src/components/onboarding/Onboarding.tsx`
- proof: case "restore with an existing wallet → Unlock it → PIN → portfolio"; render `shell-setup` restore failure state

### ENTRY-3
- severity: broken
- where: phone and desktop · first run (welcome and "Use your own keys") · a wallet is already on this device but the last session was an e-mail/social account, or the person signed in with e-mail and signed out, or a social sign-in did not return
- what: there is no way back into the wallet on this device; "Use your own keys" offers only create, restore and import (each replaces the existing wallet); the only route is to type the whole recovery phrase and then refuse the replace prompt
- evidence: `apps/wallet/src/wallet/WalletProvider.tsx:505-510` (`leaveLocal` drops the device choice), `:653`, `:1008`, `:838-869` (cold start with no or embedded choice goes signed-out even with a device wallet); `apps/wallet/src/components/onboarding/Onboarding.tsx:135` (`deviceOptions` is never passed by any caller; `apps/wallet/src/widgets/shell/ShellWidget.tsx:66-69` renders `<Onboarding />` with no props); `apps/wallet/src/components/onboarding/SelfCustodyOptions.tsx:51-77`
- expected: when a wallet is on this device, welcome and "Use your own keys" show a first row "Unlock the wallet on this device" (subtitle: the account name and short address) that opens the lock screen; create, restore and import below it state that they replace that wallet; holding both an e-mail account and a device wallet lets the person switch between them without re-typing a phrase
- change: `apps/wallet/src/components/onboarding/Onboarding.tsx`, `apps/wallet/src/components/onboarding/SelfCustodyOptions.tsx`, `apps/wallet/src/components/onboarding/Welcome.tsx`, `apps/wallet/src/widgets/shell/ShellWidget.tsx`, `apps/wallet/src/wallet/WalletProvider.tsx`
- proof: cases "device wallet + signed out embedded → unlock row → lock → portfolio" and "cold start with choice embedded and a device wallet shows the unlock row"; render `onboarding` self-custody options with a device wallet present

### ENTRY-4
- severity: broken
- where: desktop · lock screen · "Forgot PIN?" → restore or import
- what: the reset flow runs inside the lock layer, but its replace, loss and discard prompts open beneath the lock and cannot be seen or clicked; the flow (always in replace mode) hangs on "Encrypting your wallet…"
- evidence: `apps/wallet/src/widgets/lock/LockScreen.tsx:141-153` (reset rendered inside the lock dialog, `replace`); `apps/wallet/src/widgets/lock/LockGate.tsx:82-131` (lock is a modal dialog in the top layer); `apps/wallet/src/widgets/walletSetup/Prompts.tsx:285-295,341-352,405-421` (desktop prompts use the overlay dialog, not the top layer); the phone prompts use the top-layer action sheet and work
- expected: every prompt of the setup flow opens above the lock on desktop as on phone (top-layer dialog), takes focus, and its buttons work
- change: `apps/wallet/src/widgets/walletSetup/Prompts.tsx`
- proof: case "desktop lock → Forgot PIN → restore → replace prompt is visible and Replace completes"; render `shell-d-lock` forgot-PIN restore with the replace prompt open

### ENTRY-5
- severity: broken
- where: desktop (fine pointer) · lock screen and set-PIN · PIN length not known (6–12 digits)
- what: no visible button submits the PIN; the keypad (with its Done key) is hidden on desktop, so the PIN can be sent only with the Enter key, which nothing tells the person
- evidence: `apps/wallet/src/widgets/lock/PinEntry.tsx:227-243` (Done exists only in the keypad); `apps/wallet/src/widgets/lock/hooks.ts` (`useShowKeypad` hides the keypad on a fine pointer)
- expected: on desktop a full-width primary button "Unlock" (lock) / "Continue" (set PIN) under the PIN field, disabled below 6 digits, enabled from 6 to 12; Enter does the same
- change: `apps/wallet/src/widgets/lock/PinEntry.tsx`, `apps/wallet/src/widgets/lock/LockScreen.tsx`
- proof: case "desktop lock with unknown length shows an Unlock button that submits"; render `shell-d-lock` default with 7 digits typed

### ENTRY-6
- severity: broken
- where: phone and desktop · lock screen after a reload, or right after create/restore/import
- what: a 6-digit PIN does not unlock by itself as it does after a PIN change; the lock treats the length as unknown and waits for Done/Enter (and on desktop, see ENTRY-5, shows no button)
- evidence: `apps/wallet/src/widgets/lock/provider-gaps.ts:42-49` (`existingPinLength` reads only the in-memory marker); `apps/wallet/src/widgets/lock/pin-marker.ts` (written only by `apps/wallet/src/widgets/security/ChangePinPage.tsx:58` and `apps/wallet/src/widgets/security/DeviceLockPage.tsx:42`); the provider already persists the format: `apps/wallet/src/wallet/WalletProvider.tsx:155,1297` (`pinFormat`), `:566-586` (`markPinFormatSix`)
- expected: the lock reads the stored PIN format from the provider (`wallet.pinFormat`); a six-digit PIN shows six dots and unlocks on the sixth digit, after reload and after setup alike
- change: `apps/wallet/src/widgets/lock/provider-gaps.ts`, `apps/wallet/src/widgets/lock/pin-marker.ts`, `apps/wallet/src/widgets/lock/LockScreen.tsx`
- proof: case "reload → lock shows six dots and unlocks on the sixth digit"; render `shell-lock` default after reload

### ENTRY-7
- severity: broken
- where: phone and desktop · lock screen of an e-mail/social account with a device lock · after five wrong PINs
- what: the wait after repeated wrong PINs is never shown; the PIN field stays open, each attempt is silently refused, and no countdown or reason appears
- evidence: `apps/wallet/src/widgets/lock/LockScreen.tsx:83-106` (on `PIN_WAITING` no line is set; the screen relies on `localState.waitSeconds`); `apps/wallet/src/wallet/WalletProvider.tsx:1096-1115` (`unlockEmbedded` refreshes `localState` only on success)
- expected: after the fifth wrong PIN the field is disabled and the line "Too many attempts. Try again in 0:30." counts down (then 1:00, 5:00, 15:00, 60:00), the same as for the device wallet
- change: `apps/wallet/src/wallet/WalletProvider.tsx`, `apps/wallet/src/widgets/lock/LockScreen.tsx`
- proof: case "embedded lock: five wrong PINs show the wait line and disable entry"; render `shell-lock` embedded waiting

### ENTRY-8
- severity: wrong-flow
- where: phone and desktop · settings "Sign out" with a device wallet
- what: "Sign out" only locks the wallet — the same as "Lock now"; the person stays on the lock screen and cannot reach the first-run choice
- evidence: `apps/wallet/src/wallet/WalletProvider.tsx:1049-1056` (local `signOut` calls `lockLocal`); `apps/wallet/src/widgets/settings/SettingsWidget.tsx:170-178`; `apps/wallet/src/widgets/security/SecurityPage.tsx:112,188`
- expected: "Sign out" leaves the wallet session and shows welcome with the "Unlock the wallet on this device" row (ENTRY-3); the wallet stays encrypted on the device; removing it from the device is a separate, confirmed action "Remove wallet from this device"
- change: `apps/wallet/src/wallet/WalletProvider.tsx`
- proof: case "device wallet → Sign out → welcome with unlock row"; render `onboarding` default after sign-out

### ENTRY-9
- severity: wrong-flow
- where: phone and desktop · lock screen
- what: the only exits are "Forgot PIN?" (device wallet) or "Sign in again" (e-mail account); there is no "Sign out", no "Use another account", no way to the first-run choice and no way to reach an e-mail account held beside a device wallet
- evidence: `apps/wallet/src/widgets/lock/LockScreen.tsx:155-176`, `:290-300` (Forgot sheet: only restore or import)
- expected: under the PIN entry a quiet text link "Use another account" opening a sheet with "Sign in with e-mail", "Use another wallet" (welcome) and "Remove wallet from this device" (confirmed, destructive)
- change: `apps/wallet/src/widgets/lock/LockScreen.tsx`, `apps/wallet/src/widgets/lock/wording.ts`
- proof: case "lock → Use another account → Sign in with e-mail reaches the e-mail form"; render `shell-lock` and `shell-d-lock` with the sheet open

### ENTRY-10
- severity: wrong-flow
- where: phone and desktop · create, restore or import while a wallet is already on the device
- what: the "replace the wallet on this device?" prompt appears only after the new phrase was shown and confirmed and the PIN was set twice; refusing it throws all of that away
- evidence: `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx:232-241` (prompt opened at `onPin` when `replace && !confirmed`, line 238)
- expected: the replace prompt opens as the first step, before a phrase is generated or a word typed; "Replace" continues, "Keep it" returns to the choice
- change: `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx`, `apps/wallet/src/widgets/walletSetup/machine.ts`
- proof: case "create with existing wallet opens the replace prompt before the phrase step"; render `shell-setup` create with the replace prompt

### ENTRY-11
- severity: wrong-flow
- where: phone and desktop · create · replace prompt refused
- what: the person is left on the PIN step with a "wallet already on this device" notice that has no "Unlock it" action, plus a second "PIN was not set" line from the PIN step itself
- evidence: `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx:250-257,335-345`; `apps/wallet/src/widgets/walletSetup/FinishSteps.tsx:41-54` (notice without action, `SetPinFlow` keeps its own failure line)
- expected: refusing returns to the first-run choice (or the add-account list); one notice at most, and every "already on this device" notice carries "Unlock it", as on restore and import
- change: `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx`, `apps/wallet/src/widgets/walletSetup/FinishSteps.tsx`
- proof: case "create → refuse replace → back on the choice, no double error"; render `shell-setup` create after refusing

### ENTRY-12
- severity: wrong-flow
- where: phone and desktop · create · set PIN · confirm step
- what: the back arrow on "Confirm your PIN" leaves the whole PIN step (to the phrase check) instead of returning to "Choose a PIN"
- evidence: `apps/wallet/src/widgets/lock/SetPinFlow.tsx:93-101` (back from confirm to enter only in the `page` presentation; setup uses `bare`); `apps/wallet/src/widgets/walletSetup/FinishSteps.tsx:53` (`onCancel={frame.onBack}`)
- expected: back on confirm clears the confirm field and shows "Choose a PIN"; back on "Choose a PIN" goes to the previous setup step
- change: `apps/wallet/src/widgets/lock/SetPinFlow.tsx`, `apps/wallet/src/widgets/walletSetup/FinishSteps.tsx`
- proof: case "setup PIN confirm → back shows the enter step"; render `shell-setup` create PIN confirm (the PIN step has never been rendered: add the state)

### ENTRY-13
- severity: wrong-flow
- where: phone and desktop · social sign-in started and abandoned (back button, closed provider page) or failed
- what: starting a social sign-in already drops the device-wallet choice and the callback page writes "e-mail account" before knowing the result, so coming back lands on welcome instead of the device wallet's lock
- evidence: `apps/wallet/src/wallet/WalletProvider.tsx:1001-1019` (`leaveLocal` and choice `embedded` written before the redirect); `apps/wallet/src/app/auth/callback/CallbackClient.tsx:19` (writes `embedded` on mount, unconditionally)
- expected: the choice changes only after the provider session is confirmed; an abandoned or failed round trip returns to the state before it (device wallet lock, or welcome)
- change: `apps/wallet/src/wallet/WalletProvider.tsx`, `apps/wallet/src/app/auth/callback/CallbackClient.tsx`
- proof: case "device wallet → social sign-in → callback error → lock of the device wallet"; render the callback error state

### ENTRY-14
- severity: wrong-flow
- where: phone and desktop · sign-in page · social button pressed, then back from the provider (page restored from the back-forward cache)
- what: the social buttons stay disabled with a spinner; the person must reload to try again
- evidence: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx:160-169` (`pending` reset only on error)
- expected: on `pageshow` (persisted) and on visibility return the pending state clears and every sign-in button works again
- change: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx`
- proof: case "pageshow persisted clears pending social state"; render `onboarding` sign-in page after return

### ENTRY-15
- severity: wrong-flow
- where: phone and desktop · sign-in by code · code step
- what: "Resend code" has no cooldown; it can be pressed repeatedly, gives no "sent" confirmation timer, and shows the provider's raw text when the provider refuses
- evidence: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx:182-196`
- expected: after send and each resend the link reads "Resend code in 0:30" (disabled, counting down), then "Resend code"; a refused resend shows "Too many requests. Try again in a minute."
- change: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx`, `apps/wallet/src/i18n` catalogue entries for these lines
- proof: case "resend disabled for 30 s with countdown"; render `onboarding` code step just after send

### ENTRY-16
- severity: wrong-flow
- where: phone and desktop · sign-in by code · pasting a code with a space or dash ("123 456", "123-456")
- what: the pasted code is refused as invalid and does not submit
- evidence: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx:36` (`/^\d{6,10}$/`), `:172-179` (no normalisation before the check and auto-submit)
- expected: everything except digits is stripped on input and paste; the field shows the digits only and submits at the code length
- change: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx`
- proof: case "paste '123 456' submits 123456"

### ENTRY-17
- severity: wrong-flow
- where: phone and desktop · sign-in by code · expired code
- what: an expired code and a wrong code show the same line, so the person keeps retyping an expired code instead of requesting a new one
- evidence: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx:143-158` (fixed `codeRejected` line for every failure)
- expected: wrong code: "That code is not right. Check it and try again."; expired code: "This code has expired." with the resend link focused
- change: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx`
- proof: cases for both failures; render `onboarding` "invalid code error" and a new "expired code" state

### ENTRY-18
- severity: wrong-flow
- where: phone and desktop · after a code or social sign-in · "Setting up your wallet" page
- what: the page waits without end: no cancel, no back and no time limit; on failure it still shows the "while waiting" text above the error
- evidence: `apps/wallet/src/components/onboarding/WalletSetup.tsx:303,306` (waiting body shown in the failed state, raw error), no timeout or cancel in the file
- expected: after 20 s the page shows "This is taking longer than usual." with "Try again" and "Back to sign-in"; the failed state shows only the failure title, a plain reason and those two buttons
- change: `apps/wallet/src/components/onboarding/WalletSetup.tsx`
- proof: case "embedded setup times out to try-again"; render the embedded setup waiting and failed states

### ENTRY-19
- severity: wrong-flow
- where: phone and desktop · reload in the middle of first run (e-mail form, code step, "Use your own keys")
- what: every reload returns to welcome; a person waiting for a code loses the code step and the typed e-mail
- evidence: `apps/wallet/src/components/onboarding/use-onboarding-step.ts:234` (initial step written over the history state on mount); `:238` (popstate counts forward navigation as back)
- expected: a reload restores the step held in the history state (e-mail entered, code step with the address shown); forward navigation does not change the back count
- change: `apps/wallet/src/components/onboarding/use-onboarding-step.ts`
- proof: case "reload on the code step keeps the code step"; case "forward navigation keeps the count"

### ENTRY-20
- severity: wrong-flow
- where: phone and desktop · `/account`, `/account/history`, `/account/plan` opened while the wallet loads or is locked
- what: the page shows "Sign in to wallet" while the wallet is only loading or locked; no lock screen is offered on these pages, and leaving them locks the device wallet
- evidence: `apps/wallet/src/app/account/page.tsx:20` (any status other than ready shows the signed-out page), same in `apps/wallet/src/app/account/history/page.tsx` and `apps/wallet/src/app/account/plan/page.tsx`; `apps/wallet/src/app/account/layout.tsx` (own provider, no lock gate)
- expected: loading shows the wallet loader; locked shows the lock screen and returns to the same page after unlock; only signed-out shows "Sign in to wallet"
- change: `apps/wallet/src/app/account/layout.tsx`, `apps/wallet/src/app/account/page.tsx`, `apps/wallet/src/app/account/history/page.tsx`, `apps/wallet/src/app/account/plan/page.tsx`
- proof: case "account page while locked shows the lock"; render `/account` locked

### ENTRY-21
- severity: wrong-flow
- where: phone and desktop · e-mail/social account without a device lock
- what: the account is never offered a PIN or passkey during first run and never locks by timer, by control or by reload, while the device wallet always does
- evidence: `apps/wallet/src/widgets/lock/LockGate.tsx:27` (`lockable` only when the embedded account has a device lock); `apps/wallet/src/widgets/walletSetup/provider.ts:431`
- expected: after the first e-mail/social sign-in the person is offered "Protect this device with a PIN" (with "Not now"); "Lock now" and the palette "Lock wallet" are hidden while nothing can lock
- change: `apps/wallet/src/components/onboarding/WalletSetup.tsx`, `apps/wallet/src/widgets/lock/LockGate.tsx`
- proof: case "embedded first sign-in offers the device PIN"; case "Lock wallet hidden without device lock"

### ENTRY-22
- severity: wrong-flow
- where: phone and desktop · lock screen and proof prompt of an e-mail/social account
- what: the passkey button depends on whether the device wallet has a passkey, not the e-mail account; it appears where it cannot work and is missing where it can
- evidence: `apps/wallet/src/widgets/lock/LockScreen.tsx:51`; `apps/wallet/src/widgets/lock/proof.tsx:133`
- expected: the passkey choice reflects the passkey of the account being unlocked
- change: `apps/wallet/src/widgets/lock/LockScreen.tsx`, `apps/wallet/src/widgets/lock/proof.tsx`
- proof: case "embedded lock without passkey shows no passkey button while the device wallet has one"

### ENTRY-23
- severity: wrong-flow
- where: phone and desktop · lock screen · passkey unlock unavailable (device or browser without the needed passkey extension)
- what: an unavailable passkey is retried up to three times with the generic "could not unlock" line before falling back to the PIN
- evidence: `apps/wallet/src/widgets/lock/LockScreen.tsx:108-128` (UNAVAILABLE and PRF_UNAVAILABLE counted like refusals)
- expected: cancelled: stay silently with the passkey button; refused: "Passkey not accepted. Try again or use your PIN."; unavailable: switch to the PIN at once with "Passkey unlock is not available on this device."
- change: `apps/wallet/src/widgets/lock/LockScreen.tsx`, `apps/wallet/src/widgets/lock/wording.ts`
- proof: cases per error code; render `shell-lock` passkey unavailable

### ENTRY-24
- severity: wrong-flow
- where: phone and desktop · setup passkey offer and passkey settings
- what: adding a passkey asks for proof with the reason of the device lock, so the proof prompt shows the wrong title and text
- evidence: `apps/wallet/src/widgets/lock/PasskeyOptIn.tsx:194` (`requestProof('device-lock')`)
- expected: the proof prompt reads "Confirm to add a passkey" (reason `add-passkey`)
- change: `apps/wallet/src/widgets/lock/PasskeyOptIn.tsx`
- proof: case "passkey opt-in requests proof with add-passkey"

### ENTRY-25
- severity: wrong-flow
- where: phone and desktop · lock screen while the passkey support check runs
- what: the lock body is empty (no PIN field, no passkey button, no loader) until the check returns
- evidence: `apps/wallet/src/widgets/lock/LockScreen.tsx:194`
- expected: the PIN entry shows at once; the passkey button joins when the check succeeds
- change: `apps/wallet/src/widgets/lock/LockScreen.tsx`
- proof: case "lock renders PIN entry before the passkey check resolves"

### ENTRY-26
- severity: wrong-flow
- where: phone and desktop · lock screen · "Forgot PIN?" → restore or import inside the lock
- what: the reset flow is the full first-run page (brand header, footer, full-height page) inside the lock layer: a second header over the lock
- evidence: `apps/wallet/src/widgets/walletSetup/SetupFrame.tsx:331` (first-run host renders the full frame); `apps/wallet/src/widgets/lock/LockScreen.tsx:141-153`
- expected: inside the lock the flow uses the lock's own frame (one header, the lock's close/back)
- change: `apps/wallet/src/widgets/walletSetup/SetupFrame.tsx`, `apps/wallet/src/widgets/lock/LockScreen.tsx`
- proof: render `shell-lock` and `shell-d-lock` forgot-PIN restore entry

### ENTRY-27
- severity: wrong-flow
- where: phone and desktop · setup confirm step reached without a phrase (reload or deep return)
- what: the step shows the phrase reveal again, but its Continue does nothing
- evidence: `apps/wallet/src/widgets/walletSetup/PhraseSteps.tsx:299`
- expected: without a phrase the flow returns to the first step of create
- change: `apps/wallet/src/widgets/walletSetup/PhraseSteps.tsx`
- proof: case "confirm without phrase returns to create start"

### ENTRY-28
- severity: wrong-flow
- where: phone and desktop · social sign-in callback · failure → "Try again"
- what: "Try again" goes to the app root instead of back to the sign-in page; the callback waits a fixed 8 s with no visible progress text
- evidence: `apps/wallet/src/app/auth/callback/CallbackClient.tsx:14,36`
- expected: "Try again" opens the sign-in page (e-mail and social buttons); the waiting state reads "Finishing sign-in…"
- change: `apps/wallet/src/app/auth/callback/CallbackClient.tsx`
- proof: render the callback waiting and error states

### ENTRY-29
- severity: inconsistent
- where: phone and desktop · every error line of first run, sign-in, callback, injected connect and sign-out
- what: raw provider or internal English text is shown to the person (e.g. "the wallet request failed")
- evidence: `apps/wallet/src/wallet/WalletProvider.tsx:267`; `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx:53-55,118`; `apps/wallet/src/components/onboarding/Onboarding.tsx:78`; `apps/wallet/src/components/onboarding/SelfCustodyOptions.tsx:207`; `apps/wallet/src/components/onboarding/WalletSetup.tsx:306`; `apps/wallet/src/components/onboarding/Welcome.tsx:77`; `apps/wallet/src/app/auth/callback/CallbackClient.tsx:53`
- expected: each failure maps to a short catalogue line in the chosen language ("Could not connect. Try again."); raw text only in the console
- change: the paths above (provider part in `apps/wallet/src/wallet/WalletProvider.tsx`)
- proof: cases per error source asserting no raw text; render `onboarding` invalid code error

### ENTRY-30
- severity: inconsistent
- where: phone and desktop · lock screen, set PIN, passkey offer, proof prompt, create/restore/import
- what: these views are in English only, while welcome and sign-in follow the chosen language (ten languages)
- evidence: `apps/wallet/src/widgets/lock/wording.ts` (English only, "move into the catalogue later"); `apps/wallet/src/widgets/walletSetup/wording.ts`; also `apps/wallet/src/widgets/shell/ShellWidget.tsx:53` ("Loading wallet"), `apps/wallet/src/components/onboarding/Welcome.tsx:15,128`, `apps/wallet/src/app/layout.tsx:38` (`lang="en"` fixed)
- expected: every line comes from the language catalogue; `lang` follows the chosen language
- change: `apps/wallet/src/widgets/lock/wording.ts`, `apps/wallet/src/widgets/walletSetup/wording.ts`, `apps/wallet/src/widgets/shell/ShellWidget.tsx`, `apps/wallet/src/components/onboarding/Welcome.tsx`, `apps/wallet/src/app/layout.tsx`
- proof: render `shell-lock` and `shell-setup` in a second language

### ENTRY-31
- severity: inconsistent
- where: phone and desktop · error lines of sign-in vs lock and PIN
- what: sign-in errors are red (danger), lock and PIN errors are amber (warning)
- evidence: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx:61-68`; `apps/wallet/src/widgets/lock/PinEntry.tsx:212,260-263`
- expected: an input error is `text-pax-danger` everywhere; warning is kept for waits and cautions
- change: `apps/wallet/src/widgets/lock/PinEntry.tsx`
- proof: render `shell-lock` wrong PIN next to `onboarding` invalid code error

### ENTRY-32
- severity: inconsistent
- where: phone and desktop · create · PIN step and passkey step
- what: these steps have a small centred h2 title, while every other setup step has a large left-aligned h1 title
- evidence: `apps/wallet/src/widgets/lock/SetPinFlow.tsx:108-114`; `apps/wallet/src/widgets/lock/PasskeyOptIn.tsx:244`; `apps/wallet/src/widgets/walletSetup/SetupFrame.tsx:170` (step title)
- expected: in the setup presentation the PIN and passkey steps use the same h1 step title (large, left-aligned) and subtitle as the phrase steps
- change: `apps/wallet/src/widgets/lock/SetPinFlow.tsx`, `apps/wallet/src/widgets/lock/PasskeyOptIn.tsx`
- proof: render `shell-setup` create PIN and passkey steps beside the phrase step

### ENTRY-33
- severity: inconsistent
- where: phone and desktop · first-run frame vs setup frame
- what: the two frames differ: back icon `size-4` vs `size-icon-sm`, step indicator margin `mr-[34px]` vs `mr-hit`, card morph between steps only in first run
- evidence: `apps/wallet/src/components/onboarding/OnboardingFrame.tsx` (back link, indicator); `apps/wallet/src/widgets/walletSetup/SetupFrame.tsx:239,250-263`
- expected: one back control (`size-icon-sm` icon, 44 px hit area), one indicator margin (`mr-hit`), the same step transition in both
- change: `apps/wallet/src/components/onboarding/OnboardingFrame.tsx`
- proof: render `onboarding` sign-in page and `shell-setup` create side by side

### ENTRY-34
- severity: inconsistent
- where: desktop · lock screen vs proof prompt
- what: the proof prompt has Cancel and Confirm buttons, the lock has no button at all for a variable-length PIN (see ENTRY-5)
- evidence: `apps/wallet/src/widgets/lock/proof.tsx:196-209`; `apps/wallet/src/widgets/lock/LockScreen.tsx`
- expected: same desktop footer pattern: primary action button under the PIN field in both
- change: `apps/wallet/src/widgets/lock/LockScreen.tsx`
- proof: render `shell-d-lock` default

### ENTRY-35
- severity: inconsistent
- where: desktop · "Use your own keys" and sign-in lists
- what: single rows inside a grouped list carry their own `desktop:bg-pax-control` fill, so the group shows mixed row fills
- evidence: `apps/wallet/src/components/onboarding/SelfCustodyOptions.tsx:233,254`; `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx:99`
- expected: rows take the group's fill; no per-row fill override
- change: `apps/wallet/src/components/onboarding/SelfCustodyOptions.tsx`, `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx`
- proof: render `d-onboarding` self-custody options

### ENTRY-36
- severity: inconsistent
- where: phone and desktop · create · PIN step failure
- what: a failed PIN write shows two error lines (the setup notice and the PIN step's own "PIN was not set")
- evidence: `apps/wallet/src/widgets/walletSetup/FinishSteps.tsx:53-54`; `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx:335-345`
- expected: one error line under the PIN entry
- change: `apps/wallet/src/widgets/walletSetup/FinishSteps.tsx`
- proof: case "PIN write failure shows one line"

### ENTRY-37
- severity: inconsistent
- where: phone and desktop · setup with a device lock (e-mail account) · device PIN step
- what: the device-PIN variant asks a 6–12 digit PIN once with a Continue button and no confirmation, while the wallet PIN is asked twice
- evidence: `apps/wallet/src/widgets/walletSetup/FinishSteps.tsx:59-93`
- expected: both PIN steps use the same enter-then-confirm flow
- change: `apps/wallet/src/widgets/walletSetup/FinishSteps.tsx`
- proof: render `shell-setup` device-PIN step

### ENTRY-38
- severity: polish
- where: phone and desktop · lock wait line
- what: the wait line has no closing full stop, unlike every other sentence
- evidence: `apps/wallet/src/widgets/lock/wording.ts` (`waiting`)
- expected: "Too many attempts. Try again in 0:30."
- change: `apps/wallet/src/widgets/lock/wording.ts`
- proof: render `shell-lock` waiting

### ENTRY-39
- severity: polish
- where: phone and desktop · sign-in buttons
- what: buttons carry an `aria-label` that repeats (or differs from) their visible text
- evidence: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx:224,303`
- expected: the visible text is the accessible name; no extra `aria-label`
- change: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx`
- proof: accessibility snapshot of the sign-in page

### ENTRY-40
- severity: polish
- where: phone · welcome carousel
- what: the slide label "1 of 3" is English in every language
- evidence: `apps/wallet/src/components/onboarding/Welcome.tsx:128`
- expected: the label comes from the catalogue
- change: `apps/wallet/src/components/onboarding/Welcome.tsx`
- proof: render `onboarding` default in a second language

### ENTRY-41
- severity: polish
- where: phone and desktop · first run
- what: the first-run hold is read only by a watcher mounted inside the signed-in shell, so it has no effect during first run (dead code)
- evidence: `apps/wallet/src/components/onboarding/first-run-hold.ts`; `apps/wallet/src/widgets/shell/InterfaceGate.tsx:57`
- expected: one hold (the setup hold) drives first run; remove the unused one
- change: `apps/wallet/src/components/onboarding/first-run-hold.ts`, `apps/wallet/src/components/onboarding/OnboardingFrame.tsx`
- proof: case suite of first run still green

### ENTRY-42
- severity: wrong-flow
- where: phone · accounts sheet · add account → create, restore or import
- what: closing the sheet (swipe down, close, Escape) in the middle of a flow discards what was entered without asking; on desktop the same flow in the window layer asks first
- evidence: `apps/wallet/src/widgets/accounts/AddAccount.tsx:52-62` (setup mounted in the sheet, no window layer); `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx:166-191,268` (discard guard only inside a window layer)
- expected: with something entered, closing the sheet opens "Discard this setup?" (Discard / Keep going), as on desktop
- change: `apps/wallet/src/widgets/accounts/AddAccount.tsx`
- proof: case "phone add-account sheet close with phrase typed opens discard"; render accounts add sheet with discard prompt

### ENTRY-43
- severity: wrong-flow
- where: phone and desktop · accounts · add account → create, restore or import with a device wallet present
- what: adding an account runs the setup in replace mode, so "add" offers to replace the existing device wallet instead of adding a second account
- evidence: `apps/wallet/src/widgets/accounts/AddAccount.tsx:58` and `apps/wallet/src/widgets/accounts/setupWindow.tsx:80` (`replace={hasLocalWallet}`)
- expected: add-account creates or imports an additional account beside the existing one; replacing is offered only from first run or the lock's "Forgot PIN?"
- change: `apps/wallet/src/widgets/accounts/AddAccount.tsx`, `apps/wallet/src/widgets/accounts/setupWindow.tsx`
- proof: case "add account with existing wallet does not show the replace prompt"

### ENTRY-44
- severity: inconsistent
- where: phone and desktop · settings sign-out failure
- what: the raw error message is shown
- evidence: `apps/wallet/src/widgets/accounts/accountFacts.ts:78-91`
- expected: "Could not sign out. Try again."
- change: `apps/wallet/src/widgets/accounts/accountFacts.ts`
- proof: case "sign-out failure shows the catalogue line"

### ENTRY-45
- severity: inconsistent
- where: phone and desktop · `/account` pages, first render
- what: the page title is English on the first render, then switches to the chosen language
- evidence: `apps/wallet/src/app/account/accountPageTitle.ts`
- expected: the title is in the chosen language from the first paint (or neutral until known)
- change: `apps/wallet/src/app/account/accountPageTitle.ts`
- proof: render `/account` in a second language

### ENTRY-46
- severity: inconsistent
- where: phone and desktop · splash and installed-app links
- what: splash and icon links hard-code the `/wallet` base path instead of following the configured base path
- evidence: `apps/wallet/src/app/layout.tsx:51-279`
- expected: links built from the configured base path
- change: `apps/wallet/src/app/layout.tsx`
- proof: build with a different base path shows the splash images

## Proposed tasks

Group 1 — runs in parallel

- Task ENTRY-A "First run: open the wallet after setup, unlock the device wallet, sign-in flow repairs" — defects ENTRY-1 (host part), ENTRY-2 (host part), ENTRY-3, ENTRY-14, ENTRY-15, ENTRY-16, ENTRY-17, ENTRY-18, ENTRY-19, ENTRY-21 (offer part), ENTRY-28, ENTRY-29 (first-run part), ENTRY-30 (first-run part), ENTRY-33, ENTRY-35, ENTRY-39, ENTRY-40, ENTRY-41 — paths: `apps/wallet/src/components/onboarding/**`, `apps/wallet/src/app/auth/**`, `apps/wallet/src/widgets/shell/ShellWidget.tsx`, `apps/wallet/src/app/layout.tsx` (ENTRY-30, ENTRY-46) — views: `onboarding`, `d-onboarding`, sign-in views, callback states
- Task ENTRY-B "Setup flow: exit on done, replace prompt first, top-layer prompts, one error line" — defects ENTRY-1 (flow part), ENTRY-2 (flow part), ENTRY-4, ENTRY-10, ENTRY-11, ENTRY-26 (frame part), ENTRY-27, ENTRY-30 (setup wording), ENTRY-36, ENTRY-37 — paths: `apps/wallet/src/widgets/walletSetup/**` — views: `shell-setup`, `shell-d-setup` (add the create PIN and passkey states)
- Task ENTRY-C "Lock: stored PIN length, desktop submit, exits, passkey reasons, wording" — defects ENTRY-5, ENTRY-6, ENTRY-7 (screen part), ENTRY-9, ENTRY-12, ENTRY-21 (gate part), ENTRY-22, ENTRY-23, ENTRY-24, ENTRY-25, ENTRY-26 (lock part), ENTRY-30 (lock wording), ENTRY-31, ENTRY-32, ENTRY-34, ENTRY-38 — paths: `apps/wallet/src/widgets/lock/**` — views: `shell-lock`, `shell-d-lock`
- Task ENTRY-D "Wallet provider: sign out, keep the device choice, embedded wait, plain errors" — defects ENTRY-3 (provider part), ENTRY-7 (provider part), ENTRY-8, ENTRY-13 (provider part), ENTRY-29 (provider part) — paths: `apps/wallet/src/wallet/WalletProvider.tsx` — views: `onboarding`, `shell-lock`
- Task ENTRY-E "Account pages: loader and lock instead of signed-out" — defects ENTRY-20, ENTRY-45 — paths: `apps/wallet/src/app/account/**` — views: `/account` loading, locked, signed out

for accounts
- Task ENTRY-F "Add account: discard prompt in the phone sheet, add instead of replace, plain sign-out error" — defects ENTRY-42, ENTRY-43, ENTRY-44 — paths: `apps/wallet/src/widgets/accounts/**` — views: accounts add sheet (phone), accounts add window (desktop)

Note: ENTRY-13 callback part lies in task ENTRY-A (`apps/wallet/src/app/auth/**`). Tasks A–F share no path; A and B meet only through the `onDone` and `unlockExisting` props, whose contract is: `onDone` leaves the flow and shows the open wallet; `unlockExisting` leaves the flow and shows the lock.
