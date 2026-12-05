# Paxport Goal 1

Goal 1 pack 0.2.7 uses the frozen wallet interface contract 1.2.1. This
record describes the code delivered with the closing review; it is not a
deployment or production-readiness declaration.

Latest qualification: all 18 closure cases pass. The cycle 5 gate report has
no newly failing cases, but image extraction runs out of disk space. The full
gate remains unqualified; the dated repair records below preserve the earlier
results and distinguish them from the latest report.

## Delivered code and entry points

| Feature          | Entry point and behavior                                                                                                                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Legacy import    | Own-key onboarding and Add account offer import of an old Paxport wallet. Derived and imported accounts are retained; removal of old records requires confirmation.                                        |
| Kept session     | The vault package carries session recovery and cross-tab locking. Security > Auto-lock now exposes C7's 5, 15, 30 and 60 minute choices, with a default of 15. |
| Discover tiles   | Discover supplies searchable system-browser links for Sidiora DEX, PAX Colosseum and KindleLaunch.                                                                                                         |
| Names            | The Names route uses the shared validated configuration and shows an unavailable state when it is incomplete. Send catches failed name lookups.                                                            |
| Protocol handler | The manifest registers `web+paxeer`; validated links enter the shell route model.                                                                                                                          |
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
| Native bridge    | The registered native session host handles resume protection and wallet App Links; Security offers the native biometric control.                                                                           |

The closure suite exercises the real route parser, registrations and navigation
on both interfaces, plus feature controls and rendered results. Missing entry
points fail explicitly. No missing production module is replaced by a stub.
The test doubles are limited to these existing ports:

- Wallet hooks supply a local account, PIN format, idle setting and a provider
  that rejects unexpected chain requests; signing is a spy.
- Legacy discovery supplies one record to exercise the import offer; this case
  does not replace the legacy reader or test decryption.
- Shell header/navigation hooks, the phone-interface hook and the proof callback are controlled locally;
  the real shell provider, route parser and registry remain in use.
- Portfolio, price and history query hooks return empty reads; the points HTTP
  double answers 42 and the collectibles HTTP double answers an empty page.
- Push state is subscribed and the sendable-token list is empty, allowing the
  real Notifications page to expose its alert controls.
- The cron's campaign, inactivity and transfer-worker ports return local job
  results; the real HTTP handler still checks authorization and invokes them.

Locale rendering uses the real locale provider. These doubles live only in
`apps/wallet/src/goal-1-closure.test.ts`.

## First qualification package record

The release manifest is `sdk/wallet-packages.release.json`. The recorded source
revision is
`sha256:9bbede8b6933bafedd80cc7c4b4911b0c2edd6fc14f185790c267dcab51f4b38`.
Archives are produced under `dist/wallet-packages/` for the shared consumers.

| Package                | Version | Archive                         | Recorded integrity                                                                                |
| ---------------------- | ------- | ------------------------------- | ------------------------------------------------------------------------------------------------- |
| `@paxeer/wallet`       | `0.2.0` | `paxeer-wallet-0.2.0.tgz`       | `sha512-D3KkuJXZpj8h9lyZCEeBxVfiE913JZ5GYlHk/6MjF9zxQ6bZUITVSVwnqb+QJoPx7cjhgWJPWht8w8CONbCfxA==` |
| `@paxeer/wallet-vault` | `0.1.0` | `paxeer-wallet-vault-0.1.0.tgz` | `sha512-7IZD51OiIoaADYXx0cLwzALENSN204wFQQcUOQ9VPPOf5DZwjfiNabkozhWuE8QjgDBS5XT92zgEThYNGJPOdw==` |
| `@paxeer/wallet-core`  | `0.1.0` | `paxeer-wallet-core-0.1.0.tgz`  | `sha512-JU7hXSQfgRO5xU/by9UWtnO+nTbDSErCry0EUZ/Jcw3GpHAR5XjekcpMHLJwty0X+7bHOZxJg4Cl51TQnoWKDw==` |

