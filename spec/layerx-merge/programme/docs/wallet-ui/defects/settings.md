# Wallet interface: open defects of settings, security and accounts

Each entry names where a defect shows, what is expected, the change and its proof; the task groups at the end name the paths of each repair.

## Defects

### SET-1
- severity: broken
- where: phone and desktop, Security › Device lock and Security root, embedded account
- what: The Passkey switch is always off and disabled, with the sub "Not available on this device yet", on every device. A passkey can never be added.
- evidence: `apps/wallet/src/widgets/security/provider-gaps.ts:26` (`devicePasskeySupport()` always throws `ProviderGapError`, line 27); a working check already exists at `apps/wallet/src/widgets/walletSetup/provider.ts:93` (`passkeySupported()`)
- expected: The switch is enabled wherever the platform supports passkeys and adds or removes the passkey behind the proof prompt. "Not available on this device yet" shows only where the platform check returns false.
- change: `apps/wallet/src/widgets/security/provider-gaps.ts`, `apps/wallet/src/widgets/security/DeviceLockPage.tsx`, `apps/wallet/src/widgets/security/SecurityPage.tsx`
- proof: A case where the support check resolves true and the switch is enabled, and one where it resolves false and the sub shows. Render shell-security device-lock with support on, at 390 light and dark.

### SET-2
- severity: broken
- where: phone and desktop, Settings search
- what: Searching "PIN", "recovery phrase" or "private key" finds nothing. The index entries point at the unregistered slugs `security/pin`, `security/phrase` and `security/key`, and `searchSettings` drops every entry whose page is not registered.
- evidence: `apps/wallet/src/widgets/settings/settingsIndex.ts:48`, `:52`, `:53`; the filter is at `:90`; the registered slugs are in `apps/wallet/src/widgets/security/shell-route.tsx`
- expected: The entries use `security/change-pin`, `security/recovery-phrase` and `security/private-key`. Each query returns its row, and choosing it opens that page.
- change: `apps/wallet/src/widgets/settings/settingsIndex.ts`
- proof: A case that runs every index slug against the registered page set, with zero misses. A search case for "PIN" that returns Change PIN.

### SET-3
- severity: broken
- where: desktop, command palette › Security entries
- what: The palette entries for Change PIN, Show recovery phrase and Show private key open unregistered slugs. The shell drops the unknown page and shows the Settings root. The entries are also offered for every account kind.
- evidence: `apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx:72-76`
- expected: The entries open `security/change-pin`, `security/recovery-phrase` and `security/private-key`. The phrase and key entries show only for an on-device wallet, and Change PIN only when a PIN exists.
- change: `apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx`
- proof: A palette case that each Security entry resolves to a registered page, plus a mode-filter case. Render shell-d-settings with the palette open on "PIN".

### SET-4
- severity: broken
- where: phone and desktop, Security › Change PIN, on-device wallet, wrong current PIN
- what: The proof is asked once when the page opens and kept in a ref. The proof prompt does not check it; the provider checks it only at the end. So a wrong current PIN goes through, and the user types a new PIN twice. Then the change fails with "That PIN is not right", and the page keeps the same wrong proof. Every retry fails the same way until the user leaves.
- evidence: `apps/wallet/src/widgets/security/ChangePinPage.tsx:29` (proof on mount), `:62` (`reportFailure` on any error); `withProof` exists in `apps/wallet/src/widgets/security/proof-retry.ts` and is not used here
- expected: On PIN_REFUSED, the proof prompt reopens with "That PIN is not right" (through `withProof`), and the new PIN that was entered is kept and applied once a correct proof is given.
- change: `apps/wallet/src/widgets/security/ChangePinPage.tsx`
- proof: A case where the provider refuses the first proof and accepts the second: the prompt reopens once, and the change succeeds without retyping the new PIN. Render shell-security change-pin in the proof and confirm steps.

### SET-5
- severity: broken
- where: desktop, Security › Remove wallet dialog
- what: "Remove" is enabled while the "I have my recovery phrase" box is unchecked, and clicking it does nothing.
- evidence: `apps/wallet/src/widgets/security/RemoveWalletFlow.tsx:91` (`AlertDialog` gets no `actionDisabled`); the prop exists at `apps/wallet/src/components/ui/overlay/AlertDialog.tsx:20`
- expected: "Remove" is disabled (the token for a disabled destructive button) until the box is checked, the same as on the phone.
- change: `apps/wallet/src/widgets/security/RemoveWalletFlow.tsx`
- proof: A case that the action is disabled when unchecked and enabled when checked. Render shell-d-security remove at 1280, both states.

