<!-- Source: https://docs.paxeer.app/kits/protocol/ -->

# Go contract bindings

Check the incipio chain identifier and inspect deployment roles.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `github.com/Sidiora-Technologies/KindleLaunch/protocol`.

```
git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
cd sdk/launchpad/protocol
go mod download
```

## Quickstart

Use Git and Go 1.25. The constant should be 125.

```
go doc ChainID
go doc Deployment.BoundContracts
```

## Main calls

Read `ChainID` before using `Deployment.BoundContracts` to resolve contract addresses.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/protocol`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