The first qualification run produced source revision
`sha256:9b09bba348ffdf26bb53ae199b091c77d0d20856656269ff66ab7648fe0723b9`
and the following different archive integrities:

| Package                | Rebuilt integrity                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `@paxeer/wallet`       | `sha512-QecEKAhdRM7Mb2xD+w0ZQz96q6q8zlGwEQi2roT/zDfbb+CqOXzw94dYRtQf++83DMQ9RbV+ddTN2aUdX2Ajng==` |
| `@paxeer/wallet-vault` | `sha512-ytw0tgO8hNw9mD9eLUuQoJF2Bpzn0SvhBTZ6jeFbus4nvFaBcZXN921zSsFTeJLYzoyPOe1sec6cNmp3+DaS7g==` |
| `@paxeer/wallet-core`  | `sha512-TGu2ukxXOw+rxk7LtZLxwyPXH6L5D1iAt9AMg+5zx91sE8gtQNFx1ZifmNdrXXXkFVJGI5C5X6ATrGUwWwt/yA==` |

The before/after comparison and `pack.mjs --check` both failed. The committed
manifest remains unchanged. Release preparation must reconcile the manifest and
archives with the final package sources before consumers take them.

## First qualification record

The declared gate covers package installation, boundaries, reproducible packing,
SDK/vault/core tests, both app TypeScript configurations, Goal 1 app cases,
gateway contracts, service checks and TypeScript builds, broker tests with local
PostgreSQL, deployment-definition tests and the wallet production-image build.
Android builds and the browser services' Chromium suites belong to their own
task gates. No existing case is removed, disabled or weakened by this closure.

The run uses Node 24.22.0 and pnpm 10.34.9. The starting native revision is
`sha256:4b93b85161b5c81bdce445032dedb36f1084645324590aeaf42ded693bdee4e8`.
The full declared gate stopped with exit 1 at the release-manifest comparison.
Subsequent declared checks are run independently so that the first failure does
not conceal the remaining qualification results. Logs are under
`.logs/goal-1-closing/`; `gate-command.txt` contains the exact full command and
`results.jsonl` records each subsequent command, exit code and log path.