### SET-6
- severity: broken
- where: phone and desktop, Security › Remove wallet, after success
- what: Removing the wallet does not reset the storage of the old wallet. Recent recipients, pending sends, submitted transfers, notification state and the palette snapshot stay behind for the next wallet on the device.
- evidence: `apps/wallet/src/widgets/security/RemoveWalletFlow.tsx:61` (success path: toast only); the only caller of `resetStorageForLifecycle` is `apps/wallet/src/widgets/accounts/accountFacts.ts:85`, with 'logout'
- expected: After `removeLocalWallet` resolves, `resetStorageForLifecycle('account-removal')` runs before the shell returns to the start.
- change: `apps/wallet/src/widgets/security/RemoveWalletFlow.tsx`
- proof: A case that the removal calls the reset with 'account-removal' and that a seeded recent recipient is gone afterwards.

### SET-7
- severity: broken
- where: phone and desktop, Accounts › Add or connect wallet › Create or Restore, device that already holds an on-device wallet
- what: "Create" and "Restore" run the setup with `replace` set. Finishing it overwrites the existing on-device wallet; it does not add a second one. Nothing warns the user.
- evidence: `apps/wallet/src/widgets/accounts/AddAccount.tsx:58` (`replace={hasLocalWallet}`)
- expected: Until several accounts are supported, "Create" and "Restore" are not offered while an on-device wallet exists. If replacement is offered at all, it goes through the Remove wallet confirmation and proof first.
- change: `apps/wallet/src/widgets/accounts/AddAccount.tsx`, `apps/wallet/src/widgets/accounts/AccountsSheet.tsx`
- proof: A case that with an on-device wallet present the add page offers no replace path. Render shell-accounts add with an on-device wallet.

### SET-8
- severity: broken
- where: phone (sheet page) and desktop (420 dialog), Add or connect wallet › Sign in with email
- what: The email option renders the first-run onboarding frame inside the sheet or dialog. On the phone that is a second sticky back header under the sheet header, a second title and a full-height page (min-h-dvh). On the desktop it is the brand header and a 20-unit top padding inside the dialog.
- evidence: `apps/wallet/src/widgets/accounts/AddAccount.tsx:44`; `apps/wallet/src/components/onboarding/OnboardingFrame.tsx:126-175`
- expected: Inside the sheet or dialog, the sign-in shows only its fields, under the one sheet or dialog header titled "Sign in with email". Back returns to the add list. No brand header, no full-height frame.
- change: `apps/wallet/src/widgets/accounts/AddAccount.tsx`; the frame variant is in `apps/wallet/src/components/onboarding/**` (for onboarding)
- proof: Render shell-accounts and shell-d-accounts in the add › email state and look for a single header.

### SET-9
- severity: broken
- where: phone and desktop, Add or connect wallet › Sign in with email, success
- what: After a successful sign-in nothing closes the sheet or dialog. The user stays on a finished sign-in step.
- evidence: `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx:151`; `apps/wallet/src/widgets/accounts/AddAccount.tsx:44` passes only `onBack`
- expected: On success, `closeSheet({ all: true })`, then a toast "Signed in".
- change: `apps/wallet/src/widgets/accounts/AddAccount.tsx`; `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx` needs an `onDone` (for onboarding)
- proof: A case that success calls `closeSheet` once.

### SET-10
- severity: broken
- where: phone and desktop, Settings › Notifications, category switches
- what: The category switches (activity, price, security and so on) are saved, but nothing reads them. They are not sent with the push subscription and not checked before a notice is shown, so switching one off changes nothing.
- evidence: `apps/wallet/src/widgets/settings/pages/NotificationsPage.tsx:68`, `:76`; no other reader of `preferences.notifications` in `apps/wallet/src`
- expected: Each category is honoured where notices are shown and is sent with the push subscription. Until then, the switches are not shown.
- change: `apps/wallet/src/widgets/settings/pages/NotificationsPage.tsx`; the push subscription body is in `apps/wallet/src/platform/pwa/**` (for platform)
- proof: A case that a category set off suppresses that notice kind.

