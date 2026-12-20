# Changelog

## 0.1.1

- Exclude legacy test fixtures and maps from distribution and add a local derivation example.
- Open `paxeer-wallet-v2` at its existing version and create the `entries` store only when missing, preserving wallet records and leaving other stores alone.
- Distribute with `@sidioralabs/paxeer-wallet` 0.2.0 and `@sidioralabs/paxeer-wallet-core` 0.1.0 through the wallet-packages release flow.

## 0.1.0

- Contract C6 entry points (JavaScript and declarations from `dist`): `.` (device vault) and `./legacy` (earlier wallet import).
- The device vault surface is `openVault({indexedDB, crypto, credentials?, clock, hostname, broadcast?})`, with `create`, `restore`, `importKey`, `unlock`, `lock`, `prove`, `reveal`, `changePin`, `addPasskey`, `removePasskey`, `accounts`, `derive`, `rename`, `remove`, and `provider(accountId, confirm)`.
- Include the C13 external-secret slot: a vault-key copy sealed with a 32-byte external secret, used in place of the passkey slot by the native app. The vault exposes `addExternalSecret(proof, secret)`, `removeExternalSecret(proof)` and `unlock({externalSecret: secret})`; PIN proof is `{kind: 'pin', pin}`. Removing the slot refuses later external-secret unlocks while preserving PIN unlock.
- Keep unlocked sessions across reloads and tabs under C7, with shared manual locking, idle expiry and the eight-hour limit. Storage, cryptography, credentials, clock, hostname and broadcast are injected ports.
- Export `findLegacyWallet({indexedDB, localStorage})` and `openLegacyWallet(record, oldPin)` from `./legacy`, returning the recovery entropy and derived and imported accounts without deleting earlier records.
- Distribute with `@sidioralabs/paxeer-wallet` 0.2.0 and `@sidioralabs/paxeer-wallet-core` 0.1.0 through the tarball names, SHA-512 integrity values and common source revision in `sdk/wallet-packages.release.json`.