| Check                                                                                                            | Result                                                               | Log under `.logs/goal-1-closing/` |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------- |
| Full `p4.closing` gate                                                                                           | Exit 1 at `cmp` after packing                                        | `gate.log`                        |
| `sh scripts/wallet-packages/install.sh`                                                                          | Exit 0                                                               | `gate.log`                        |
| `node scripts/wallet-packages/check.mjs`                                                                         | Exit 0; all three packages built and checked                         | `gate.log`                        |
| `node --test scripts/wallet-packages/check.test.mjs`                                                             | Exit 0                                                               | `gate.log`                        |
| `node scripts/wallet-packages/pack.mjs`                                                                          | Exit 0; subsequent manifest comparison exits 1                       | `gate.log`                        |
| `node scripts/wallet-packages/pack.mjs --check`                                                                  | Exit 1; release differs                                              | `stage-07.log`                    |
| `node --test scripts/wallet-packages/pack.test.mjs`                                                              | Exit 1; source revision and release differ                           | `stage-08.log`                    |
| SDK Vitest: `gateway-provider`, `standalone-package`, `provider`, `idempotency-gate`                             | Exit 1; 208 passed, 9 failed                                         | `stage-09.log`                    |
| `pnpm --dir sdk/wallet-vault exec vitest run`                                                                    | Exit 0; 154 passed                                                   | `stage-10.log`                    |
| `pnpm --dir sdk/wallet-core exec vitest run`                                                                     | Exit 0; 180 passed                                                   | `stage-11.log`                    |
| `pnpm --dir apps/wallet run typecheck`                                                                           | Exit 0                                                               | `stage-12.log`                    |
| `pnpm --dir apps/wallet exec tsc -p tsconfig.build.json --noEmit`                                                | Exit 0                                                               | `stage-13.log`                    |
| App Vitest: complete declared Goal 1 selection                                                                   | Exit 1; 1,397 passed, 24 failed across 131 files                     | `stage-14.log`                    |
| `pnpm --dir services/wallet/gateway run typecheck`                                                               | Exit 0                                                               | `stage-15.log`                    |
| Gateway Vitest: `cors-idempotency.test.ts`, `contract-goal1.test.ts`                                             | Exit 0; 86 passed                                                    | `stage-16.log`                    |
| `sh scripts/wallet-services/install.sh`                                                                          | Exit 0                                                               | `stage-17.log`                    |
| `node --test scripts/wallet-services/check.test.mjs`                                                             | Exit 0                                                               | `stage-18.log`                    |
| `node scripts/wallet-services/check.mjs`                                                                         | Exit 0                                                               | `stage-19.log`                    |
| Connect `tsc -p tsconfig.json --noEmit`                                                                          | Exit 0                                                               | `stage-20.log`                    |
| Browser controller `tsc -p tsconfig.json --noEmit`                                                               | Exit 0                                                               | `stage-21.log`                    |
| Browser agent `tsc -p tsconfig.json --noEmit`                                                                    | Exit 0                                                               | `stage-22.log`                    |
| `sh services/wallet/connect/scripts/with-postgres.sh pnpm --dir services/wallet/connect exec vitest run`         | Exit 1; 140 passed, 1 failed                                         | `stage-23.log`                    |
| `node --test scripts/wallet-services/check-deploy.test.mjs`                                                      | Exit 0                                                               | `stage-24.log`                    |
| `node scripts/wallet-services/check-deploy.mjs`                                                                  | Exit 0                                                               | `stage-25.log`                    |
| `node apps/wallet/scripts/check-image-build.mjs`                                                                 | Exit 0; production build and runtime layout verified                 | `stage-26.log`                    |
| Pytest availability check                                                                                        | Exit 0                                                               | `stage-27.log`                    |
| `python3 -m pytest -q` for `test_wallet_wallet_pwa.py`, `test_wallet_folder.py`, `test_wallet_wallet_connect.py` | Exit 0; 32 passed                                                    | `stage-28.log`                    |
| `sh scripts/wallet-packages/with-docker.sh sh scripts/wallet-packages/check-image.sh`                            | Exit 0; runtime image, builder image and offline smoke checks passed | `stage-29.log`                    |

The first focused closure run reported 13 passed and 5 failed cases on its starting revision. The findings at that revision were:

| Required repair                                                           | Exact code paths                                                                                                                                                                                       |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Replace the old idle choices `[1, 5, 15, 30]` with C7's `[5, 15, 30, 60]` | `apps/wallet/src/widgets/security/AutoLockPage.tsx`                                                                                                                                                    |
| Make the lock view follow all ten interface languages                     | `apps/wallet/src/widgets/lock/LockScreen.tsx`, `apps/wallet/src/widgets/lock/wording.ts`                                                                                                               |
| Register Connected apps and its Settings entry                            | `apps/wallet/src/widgets/settings/settingsPages.ts`, `apps/wallet/src/widgets/settings/settingsIndex.ts`, `apps/wallet/src/widgets/settings/SettingsWidget.tsx`                                        |
| Register Browser and Agent wallets in the route model and shell           | `apps/wallet/src/domains/shell/index.ts`, `apps/wallet/src/widgets/shell/routeRegistry.tsx`, `apps/wallet/src/widgets/browser/shell-route.tsx`, `apps/wallet/src/widgets/agentWallets/shell-route.tsx` |

These paths are outside the closing task's two documentation/test writes. The
closure does not register substitute routes or weaken the failed expectations.
The route names `browser`, `agent-wallets` and Settings slug `connected-apps`
follow requirement 7.7 and the declared feature entry points; the tests consume
the existing shell parser and registry interfaces. No shared seam file is
missing within the closing task's writes, and no production stub is created.

### Other findings from the first qualification

- `sdk/wallet-packages.release.json`: the recorded source revision and all three
  integrities differ from the rebuilt release. `pack.mjs --check` and
  `scripts/wallet-packages/pack.test.mjs` each exit 1.