### SET-11
- severity: broken
- where: phone and desktop, Settings › Notifications › Push switch
- what: Turning push on does nothing when permission is denied or the push key is missing; the switch springs back without a word. A thrown registration error becomes an unhandled rejection with no message.
- evidence: `apps/wallet/src/widgets/settings/pages/NotificationsPage.tsx:36-38` (try/finally, no catch); `subscribePush` returns null silently (`apps/wallet/src/platform/pwa/**`)
- expected: Permission denied shows the sub "Notifications are blocked in your browser settings". Any other failure shows a toast "Could not turn on notifications" and the switch stays off.
- change: `apps/wallet/src/widgets/settings/pages/NotificationsPage.tsx`
- proof: Cases for denied, null and thrown, each showing its message. Render shell-settings notifications with push denied.

### SET-12
- severity: broken
- where: phone (sheet) and desktop (palette), after sign-out or a switch of account
- what: The palette's "Copy address" can copy the previous account's address. The snapshot is set while an accounts or settings view is mounted and is never cleared.
- evidence: `apps/wallet/src/widgets/accounts/palette.ts:20`, `:48`
- expected: The snapshot is cleared on sign-out, on wallet removal and when the account changes. "Copy address" is not offered when there is no account.
- change: `apps/wallet/src/widgets/accounts/palette.ts`, `apps/wallet/src/widgets/accounts/accountFacts.ts`
- proof: A case where sign-out clears the snapshot, so the palette action is absent.

### SET-13
- severity: broken
- where: phone and desktop, Settings › Advanced
- what: "Developer mode" and "Show hex data" are saved but have no effect anywhere outside settings.
- evidence: `apps/wallet/src/widgets/settings/pages/AdvancedPage.tsx:28-29`, `:95`; no reader of `developerMode` or `showHexData` outside `widgets/settings`
- expected: Either each switch changes what it names (hex data shown on the transaction review and details), or the row is removed.
- change: `apps/wallet/src/widgets/settings/pages/AdvancedPage.tsx`
- proof: Render shell-settings advanced; a case for each switch's consumer, or no row.

### SET-14
- severity: wrong-flow
- where: phone and desktop, Add or connect wallet, leaving in the middle (back, close, Escape, Android back)
- what: Leaving the add flow halfway asks nothing, and the entered input is lost. On the phone the setup runs in its own full-window layer, which has no dirty guard.
- evidence: `apps/wallet/src/widgets/accounts/AddAccount.tsx` (no `setDirty`); the guard exists only inside the desktop window layer at `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx:160-191`
- expected: Once any field or word is entered, the page calls `shell.setDirty(true)`. Close, back and Escape then ask "Leave wallet setup? What you entered will be lost." with "Stay" and "Leave".
- change: `apps/wallet/src/widgets/accounts/AddAccount.tsx`, `apps/wallet/src/widgets/accounts/setupWindow.tsx`
- proof: A case that dirty is set after the first input and that close asks once. Render shell-accounts add with the leave question at 390.

### SET-15
- severity: wrong-flow
- where: phone and desktop, Account details and Settings, on-device wallet
- what: Sign out is offered for an on-device wallet. In that mode it only locks the wallet, yet it runs the logout reset, which wipes recent recipients, pending sends, submitted transfers and transfer observations. The row says "End your wallet session".
- evidence: `apps/wallet/src/widgets/accounts/accountFacts.ts:85`; `apps/wallet/src/wallet/WalletProvider.tsx:1049` (`signOut` calls only `lockLocal()` in local mode)
- expected: An on-device wallet shows "Lock now" and "Remove wallet", with no Sign out. Sign out with the reset is shown only for an account signed in by email.
- change: `apps/wallet/src/widgets/accounts/AccountDetails.tsx`, `apps/wallet/src/widgets/accounts/accountFacts.ts`, `apps/wallet/src/widgets/settings/SettingsWidget.tsx`
- proof: A per-mode case of the rows shown. Render shell-accounts details for both modes.

