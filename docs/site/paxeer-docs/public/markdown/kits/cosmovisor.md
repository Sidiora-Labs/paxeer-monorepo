<!-- Source: https://docs.paxeer.app/kits/cosmovisor/ -->

# Cosmovisor

Supervise a node binary across scheduled upgrades.

[SDKs and tools](https://docs.paxeer.app/kits) / Command-line tools

## Install

Publication is planned for the next release of `github.com/Sidiora-Labs/Paxeer-X-Network/sdk/cosmovisor`.

```
git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
make -C sdk cosmovisor
```

## Quickstart

Use Git, Make and Go. Inspect the built executable without starting a node.

```
go version -m sdk/cosmovisor/cosmovisor
```

## Main calls

Configure `DAEMON_NAME` and `DAEMON_HOME` before starting the supervisor. It forwards arguments to the daemon.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/cosmovisor`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
