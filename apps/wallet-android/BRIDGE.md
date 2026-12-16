# PaxeerNative bridge contract

The combined wallet app served by `wallet-pwa` at
`https://paxportwallet.com/wallet/` consumes the Android shell's `PaxeerNative`
bridge. This document and [src/definitions.ts](src/definitions.ts) describe the
web API; it needs no web plugin dependency. The native implementation is in
`PaxeerNativePlugin.java`, `VaultKeyStore.java`, `ResumeLock.java` and
`DeepLinks.java`.

## Detection and listeners

Read `window.Capacitor.Plugins.PaxeerNative` only in a browser. In the Android
shell, `window.Capacitor.getPlatform()` returns `android` and
`window.Capacitor.isNativePlatform()` returns `true`. Treat a missing plugin,
`isNativePlatform()` returning `false`, or a platform other than `android` as
unavailable. Browser use continues without native biometric controls.

`addListener(event, listener)` returns `Promise<NativeListenerHandle>`.
`NativeListenerHandle.remove()` returns `Promise<void>` and unregisters that
listener; remove listeners when their consumer stops. Events are `appResumed`
and `deepLink`. The shell retains events received before listener registration.

## Vault key slot

- `vaultKey.create(): Promise<{ created: boolean }>` creates a slot protected by
  an Android Keystore AES-256-GCM key requiring a strong biometric for each use.
  New biometric enrolment invalidates the key. Creating a new slot asks for a
  biometric; an existing valid slot is preserved and returns `{ created: false }`.
  An incomplete or invalidated slot fails rather than replacing an existing key.
- `vaultKey.unlock({ reason }): Promise<{ secret: number[] }>` asks for a strong
  biometric. `reason` must be nonblank and at most 200 characters; the shell trims
  it for the prompt. A successful result contains exactly 32 unsigned bytes
  (integers from 0 to 255). Validate the array, convert it to `Uint8Array`, and
  use it as the vault's external secret, never as an account signing key. Do not
  persist or log it. Zero both the returned array and the `Uint8Array` in a
  `finally` block after use, including when the vault operation fails.
- `vaultKey.remove(): Promise<void>` cancels pending authentication and removes
  the Keystore key and sealed secret. Remove the vault's external-secret slot
  with a valid vault proof before removing the native key.

The web app proves the current wallet before adding the external-secret slot,
then calls create and unlock and seals the vault-key copy with that secret.
If enrolment fails, remove the native slot only when create returned
`created: true`; a pre-existing slot may still protect another vault-key copy.
The external-secret slot takes the place of the passkey slot inside the shell.
Creating and unlocking require the activity to be in the foreground.

## Resume lock

`resumeLock.configure({ afterMs }): Promise<void>` takes an integer from `0` to
`2147483647` inclusive. The native default is `30000` milliseconds; the web app
explicitly sets `30000` after installing its listener.

Register exactly one `appResumed` handler. The event is
`{ backgroundMs: number }`, measured with a monotonic clock, and arrives when
the background duration reaches the configured threshold. The shell does not
know whether the web wallet is unlocked: the handler checks the current device
wallet session and asks for a biometric only when that wallet is unlocked.

Return the full asynchronous lock/unlock promise from the handler. The opaque
native cover stays in place until that promise fulfills and the WebView draws
the resulting state; a rejected handler keeps the cover in place. Keep the web
content covered and inert while authenticating. Recheck the session after the
prompt so an account switch or manual lock cannot restore an old session.

On `AUTH_CANCELLED` or `AUTH_FAILED`, lock the wallet and show the PIN before
fulfilling the handler. The native prompt reports `AUTH_FAILED` after three
failed attempts; do not reopen it automatically. Other unlock errors also fail
closed to the locked PIN view. If locking or rendering fails, reject the handler
so the native cover remains. Unregistering during an active prompt must lock the
wallet before removing the listener.

## Deep links and navigation

`deepLink` delivers `{ url: string }`. The shell preserves accepted URLs byte
for byte, including query and fragment. The web app owns route interpretation:

- Opaque `wc:` pairing URIs, up to 8192 characters inclusive, go to the pairing
  flow, using `source: "deeplink"` for `POST /v1/connect/pairings`. Do not treat
  them as web navigation. The broker validates the pairing parameters.
- HTTPS App Links use host `paxportwallet.com`, the default HTTPS port and path
  prefix `/wallet/`. Map the preserved path, query and fragment to the combined
  app's route, including `/wallet/#/wallet/tx/0x<64 hex>`,
  `/wallet/#/wallet/send`, old `/wallet/?screen=send&to=0x<40 hex>&amount=1`
  links and `/wallet/auth/callback/?code=abc` callbacks.

The shell refuses credentials, whitespace and control characters, malformed
URLs, other App Link origins, paths without `/wallet/`, dot traversal and
encoded traversal/separators. All deep links share the 8192-character limit.
App Link acceptance is stricter than WebView navigation: any HTTPS path on
`paxportwallet.com` at the default port stays in the WebView, including
`/.well-known/assetlinks.json`. Other HTTP and HTTPS destinations, including
`api.paxscan.io` and the identity host `supabase.paxeer.app`, open in a Custom
Tab. Other schemes and malformed or credential-bearing navigation are refused;
main-frame `wc:` links are handed to the pairing listener.

The manifest declares a browsable `wc` intent filter and an `android:autoVerify`
HTTPS intent filter for `paxportwallet.com` with `android:pathPrefix="/wallet/"`.
The web origin must serve JSON at
`https://paxportwallet.com/.well-known/assetlinks.json` with this association:

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "com.paxeer.wallet",
      "sha256_cert_fingerprints": ["REPLACE_WITH_RELEASE_CERTIFICATE_SHA256"]
    }
  }
]
```

The fingerprint is a placeholder, not a usable certificate fingerprint. Andrew
must authorize the release key and its fingerprint before release association
can be completed. No release signing key or store submission is part of this
contract update.

`FLAG_SECURE` protects screenshots and the recent-apps preview. The bundled
offline page and its retry destination remain `https://paxportwallet.com/wallet/`;
TLS errors are cancelled.

## Error codes

Native method rejections carry a `code` from `NativeErrorCode`:

| Code | Meaning and web response |
| --- | --- |
| `INVALID_ARGUMENT` | Missing, blank or oversized unlock reason, or a noninteger/out-of-range resume interval. Correct the arguments. |
| `AUTH_BUSY` | Another biometric operation is pending. Serialize operations; do not open another prompt. |
| `AUTH_UNAVAILABLE` | Strong biometrics are unavailable, not enrolled or cannot be started. Offer PIN and biometric setup when available. |
| `AUTH_CANCELLED` | The user cancelled, the activity left the foreground, or pending authentication was cancelled. On resume, lock and show the PIN. |
| `AUTH_FAILED` | Three failed attempts, another terminal biometric error, or an invalid authentication result. On resume, lock and show the PIN without reopening the prompt. |
| `KEY_NOT_FOUND` | Unlock found no complete native slot. Use PIN; enrol a slot only after vault proof. |
| `KEY_INVALIDATED` | Biometric enrolment invalidated the key, the slot is incomplete on create, or its sealed secret cannot be recovered. Use PIN and explicitly remove/re-enrol the slot after proof. |
| `KEY_STORAGE_FAILED` | Keystore, encryption or persistent storage failed, including saving or removing a slot. Keep the wallet locked when unlocking fails and report the operation failure. |