- `sdk/wallet/test/idempotency-gate.test.ts`: nine cases expect capability
  discovery once per provider or a single `/healthz` read. The frozen C1/C6
  contract requires discovery immediately before each send. The existing
  expectations and the contract require reconciliation; no case is changed here.
- `apps/wallet/src/lib/wallet-read-and-notification-contracts.test.ts`: the
  campaign and subscription doubles reject requests with trailing slashes,
  producing 500 responses instead of the expected answers.
- `apps/wallet/src/wallet/local-mode.test.tsx`: a lock case receives `signed-out`
  instead of `locked`.
- `apps/wallet/src/wallet/local-switch.test.tsx`: eight cases expect raw vault
  refusal codes but receive user-facing refusal text.
- `apps/wallet/src/widgets/security/biometric-row.test.tsx`: native search returns
  the passkey row and misses the localized biometric title.
- `apps/wallet/src/widgets/portfolio/ManageTokensSheet.test.tsx`: its wallet
  provider double lacks the `useWallet` export used by the home view.
- `apps/wallet/src/widgets/portfolio/TokenList.test.tsx`: a token-icon URL
  expectation omits the trailing slash returned by the component.
- `apps/wallet/src/widgets/settings/SettingsSearch.test.tsx`: a case expects the
  passkey search entry to be absent but receives it.
- `apps/wallet/src/widgets/settings/SettingsWidget.test.tsx`: sign-out and row
  coverage expectations disagree with the current Settings index; another case
  requires Price alerts to be absent, conflicting with Goal 1 requirement 5.2.
- `services/wallet/connect/test/internal.test.ts`: the inert-factory case expects
  `createWalletConnectAdapter(config).available` to be false and receives true.

Each failure is retained for its owning task. Every declared check was attempted;
the full gate is not qualified. The Docker recipe in
`docker/wallet-pwa/Dockerfile` uses Node 22.22.0 and emitted an unsupported-engine
warning for packages declaring Node >=24, despite both image smoke checks
passing. Runtime compatibility with that older image remains a release review
item; the recipe is unchanged by this task.

## Repair cycle 2

The supplied comparison uses native revision
`sha256:9ad4c4220a7e451b229b9a83ca2f54cb0368d93035d7ba88ce260311cc1c6628`.
Its full gate exited 1. The latest tree includes the Browser and Agent wallets
routes, Connected apps registration and translated lock wording; the earlier
missing-route and lock-wording findings are historical.

The initial closure run in this cycle reproduced two failures (16 passed):
Auto-lock's contract mismatch and the Connected apps title assertion. The latter
was a test error: `settingsPages.ts` passes `showHeading: false` because the shell
owns the heading. The repaired case observes the shell header call, the actual
`data-settings-page` marker, the unavailable-service message and the Settings
search result. It still requires the real registered route to navigate on both
interfaces. The only new double is the existing shell-header hook's call spy.

The following blockers cannot be repaired in the two closing files:

| Blocker                                                                                                                                                                                      | Required code outside this task                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auto-lock still exports `[1, 5, 15, 30]`; C7 requires `[5, 15, 30, 60]`. The assertion remains intact.                                                                                       | `apps/wallet/src/widgets/security/AutoLockPage.tsx` must expose the contract choices, with its provider setting type updated if necessary.               |
| The image build cannot resolve `@paxeer/wallet-core/swap/ports` from the swap address facade. The facade also imports `@paxeer/wallet-core/swap/sdk/addresses`; neither subpath is exported. | Reconcile `apps/wallet/src/lib/swap/sdk/addresses.ts` with the public surface in `sdk/wallet-core/package.json` and `sdk/wallet-core/src/swap/index.ts`. |

The image error concerns production imports. `tsconfig.build.json` excludes
`**/*.test.*`, and the PWA version calculation also excludes test files; the
closure test cannot supply the missing production export. No test-time package
rewrite or substitute export is introduced.

