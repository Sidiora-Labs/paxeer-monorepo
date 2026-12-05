# Paxport Goal 1

Goal 1 pack 0.2.8 uses the frozen wallet interface contract 1.2.1. This
record describes the delivered code and packages. Delivery does not authorize
deployment or production configuration changes.

## Delivered code and entry points

| Feature          | Entry point and behavior                                                                                                                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Legacy import    | Own-key onboarding offers import of an old Paxport wallet. Derived and imported accounts are retained; removal of old records requires confirmation.                                        |
| Kept session     | The vault package carries session recovery and cross-tab locking. Security > Auto-lock now exposes C7's 5, 15, 30 and 60 minute choices, with a default of 15. |
| Discover tiles   | Discover supplies searchable system-browser links for Sidiora DEX, PAX Colosseum and KindleLaunch.                                                                                                         |
| Names            | The Names route uses the shared validated configuration and shows an unavailable state when it is incomplete. Send catches failed name lookups.                                                            |
| Protocol handler | The manifest registers `web+paxeer`; validated links enter the shell navigation.                                                                                                                          |
| Lock wording     | Lock, PIN, proof, passkey, setup and first-run views exist. The lock view now follows all ten interface languages in the closure case.                                                                     |
| Bridge           | The home Bridge action opens the Bridge surface, which shows an unavailable state without a relayer.                                                                                                       |
| Price alerts     | Settings > Notifications manages token thresholds associated with the push subscription.                                                                                                                   |
| Transfer watcher | The authenticated push cron route invokes the persistent transfer watcher, allowing received-transfer notifications while the app is closed.                                                               |
| Points           | The account detail route reads the points balance; an unavailable service leaves the account usable without a points row.                                                                                  |
| Collectibles     | The home route includes read-only collectibles from the explorer, with loading, empty and failure states.                                                                                                  |
| dApp approvals   | The approval provider includes the connection runtime and proposal/request dialogs with origin, risk and simulation facts.                                                                                 |
| Connected apps   | Settings registers `connected-apps`; its title is rendered by the shell header, with service availability in the page body.                                                                                |
| Browser          | The streamed-browser widget and client are reachable through the registered `browser` route.                                                                                                               |
| Agent wallets    | Management widgets and shared agent plans are reachable through the registered `agent-wallets` route.                                                                                                      |
| Native bridge    | The native session integration handles resume protection and wallet App Links; Security offers the native biometric control.                                                                           |

## Package record

The package versions, archive names and integrity values below match
`sdk/wallet-packages.release.json`. The source revision is
`sha256:bcccd97df78971b6130722e2675b317582e85e1c1903d33a0b1e6321d5f087aa`. Archives are produced under
`dist/wallet-packages/` for the shared consumers. This record identifies the
release artifacts; it does not authorize registry publication.

| Package | Version | Archive | Integrity |
| --- | --- | --- | --- |
| `@paxeer/wallet` | `0.2.0` | `paxeer-wallet-0.2.0.tgz` | `sha512-cfXicepENtZ8rfAfiy9a/JiK7LFvL0MjLZdpXoNE3ZJqWcHqjZgZyxbCYy2NAXvoRMu6pIRzLXrvIJyeHJDrYQ==` |
| `@paxeer/wallet-vault` | `0.1.0` | `paxeer-wallet-vault-0.1.0.tgz` | `sha512-ytw0tgO8hNw9mD9eLUuQoJF2Bpzn0SvhBTZ6jeFbus4nvFaBcZXN921zSsFTeJLYzoyPOe1sec6cNmp3+DaS7g==` |
| `@paxeer/wallet-core` | `0.1.0` | `paxeer-wallet-core-0.1.0.tgz` | `sha512-3YEbxlML94j7+jOkXcRokR2ZV/BoGyRVby3k+Ii/PYjrQRViCxQ/fl6VZV+hz9xkm3+lABDReOe98JWXoLvZSQ==` |

## Verification scope

The closing gate covers package boundaries and reproducible archives,
SDK, vault and core cases, both application type checks, the Goal 1 application
cases, gateway contracts, service checks and type checks, connection-service
cases with a local database, deployment definitions and the production image.
Android builds and the browser services' Chromium suites belong to their own
task gates. No existing case is removed, disabled or weakened by the closing
change.

`apps/wallet/src/goal-1-closure.test.ts` contains 20 cases. They check the route
parser, registrations and navigation on both interfaces, feature controls and
rendered results. Wallet state, selected query results, push jobs and HTTP
responses use controlled fixtures. Alongside the direct control cases, onboarding
navigation opens the legacy import form, and the wallet provider supplies the
connection runtime and approval dialog over the Connected apps page. The latter
submits a prompt through the approval context; it does not exercise broker delivery
or signing. Locale rendering uses the real locale provider.

A passing closure suite alone does not establish that the full gate passed.
The package checks, reproducible archive comparison, application checks,
gateway contracts and image checks remain separate requirements.

## Owner decisions still open

- Deployment of the wallet, gateway, connection broker, browser controller and
  session service, including production settings and the eventual domain cutover.
- DNS records for the connection and browser services, infrastructure spending,
  the session-service account and token, and the WalletConnect project id.
- Production origins, names configuration, points availability, push credentials
  and scheduling, relayer availability, and any production feature enablement.
- Attestor policy, custody authority, identity binding and provider settings,
  key delivery, and gas-station enablement.
- Mainnet transactions, registry publication, Android release signing keys,
  push-messaging project creation, store listings and submission.

None of these decisions is performed by Goal 1 delivery. Implementation defects
and failing checks require engineering work independently of owner decisions.
