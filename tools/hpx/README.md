# hpx 3.1.0

This Bash command manages Paxeer nodes on Linux with systemd. Anyone can check the network without installing a node. See the [operations guide](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/tools/hpx/OPERATIONS.md) for node requirements and the separately operated peer registry.

## Install

Extract the release archive and run `install -Dm755 hpx "$HOME/.local/bin/hpx"` with `$HOME/.local/bin` on PATH. The quickstart needs Bash, curl and jq.

## Quickstart

On Paxeer X v7.2.0 the EVM chain ID is 125 (0x7d). This read uses the public HTTPS endpoint in [docs/readme/PUBLIC-RPC.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/readme/PUBLIC-RPC.md). No account or local node is required.

```sh
hpx chain-id
```

## Commands

| Command | Effect |
| --- | --- |
| `chain-id` | Check the public RPC and print 125. |
| `status`, `info`, `logs` | Inspect the local node. |
| `setup`, `update`, `remove` | Change the host installation as root. |
| `--help`, `--version` | Show the full command list or version. |

A failed request or unexpected chain ID writes to stderr and exits nonzero. Only run administrative commands on a host you control.

## Node and fleet operators

`HPX_MIRROR` selects the artifact and library mirror. The monorepo contains the peer registry in `tools/hpx/registry` and its deployment files in [hosting/](hosting/).

`tools/hpx/publish.sh` checks the staged `paxd` against `tools/release/version.json` and the build provenance file selected by `HPX_BUILD_PROVENANCE`. Its `version`, `source_revision` and `paxd_sha256` must match the release, checkout and executable. Missing or inconsistent identity data aborts publication.

For `stake-fleet.sh`, set `HPX_ENV_FILE` to select a configuration file. Explicit shell values override file values. After an interruption, keep the original work directory so the fleet tool can check the payment hash and reuse the same signed bytes on retry.

## Project

[Repository](https://github.com/Sidiora-Labs/paxeer-monorepo) · [Homepage](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/tools/hpx) · [Bugs](https://github.com/Sidiora-Labs/paxeer-monorepo/issues)

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
