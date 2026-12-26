# Releasing paxd

A Paxeer X Network release is one git tag, one [`tools/release/version.json`](tools/release/version.json)
and a set of files built from that tag and recorded in `SHA256SUMS`. The LayerX kernel inside
`paxd` executes and orders each transaction and builds each block; validators check and commit it. A receipt is final when its block is
committed. The EVM chain ID is `125` (`0x7d`); public node JSON-RPC uses the root URLs listed in
[Public RPC endpoints](docs/site/paxeer-docs/src/app/public-rpc/page.tsx).

## Release identity

Release **v7.4.0** carries the governed minor plan **v7.4.0**. Both fields in
[`tools/release/version.json`](tools/release/version.json) must read `v7.4.0`.
[`node/upgrades.go`](node/upgrades.go) declares and registers `NamesUpgrade`.
It takes the plan name from [the names precompile](precompiles/names/layout.go).
Check the applied heights of `v7.0`, `v7.1.0` and `v7.2.0` in that order.

Read the [release notes](docs/release/7.4.0-release-notes.md) and use the
[operator runbook](docs/release/7.4.0-operator-runbook.md). Verify the scheduled minor plan
before starting a rolling upgrade. Finish before the plan height.

- The release tag is `paxeer-network/` + `version`. `tools/release/build-paxd.sh --print-tag` prints
  it.
- The `Paxeer / Release Check` workflow ([`.github/workflows/paxeer-release-check.yml`](.github/workflows/paxeer-release-check.yml))
  runs on pull requests that touch the node, the release tooling or the price sidecar. For 7.4.0,
  it rejects a version that is not semantic, an `upgrade` name other than the declared
  `NamesUpgrade`, `MakerProtectionUpgrade`, `CallerPaymentUpgrade`, `MergeUpgrade`, `AnchorStoreDeleteUpgrade` or `V6120Upgrade`,
  a tag that already exists, or a version that is not newer than the latest `paxeer-network/v*` tag,
  and then runs the
  reproducibility check. On pull requests it also checks consensus-changing commits against
  [the consensus commit policy](docs/release/consensus-commits.md).

## Building a release

`tools/release/build-paxd.sh` builds the release from the current checkout. Its only flag is
`--print-tag`; the merged package uses `PAXD_DIST_DIR` (output directory), `PAXD_COMMIT` (version
metadata and commit-date source), `SOURCE_DATE_EPOCH`, `CC` and `CXX` from the environment.
The compiler defaults are `gcc` and `g++`.
`PAXD_COMMIT` must resolve to `HEAD`; the builder requires a clean checkout,
including no untracked source files. Build from the intended tag's checkout.

The kernel and program runtime are linked into `paxd`; no separate kernel-daemon artifact is
built or published. Build the merged package:

```sh
tools/release/build-paxd.sh
tools/release/reproducible-check.sh
```

- Toolchains are pinned and checked before anything builds: Go must equal the `go` line of `go.mod`
  (`GOTOOLCHAIN=local`), `rustc` the channel of `rust-toolchain.toml`, and both the C and C++ compilers the
  `CC_VERSION` of `tools/release/toolchain.env`.
- The kernel and programs native libraries are built with `make paxd-native-libs` and their hashes
  recorded in `native-libs.sha256`.
- `paxd` is built from `./daemon/paxd` with `-trimpath -buildvcs=false`, tags `netgo ledger`, an empty
  build id and the version variables (`Name`, `AppName`, `Version`, `Commit`, `BuildTags`), with
  `CGO_ENABLED=1`, fixed `CGO_*FLAGS`, `LC_ALL=C`, `TZ=UTC` and `SOURCE_DATE_EPOCH` defaulting to the
  commit date.
- The price sidecar is built from the `layerx-oracle-feeder` package of `services/platform`.

Output goes to `dist/paxeer-network/vX.Y.Z/` (or `PAXD_DIST_DIR`):

- `paxd-vX.Y.Z-<os>-<arch>` and `price-sidecar-vX.Y.Z-<os>-<arch>`;
- on linux/amd64, `libwasmvm.x86_64.so`, `libwasmvm152.x86_64.so` and `libwasmvm155.x86_64.so`,
  each checked against `wasm-runtime/libwasmvm-linux.sha256`;
- `native-libs.sha256`, recording `build/liblayerx.a` and
  `programs/target/release/liblayerx_programs_sandbox.a` (the archives are linked into the node,
  not copied into the release directory);
- `upgrade-info.json`, written by `tools/release/upgrade_info.py release`: the plan name and the
  download URL of the linux/amd64 `paxd` asset with its SHA-256 for offline preflight verification;
- `source-revision.txt`, containing the full source commit;
- `SHA256SUMS` over every other file.

`tools/release/reproducible-check.sh` builds twice into separate directories, removes the kernel
archive, generated build directory and programs target directory between builds, and uses an empty
Go build cache for the second build. It prints both `SHA256SUMS` and fails unless the native library
hashes and every file hash match. The builder recreates its output directory, so use a dedicated
`PAXD_DIST_DIR`. The release metadata generator requires the linux/amd64 node asset; use a
linux/amd64 build host for the complete release package.

