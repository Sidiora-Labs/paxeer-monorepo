<!-- Source: https://docs.paxeer.app/kits/ios/ -->

# iOS

Check payment evidence on iOS before displaying a settled state.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Publication is planned for the next release of `LayerXMobile`. Use Git and Swift 5.9 or newer on macOS for this source install.

```
git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
swift build --package-path sdk/integrations/ios
```

## Quickstart

Stay in the repository root to exercise the library through its tests. In a Swift package, use a local path dependency pointing to the source directory.

```
swift test --package-path sdk/integrations/ios
```

## Main calls

Use the receipt gate to `verify` evidence and `project` a journey against the expected settlement.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/integrations/ios`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