### SET-16
- severity: wrong-flow
- where: phone and desktop, Account details, on-device wallet
- what: Account details lacks "Show recovery phrase", "Show private key" and "Remove wallet". These rows are reachable only through Settings › Security.
- evidence: `apps/wallet/src/widgets/accounts/AccountDetails.tsx:32` (only `onSignOut`)
- expected: For an on-device wallet, a group with "Show recovery phrase", "Show private key" (each pushes its security page) and a destructive "Remove wallet". For an email account, Sign out only.
- change: `apps/wallet/src/widgets/accounts/AccountDetails.tsx`
- proof: Render shell-accounts details for an on-device wallet at 390 and 1280.

### SET-17
- severity: wrong-flow
- where: phone and desktop, Accounts sheet / popover
- what: "Add or connect wallet" is always shown, even when on-device wallets are unavailable or one already exists. It then leads to options that cannot work (SET-7).
- evidence: `apps/wallet/src/widgets/accounts/AccountsSheet.tsx:113-114`
- expected: The row shows only when on-device wallets are available and none exists, until several accounts are supported.
- change: `apps/wallet/src/widgets/accounts/AccountsSheet.tsx`
- proof: A case for each of the three states. Render shell-accounts menu with an on-device wallet.

### SET-18
- severity: wrong-flow
- where: phone and desktop, Add or connect wallet, signed in by email
- what: "Sign in with email" is offered to a user who is already signed in by email.
- evidence: `apps/wallet/src/widgets/accounts/AddAccount.tsx:44`
- expected: The email option is hidden while an email account is signed in.
- change: `apps/wallet/src/widgets/accounts/AddAccount.tsx`
- proof: A case for the option list per mode.

### SET-19
- severity: wrong-flow
- where: phone and desktop, Settings root › Sign out
- what: Sign out acts at once, with no confirmation, and the failure text is the raw error message.
- evidence: `apps/wallet/src/widgets/settings/SettingsWidget.tsx:87`; `apps/wallet/src/widgets/accounts/accountFacts.ts:87`
- expected: A confirm "Sign out of this wallet?" with "Cancel" and destructive "Sign out". On failure, the catalogue text "Could not sign out. Try again."
- change: `apps/wallet/src/widgets/settings/SettingsWidget.tsx`, `apps/wallet/src/widgets/accounts/accountFacts.ts`
- proof: A case that the confirm comes first. Render shell-settings with the sign-out confirm.

### SET-20
- severity: wrong-flow
- where: phone and desktop, Security › Device lock, any mode other than embedded
- what: An on-device wallet that opens Device lock sees "Your browser wallet manages locking and keys.", which is wrong for that wallet, as a bare paragraph.
- evidence: `apps/wallet/src/widgets/security/DeviceLockPage.tsx:59`
- expected: An on-device wallet sees the device-lock choices that apply to it. Only a browser wallet sees that sentence, in the standard notice block.
- change: `apps/wallet/src/widgets/security/DeviceLockPage.tsx`
- proof: Render shell-security device-lock for an on-device wallet.

### SET-21
- severity: wrong-flow
- where: phone and desktop, Security › Device lock, turning on when a lock already exists
- what: When the lock already exists (`EMBEDDED_LOCK_EXISTS`), the user gets only the generic failure toast and stays on the page with the switch off.
- evidence: `apps/wallet/src/wallet/identity-store.ts:93` (a plain `Error` message); handled only by `reportFailure` in `apps/wallet/src/widgets/security/DeviceLockPage.tsx`
- expected: That code pops back to Security with the switch on and no error.
- change: `apps/wallet/src/widgets/security/DeviceLockPage.tsx`, `apps/wallet/src/widgets/security/errors.ts`
- proof: A case for that code.

### SET-22
- severity: wrong-flow
- where: phone and desktop, Security › Change PIN, PIN_WAITING
- what: After too many wrong PINs the user gets only a toast, with no countdown, and can type again into a step that will be refused.
- evidence: `apps/wallet/src/widgets/security/ChangePinPage.tsx:62`
- expected: The proof prompt shows "Try again in {seconds} s" with the entry disabled until the wait ends, as the lock screen does.
- change: `apps/wallet/src/widgets/security/ChangePinPage.tsx`
- proof: A case with the waiting code.