## Publishing

1. Review plan `v7.4.0` with info `{"upgradeType":"minor"}` and the proposed height.
2. Open a pull request that sets `version` and `upgrade` in `tools/release/version.json`, with the
   upgrade handler registered under that name. `Paxeer / Release Check` validates the identity and
   runs the reproducibility check.
3. Merge it to `main` after the workflow configuration and plan checks agree with the release.
4. Tag the merge commit and push the tag:

   ```sh
   git tag -s paxeer-network/vX.Y.Z -m "Paxeer X Network vX.Y.Z" <commit>
   git push origin paxeer-network/vX.Y.Z
   ```

5. `Paxeer / Release Publish` ([`.github/workflows/paxeer-release-publish.yml`](.github/workflows/paxeer-release-publish.yml))
   runs on the tag, or by hand with an existing tag as input. It checks the tag against
   `version.json`, invokes `build-paxd.sh`, combines the versioned release notes with git-cliff changes from
   [`.github/cliff.toml`](.github/cliff.toml), and creates the GitHub release with every file of the
   release directory attached. The run summary lists `SHA256SUMS` and the release URL.
6. On the build host, compare the published release with a local build of the same tag:

   ```sh
   tools/release/verify-release.sh --tag paxeer-network/vX.Y.Z --dist dist/paxeer-network/vX.Y.Z
   ```

   It requires the asset names to equal the files of the local release directory, every published
   `SHA256SUMS` line to equal the local line, and every file on both sides to match its own
   `SHA256SUMS`. It needs an authenticated `gh`.

## Verifying a published binary

Rebuild a tag with its build script and compare the resulting release package.
For an earlier release package, read its script and asset list first; its package may include retired components.

```sh
git clone https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
git checkout paxeer-network/vX.Y.Z
tools/release/build-paxd.sh
tools/release/verify-release.sh --tag paxeer-network/vX.Y.Z --dist dist/paxeer-network/vX.Y.Z
```

Build on linux/amd64 with the pinned Go, Rust, C and C++ toolchains. The verifier downloads the
release assets and checks their names, checksum manifests and file hashes against the local
release package. To check downloaded files without rebuilding, run
`sha256sum --check SHA256SUMS` in the download directory.

## Operating v7.4.0

Follow the [rolling upgrade procedure](docs/release/7.4.0-operator-runbook.md).
Use the binary map in the published `upgrade-info.json` only for artifact checks.
Governance takes exactly `{"upgradeType":"minor"}`. Leave the historical merge
keys and the local rehearsal's synthetic upgrade files out of this rollout.

Read back the exact Info on chain before voting and again before the first swap.
Replace one node at a time before H. Start with a follower outside the pool, then
the remaining followers, then validators as each resumes signing. Switch the
block-producing primary last. Reserve a full cancellation vote plus margin.
Cancel in time if any node lacks its approved digest, falls behind or disagrees
on the plan. At H observe block progress. There is no scheduled stop or swap.

### Recovery after a failed activation

Keep writes off and coordinate recovery with the other operators.
[`rollback.sh`](tools/release/rollback.sh) refuses a same-chain snapshot restore.
Use `ROLLBACK_ISOLATED_FORK=true` only for a fork with a different consensus chain ID,
fresh validator identities, loopback listeners and peers, and peer discovery disabled.

For forward recovery, stage a separate `paxd` compatible with the committed state.
Set `RECOVERY_BIN` to its absolute path and `RECOVERY_SHA256` to its verified digest
in the rollout file. Check the inputs with `--forward --readiness` before running
`tools/release/rollback.sh --env-file <file> --forward --execute`. The script
journals the validator signing high-water mark and switches binaries without
replacing live data. Run the same command with `--forward --verify` in place of
`--forward --execute` to check the running binary and block progress past the halt height.

## Testing the release tooling

`tools/release/tests/run-all.sh` runs every release tooling suite once (build, identity, reproducibility,
verify-release, rehearsal, stage, swap, snapshot, rollback, env templates and workflows) followed by
the operator-input and receipt checks.

## Sign-off checklist

- [ ] `version` and `upgrade` in `tools/release/version.json` are correct and the upgrade handler for
      `upgrade` is registered in `node/upgrades.go`.
- [ ] `Paxeer / Release Check` passed on the release commit.
- [ ] Release workflow and build-test configuration use only the merged artifact set, and the plan
      validation matches the intended upgrade handler.
- [ ] `Paxeer / Release Publish` is green and the release carries `paxd`, the price sidecar,
      the three linux/amd64 libwasmvm libraries, `native-libs.sha256`, `source-revision.txt`,
      `upgrade-info.json` and `SHA256SUMS`.
- [ ] `verify-release.sh` passed on the build host, and at least one maintainer rebuilt the tag and got
      the same `SHA256SUMS`.
- [ ] The upgrade rehearsal passed on the release candidate and its receipt is kept for
      `fleet_check.py`.
- [ ] The proposal names `v7.4.0` with minor info and validators have independently verified the release hashes.
- [ ] The rollout pins the published `paxd` sha256.