The supplied app run reports 1,425 passed, 39 failed and seven skipped cases;
those skips are inherited and none is added here. Its comparison also reports
existing browser fixture type errors, existing SDK/app/broker failures, and
release/image failures without this change. Generated tarballs and `dist` files
are build outputs, not closing deliverables; qualification must rebuild them
from package sources.

The focused repair checks produced the following results. Logs are under
`.logs/goal-1-repair-2/`; the matching `.exit` files record command exit codes.

| Command                                                             | Result                                                                                                                              | Log                 |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `pnpm --dir apps/wallet exec vitest run src/goal-1-closure.test.ts` | Exit 1; 17 passed, 1 failed. Connected apps passes; Auto-lock retains the C7 mismatch.                                              | `closure-after.log` |
| `pnpm --dir apps/wallet run typecheck`                              | Exit 2; two errors in `src/widgets/browser/browser-view.test.tsx`, at lines 103 and 155. No closure-test type errors were reported. | `typecheck.log`     |
| `node apps/wallet/scripts/check-image-build.mjs`                    | Exit 1; the production build cannot resolve `@paxeer/wallet-core/swap/ports`.                                                       | `image-build.log`   |

The browser fixture in `apps/wallet/src/widgets/browser/browser-view.test.tsx`
must return `ConnectSession[]` from its session-list double and supply the
required `ConnectPeer.icons` field. That file is outside the closing writes.
The supplied gate also reports a missing `sdk/wallet-packages.release.json`;
the package record above describes the first qualification and does not certify
the current release. The complete gate was not rerun in this repair cycle; its
reported result remains exit 1, and the focused results do not qualify it.

The frozen contract and all owner-decision boundaries remain unchanged.

## Repair cycle 3

The supplied gate compares against native revision
`sha256:304903cddf706f2d3b9ef567d315fd9dba08883b3320baaad500fa5f8e29b504`
and exits 1. Connected apps continues to pass. The only newly failing case is
the retained C7 Auto-lock assertion. The app selection reports 1,428 passed,
36 failed and seven inherited skips; the token-detail failure passed on a
repeat run and is reported as intermittent. The SDK selection now passes.

Inspection confirms that the Auto-lock failure requires changes to
`apps/wallet/src/widgets/security/AutoLockPage.tsx` and
`apps/wallet/src/wallet/WalletProvider.tsx`. The page exports `[1, 5, 15, 30]`,
and the provider's `localIdleMinutes` and `setLocalIdleMinutes` use
`IdleMinutes`, which excludes 60. The existing vault session interface in
`sdk/wallet-vault/src/session.ts` distinguishes `KeptIdleMinutes`, which includes
60. The page and provider must use the kept-session contract consistently;
changing the closing test cannot make the missing option available to users.

The supplied image-build check again exits 1 on
`@paxeer/wallet-core/swap/ports`. Inspection confirms that
`sdk/wallet-core/package.json` exports `./swap` but neither of the deep subpaths
imported by `apps/wallet/src/lib/swap/sdk/addresses.ts`. The production facade
and package surface need the reconciliation recorded in cycle 2. A local Node
resolution probe exits 1 with `MODULE_NOT_FOUND` for the public swap entry and
both deep imports, so the current installed dependencies do not provide a
separate reproduction of the supplied image-build result.

The two closing files cannot repair these production interfaces. This cycle
adds no stub, assumed interface, test exception or skipped case. The existing
closure test is unchanged. The full gate is not rerun in this cycle; the
supplied run records the current verification failures, and the closing gate
remains unqualified.

## Repair cycle 4

The supplied gate compares against native revision
`sha256:e933159023be123d28311dc9ce30a81596c9fdf75faf4c595a42ea064f16a462`
and exits 1 with no newly failing test cases. The Auto-lock repair has landed:
`AutoLockPage.tsx` exposes `[5, 15, 30, 60]`, the application's session type
includes those values, and the provider starts with 15 minutes. The earlier
Auto-lock findings are historical. Both app TypeScript checks now pass in the
supplied run; the earlier browser-fixture type errors are also historical.