### SET-23
- severity: wrong-flow
- where: phone and desktop, Security › Change PIN opened by address, email or browser wallet
- what: The page has no custody guard. Opened for an account without a local PIN, it asks a proof that cannot exist.
- evidence: `apps/wallet/src/widgets/security/ChangePinPage.tsx:18-41`
- expected: Without a local PIN, the page shows the Security notice "This account has no PIN on this device" and pops back.
- change: `apps/wallet/src/widgets/security/ChangePinPage.tsx`
- proof: A case per mode.

### SET-24
- severity: wrong-flow
- where: phone and desktop, Security pages, any language other than English
- what: Every Security page, title, row, toast and error is English-only, so the Language setting has no effect there.
- evidence: `apps/wallet/src/widgets/security/wording.ts` (the `W` object); `apps/wallet/src/widgets/security/shell-route.tsx:20`
- expected: All Security text comes from the message catalogue `t.security.*`, as the other settings pages do.
- change: `apps/wallet/src/widgets/security/wording.ts`, `apps/wallet/src/widgets/security/shell-route.tsx`, and the catalogue under `apps/wallet/src/i18n/**` (for i18n)
- proof: A case that switching the language changes the Security title. Render shell-security with a non-English language.

### SET-25
- severity: wrong-flow
- where: phone and desktop, Settings search › Passkey and Remove wallet
- what: Choosing these search results opens Security, but nothing is highlighted, because the rows have no `data-settings-row` mark.
- evidence: `apps/wallet/src/widgets/security/SecurityPage.tsx:83-125` (no mark); the only mark is at `apps/wallet/src/components/NetworkSwitcher.tsx:284`
- expected: Every row the index targets carries `data-settings-row="<id>"`, and the highlight lands on it.
- change: `apps/wallet/src/widgets/security/SecurityPage.tsx`
- proof: A case that every index row id exists in its page.

### SET-26
- severity: wrong-flow
- where: phone and desktop, Settings search, email or browser wallet
- what: The recovery phrase and private key entries (once their slugs are fixed) are offered to accounts that have no phrase or key.
- evidence: `apps/wallet/src/widgets/settings/settingsIndex.ts:52-53`, `:84-90`
- expected: These entries are filtered out unless the mode is the on-device wallet.
- change: `apps/wallet/src/widgets/settings/settingsIndex.ts`
- proof: A filter case per mode.

### SET-27
- severity: wrong-flow
- where: phone and desktop, Accounts sheet and popover, total
- what: When the price is missing, the total shows $0 instead of a dash. In the desktop popover a large balance shows in exponent form ("$1.23e19").
- evidence: `apps/wallet/src/widgets/accounts/AccountsPanel.tsx:90` (`?? 0`), `:151`
- expected: With no price, show "—". The figure always uses the grouped currency format of the portfolio header.
- change: `apps/wallet/src/widgets/accounts/AccountsPanel.tsx`
- proof: Cases for no price and for a 1e19 balance. Render shell-d-accounts popover.

### SET-28
- severity: wrong-flow
- where: phone and desktop, Accounts sheet and popover
- what: The views show one account only: no list of accounts, no selected tick, no rename, no switching.
- evidence: `apps/wallet/src/widgets/accounts/AccountsPanel.tsx` (single account row); `apps/wallet/src/widgets/accounts/accountFacts.ts:50`
- expected: An account list with a 56 tall row per account (avatar, name, short address, total), a tick on the active one, and a pencil to rename. Tapping a row switches the account. (The provider calls these need are a separate design.)
- change: `apps/wallet/src/widgets/accounts/AccountsPanel.tsx`, `apps/wallet/src/widgets/accounts/AccountsSheet.tsx`
- proof: Render shell-accounts menu with two accounts.

### SET-29
- severity: inconsistent
- where: phone 390 with 200% text, Settings › Preferences, Appearance, Network, Notifications headers
- what: The large title does not fit the header and fails the scale check.
- evidence: `apps/wallet/src/widgets/settings/settingsPages.ts` (`shellPage`, sheet-pushed header with `largeTitle: true`)
- expected: The title wraps to two lines, or the header grows, so no text is clipped at 200%.
- change: `apps/wallet/src/widgets/settings/settingsPages.ts`
- proof: Render shell-settings double-text for those four pages with zero scale findings.

