# Paxeer Wallet for Android

Paxeer Wallet for Android uses Capacitor 8 with package ID `com.paxeer.wallet`.
It loads `https://paxportwallet.com/wallet/` and shares that origin's wallet
storage and identity flow. No CORS or identity-provider settings are required.

Only HTTPS navigation to `paxportwallet.com` on the default port stays in the
WebView. Other HTTP and HTTPS links open in a Custom Tab. Malformed URLs,
credentials in URLs, and other schemes are refused. Native navigation policy
is covered by `ShellConfigTest`. Hardware Back walks the WebView history and
leaves the activity when there is no history.

The bundled `www/index.html` is served locally on connection and HTTP errors;
its **Try again** link returns to the wallet. TLS errors are cancelled.
`FLAG_SECURE` protects screenshots and the recent-apps preview. Cleartext,
mixed content, WebView debugging and Android backup are disabled.

## Debug build

Requires Node 24, pnpm 10.34.9, JDK 21, Android SDK Platform 36 and Build Tools
35.0.0, with Android SDK licenses accepted and `ANDROID_HOME` configured.
The minimum supported device is Android 8 (API 26), which supports the shared
adaptive vector launcher icon.

From the repository root:

```sh
pnpm --dir apps/wallet-android install --frozen-lockfile
node apps/wallet-android/scripts/check-shell.mjs
pnpm --dir apps/wallet-android exec cap sync android
(cd apps/wallet-android/android && ./gradlew --no-daemon :app:assembleDebug :app:testDebugUnitTest)
```

The APK is `android/app/build/outputs/apk/debug/app-debug-unsigned.apk`. Debug
signing is disabled, so building requires and creates no signing key. Release
variants are disabled; no signing configuration or push service is included.
Web assets, Capacitor runtime JSON,
Cordova compatibility files and build outputs are generated and ignored.

The shell provides the `PaxeerNative` bridge described in [BRIDGE.md](BRIDGE.md),
including biometric resume locking, the vault key slot and pairing/App Links.
The page at `https://paxportwallet.com/wallet/` is the combined wallet app, served
by the `wallet-pwa` service, which implements that bridge contract.

## Served app checks

Run `pnpm --dir apps/wallet-android check:live` to check the served wallet page,
its linked manifest, Android App Link association, service worker and health
endpoint. It defaults to `https://paxportwallet.com`; pass a base URL to check
another instance, for example:

```sh
pnpm --dir apps/wallet-android check:live http://127.0.0.1:3000
```

Each check prints one result line and the command stops at the first failure
with a nonzero exit code. These network checks are separate from `test`.
Run their local HTTP cases with
`node --test apps/wallet-android/scripts/check-live.test.mjs`.