The remaining counted failure is the production image-layout build. Its
unresolved import is still `@paxeer/wallet-core/swap/ports`, introduced by
`apps/wallet/src/lib/swap/sdk/addresses.ts`. That file also re-exports
`@paxeer/wallet-core/swap/sdk/addresses`; neither subpath appears in
`sdk/wallet-core/package.json`. Reconcile that facade with the public exports
in `sdk/wallet-core/src/swap/index.ts` and the package manifest. These paths are
outside the closing writes. Neither a test double nor documentation can make
the production imports resolve: the production TypeScript configuration and
PWA source-version calculation exclude the closure test.

The supplied report retains ten failures already present without the closing
files, plus release-manifest and Docker-image failures. Three cases passed
when repeated and are classified as intermittent in that report. No existing
case is weakened, removed or skipped.

The local command
`pnpm --dir apps/wallet exec vitest run src/goal-1-closure.test.ts` exits 0:
all 18 cases pass with the existing assertions intact. The full gate is not rerun in this cycle,
and remains unqualified. No additional stub or assumed interface is introduced.

## Repair cycle 5

The supplied gate compares against native revision
`sha256:ac427bf072ddac36bcd85d71710ce43678473413998d68ab3336cbe87f144945`
and exits 1 with no newly failing test cases. Its image-layout check
(`node apps/wallet/scripts/check-image-build.mjs`) now passes. The earlier swap
import failure is not present in that supplied run. Local source inspection
still finds the two deep imports and no matching package exports, so the
supplied image-layout result is recorded for its stated revision rather than
claimed as a new local build result.

The remaining counted failure is
`sh scripts/wallet-packages/with-docker.sh sh scripts/wallet-packages/check-image.sh`.
Compilation, TypeScript and page generation complete, then Docker fails to
extract the builder image with `no space left on device` while writing
`/src/apps/wallet/.next/cache/webpack/server-production/0.pack`. The failing
storage is under `/var/lib/docker/containerd/daemon/io.containerd.snapshotter.v1.overlayfs/`.
Image extraction and subsequent smoke checks are therefore unqualified. A
passing compilation does not establish a passing image check.

Resolving this failure requires available Docker storage. It cannot be repaired
by the closure test or this document. If reducing the builder image is chosen,
the relevant source is `docker/wallet-pwa/Dockerfile`, whose build step retains
the compilation cache; any change must preserve the image and smoke checks in
`scripts/wallet-packages/check-image.sh`. Both files are outside this task's
writes. No Docker storage or image recipe is changed here.

The supplied report also retains twelve existing failures, including browser
fixture type errors, app cases and the broker factory case, plus the missing
release-manifest comparison input. Those results remain separate from the
passing closure suite. The earlier cycle 4 TypeScript success does not describe
the cycle 5 browser fixtures.

Local verification in this cycle:

- `pnpm --dir apps/wallet exec vitest run src/goal-1-closure.test.ts`: exit 0,
  all 18 cases pass with the existing assertions intact.
- `df -h /workspace/project`: exit 0, 4.6 GiB available on the workspace
  filesystem at inspection time; this does not establish Docker storage capacity.
- Scoped `git diff --check`: exit 0.

The full gate is not rerun in this cycle. Only this qualification record changes;
no stub, assumed interface, test exception or skipped case is added.

## Owner decisions still open

- Deployment of the wallet, gateway, connection broker, browser controller and
  session service, including production settings and the eventual host cutover.
- DNS records for the connection and browser services, infrastructure spending,
  the machine-provider account and token, and the WalletConnect project id.
- Production origins, names configuration, points availability, push credentials
  and scheduling, relayer availability, and any production feature enablement.
- Attestor policy, custody wording or authority, identity binding and provider
  settings, key delivery, and gas-station enablement.
- Mainnet transactions, registry publication, Android release signing keys,
  push-messaging project creation, store listings and submission.

The closing review performs none of these decisions. Missing route wiring and
failing checks are implementation work, separate from owner decisions.