### SET-30
- severity: inconsistent
- where: phone, Settings search field beside Cancel
- what: The search field is 31.4 tall, below the 44 minimum touch size.
- evidence: `apps/wallet/src/widgets/settings/SettingsWidget.tsx` (search header)
- expected: Field height 44 (`min-h-11`).
- change: `apps/wallet/src/widgets/settings/SettingsWidget.tsx`
- proof: Render shell-settings search with zero touch findings.

### SET-31
- severity: inconsistent
- where: phone and desktop, Security page titles
- what: The page title is "Security", while the row that opens it says "Security and privacy".
- evidence: `apps/wallet/src/widgets/security/shell-route.tsx:20`; `apps/wallet/src/widgets/security/wording.ts`
- expected: The title is "Security and privacy".
- change: `apps/wallet/src/widgets/security/wording.ts`
- proof: Render shell-security root.

### SET-32
- severity: inconsistent
- where: phone and desktop, Security sub-pages
- what: Change PIN, Device lock and the two secret pages use a small title; Security and Auto-lock use a large title.
- evidence: `apps/wallet/src/widgets/security/shell-route.tsx:20` (`page(title, Body, largeTitle)` calls)
- expected: Every pushed Security page uses the large title, the same as the other settings pages.
- change: `apps/wallet/src/widgets/security/shell-route.tsx`
- proof: Render shell-security for each page.

### SET-33
- severity: inconsistent
- where: desktop, Security, Auto-lock and Device lock panes
- what: The groups use the raised surface where every other desktop settings pane uses the card surface.
- evidence: `apps/wallet/src/widgets/security/SecurityPage.tsx:83`, `:106`, `:117`, `:125`, `:168`, `:182`; `apps/wallet/src/widgets/security/AutoLockPage.tsx`; compare `apps/wallet/src/widgets/settings/SettingsGroup.tsx`
- expected: Use `SettingsGroup`, which gives the card surface on desktop and the raised surface on the phone.
- change: `apps/wallet/src/widgets/security/SecurityPage.tsx`, `apps/wallet/src/widgets/security/AutoLockPage.tsx`, `apps/wallet/src/widgets/security/DeviceLockPage.tsx`
- proof: Render shell-d-security at 1280.

### SET-34
- severity: inconsistent
- where: phone and desktop, Settings root, Security row value
- what: The row value "PIN" is a literal, not catalogue text.
- evidence: `apps/wallet/src/widgets/settings/SettingsWidget.tsx:118`
- expected: Catalogue text (`t.settings.securityPin`).
- change: `apps/wallet/src/widgets/settings/SettingsWidget.tsx`
- proof: A language-switch case.

### SET-35
- severity: inconsistent
- where: phone Settings profile vs Accounts sheet, email account
- what: Settings says "managed custody" (lower case), while the accounts sheet says "Managed".
- evidence: `apps/wallet/src/widgets/settings/SettingsWidget.tsx:141`; `apps/wallet/src/widgets/accounts/accountFacts.ts:27`
- expected: One word everywhere, "Managed", from the catalogue.
- change: `apps/wallet/src/widgets/settings/SettingsWidget.tsx`, `apps/wallet/src/widgets/accounts/accountFacts.ts`
- proof: Render shell-settings root and shell-accounts menu.

### SET-36
- severity: inconsistent
- where: phone and desktop, Accounts, any language other than English
- what: The custody words, the fallback name "Account 1", "Sign out failed." and the sheet labels fallback are English literals.
- evidence: `apps/wallet/src/widgets/accounts/accountFacts.ts:27`, `:50`, `:87`; `apps/wallet/src/widgets/accounts/AccountsSheet.tsx` (labels object)
- expected: All from the catalogue.
- change: `apps/wallet/src/widgets/accounts/accountFacts.ts`, `apps/wallet/src/widgets/accounts/AccountsSheet.tsx`
- proof: A language-switch case.

### SET-37
- severity: inconsistent
- where: phone and desktop, Settings › Network › Custom RPC, failure
- what: The failure falls back to the English literal "RPC validation failed." or shows a raw error message.
- evidence: `apps/wallet/src/widgets/settings/pages/RpcPage.tsx:45`
- expected: Catalogue text "This RPC address did not answer as chain 125." (or the generic "Could not check this RPC address").
- change: `apps/wallet/src/widgets/settings/pages/RpcPage.tsx`
- proof: A failure case.

