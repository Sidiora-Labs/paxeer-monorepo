<!-- Source: https://docs.paxeer.app/kits/swift/ -->

# Platform for Swift

Quote payments and verify execution receipts from Swift.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

Publication is planned for the next release of `LayerXSDK`. Use Git and Swift 5.9 or newer on macOS for this source install.

```
git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
swift build --package-path sdk/platform/swift
```

## Quickstart

Stay in the repository root to exercise the library through its tests. In a Swift package, use a local path dependency pointing to the source directory.

```
swift test --package-path sdk/platform/swift
```

## Main calls

Use `PlatformClient` with `HumanHTTPTransport`. Call `humanMoveQuote` before `humanMoveCommit`.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/platform/swift`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