### SET-38
- severity: inconsistent
- where: phone and desktop, Settings search results
- what: The result titles and parents are English literals, and "Preferences" does not match the row label "Display preferences".
- evidence: `apps/wallet/src/widgets/settings/settingsIndex.ts:37-39`
- expected: Titles from the catalogue, the same words as the rows.
- change: `apps/wallet/src/widgets/settings/settingsIndex.ts`
- proof: A case that each index title equals its row label.

### SET-39
- severity: inconsistent
- where: phone, Settings › Preferences rows
- what: The rows are 44 tall, while the Settings root rows are 52 tall.
- evidence: `apps/wallet/src/widgets/settings/pages/PreferencesPage.tsx`
- expected: Every settings row is the same height, 56 (`min-h-row-tall`).
- change: `apps/wallet/src/widgets/settings/pages/PreferencesPage.tsx`, `apps/wallet/src/widgets/settings/SettingsWidget.tsx`
- proof: Render shell-settings preferences and root, and measure.

### SET-40
- severity: inconsistent
- where: phone and desktop, Settings › Security › Lock now
- what: The toast "Wallet locked" shows under the lock screen, where nobody sees it.
- evidence: `apps/wallet/src/widgets/security/SecurityPage.tsx:112-113`
- expected: No toast. The lock screen is the confirmation.
- change: `apps/wallet/src/widgets/security/SecurityPage.tsx`
- proof: A case that no toast follows the lock.

### SET-41
- severity: inconsistent
- where: phone and desktop, Remove wallet, failure
- what: A failure shows as a toast, not as the error box above the button pair.
- evidence: `apps/wallet/src/widgets/security/RemoveWalletFlow.tsx:61` area
- expected: An inline error "Could not remove the wallet. Try again." above the buttons, with the dialog kept open.
- change: `apps/wallet/src/widgets/security/RemoveWalletFlow.tsx`
- proof: A failure case.

### SET-42
- severity: inconsistent
- where: phone and desktop, About and desktop Settings footer
- what: About shows "v0.1.0", hard-coded, while the desktop footer shows "Version 0.1.0".
- evidence: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx:12`, `:64`
- expected: One source, the build version, written "Version 0.1.0" in both places.
- change: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx`
- proof: Render shell-settings about and the desktop footer.

### SET-43
- severity: inconsistent
- where: desktop, Accounts popover
- what: The identity block and the account row under it repeat the same avatar and name.
- evidence: `apps/wallet/src/widgets/accounts/AccountsPanel.tsx`
- expected: The identity block once, followed by the actions.
- change: `apps/wallet/src/widgets/accounts/AccountsPanel.tsx`
- proof: Render shell-d-accounts popover.

### SET-44
- severity: inconsistent
- where: phone and desktop, Account details, email account
- what: The header, the Name row and the "Signed in as" row all show the e-mail.
- evidence: `apps/wallet/src/widgets/accounts/AccountDetails.tsx:17`, `:36-61`
- expected: The e-mail shows once, in "Signed in as". The Name row shows the account name.
- change: `apps/wallet/src/widgets/accounts/AccountDetails.tsx`
- proof: Render shell-accounts details for an email account.

### SET-45
- severity: inconsistent
- where: desktop, Add or connect dialog title
- what: The dialog title takes focus and draws a focus box that looks like a text field.
- evidence: `apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx:55` (`tabIndex={-1}` with no `outline-none`)
- expected: The title gets programmatic focus without a visible ring.
- change: `apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx`
- proof: Render shell-d-accounts add at 1280.

### SET-46
- severity: inconsistent
- where: phone, Settings root, opened from the accounts sheet
- what: Settings is a page above Accounts, but its root shows a close X instead of a back chevron to Accounts.
- evidence: `apps/wallet/src/widgets/settings/shell-route.tsx:115-120`
- expected: The root shows a back chevron that returns to the accounts sheet. X closes the whole stack only from the accounts root.
- change: `apps/wallet/src/widgets/settings/shell-route.tsx`
- proof: Render shell-settings root at 390.

### SET-47
- severity: polish
- where: phone and desktop, Show recovery phrase, covered state
- what: The cover always shows 12 dots, even for a 24-word phrase.
- evidence: `apps/wallet/src/widgets/security/SecretPage.tsx:18`
- expected: The cover shows as many dot words as the phrase has.
- change: `apps/wallet/src/widgets/security/SecretPage.tsx`
- proof: A 24-word case.

### SET-48
- severity: polish
- where: phone and desktop, Account details, address row
- what: The full address wraps to two lines.
- evidence: `apps/wallet/src/widgets/accounts/AccountDetails.tsx:57-61`
- expected: The short form (6 characters, an ellipsis, 4 characters) in one line. The copy control copies the full address.
- change: `apps/wallet/src/widgets/accounts/AccountDetails.tsx`
- proof: Render shell-accounts details at 390.

### SET-49
- severity: polish
- where: phone and desktop, Accounts total, hide control
- what: Hiding the total is not kept after a reload or when the sheet is reopened.
- evidence: `apps/wallet/src/widgets/accounts/AccountsPanel.tsx:125`
- expected: The hidden state is saved in preferences and shared with the portfolio total.
- change: `apps/wallet/src/widgets/accounts/AccountsPanel.tsx`
- proof: A case that the state survives a remount.

### SET-50
- severity: polish
- where: phone and desktop, Account details › open in the app
- what: The account path is hard-coded with the base path.
- evidence: `apps/wallet/src/widgets/accounts/AccountDetails.tsx:14`
- expected: The path is built from the router base.
- change: `apps/wallet/src/widgets/accounts/AccountDetails.tsx`
- proof: A case with another base.

### SET-51
- severity: polish
- where: phone and desktop, About
- what: The wordmark is the text "Paxeer", hidden from screen readers, with no logo.
- evidence: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx:60-61`
- expected: The logo mark at 48 with the name as visible text, read once.
- change: `apps/wallet/src/widgets/settings/pages/AboutPage.tsx`
- proof: Render shell-settings about.

## Proposed tasks

### Task A — Security pages
- defects: SET-1, SET-4, SET-5, SET-6, SET-20, SET-21, SET-22, SET-23, SET-24, SET-25, SET-31, SET-32, SET-33, SET-40, SET-41, SET-47
- paths: `apps/wallet/src/widgets/security/**`
- renders: shell-security, shell-d-security

### Task B — Settings pages and search
- defects: SET-2, SET-10, SET-11, SET-13, SET-19, SET-26, SET-29, SET-30, SET-34, SET-37, SET-38, SET-39, SET-42, SET-46, SET-51; SET-35 for the Settings side
- paths: `apps/wallet/src/widgets/settings/**`
- renders: shell-settings, shell-d-settings

### Task C — Accounts views
- defects: SET-7, SET-8 (the accounts side), SET-9 (the accounts side), SET-12, SET-14, SET-15, SET-16, SET-17, SET-18, SET-27, SET-28, SET-36, SET-43, SET-44, SET-48, SET-49, SET-50; SET-35 for the accounts side
- paths: `apps/wallet/src/widgets/accounts/**`
- renders: shell-accounts, shell-d-accounts

The Settings-side Sign out row (SET-15, SET-19) changes only `widgets/settings/SettingsWidget.tsx` in Task B. Task C exposes the per-mode decision from `accountFacts.ts`.

### for chrome
- defects: SET-3, SET-45
- paths: `apps/wallet/src/widgets/shell/desktop/palette/builtins.tsx`, `apps/wallet/src/widgets/shell/desktop/DesktopOverlayHost.tsx`
- renders: shell-d-settings, shell-d-accounts

### for onboarding
- defects: SET-8 (frame variant), SET-9 (`onDone`)
- paths: `apps/wallet/src/components/onboarding/OnboardingFrame.tsx`, `apps/wallet/src/components/onboarding/EmbeddedSignIn.tsx`
- renders: shell-accounts, shell-d-accounts

### for walletSetup
- defects: SET-14 (a phone-layer dirty guard)
- paths: `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx`
- renders: shell-accounts

### for platform / i18n
- defects: SET-10 (categories sent with the subscription), SET-11 (`subscribePush` returns a reason), SET-24 (catalogue keys)
- paths: `apps/wallet/src/platform/pwa/**`, `apps/wallet/src/i18n/**`
- renders: shell-settings, shell-security
