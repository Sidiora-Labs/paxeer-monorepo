<!-- Source: https://docs.paxeer.app/kits/swift/ -->

# Platform for Swift

Read the chain registry with LayerXSDK 0.1.0 from source.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

Extract `LayerXSDK-0.1.0.tar.gz` beside your Swift 5.9 executable package. Add the first line to the package dependencies and the second to your executable target dependencies in `Package.swift`. Remote installation awaits a standalone package root or registry release.

```
.package(path: "../LayerXSDK")
.product(name: "LayerXSDK", package: "LayerXSDK")
```

## Quickstart

Use [main.swift](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/sdk/platform/swift/examples/quickstart/main.swift) from the archive as your executable entry point. Run the package to print the registered chain count in hexadecimal without a wallet.

```
swift run
```

## Main calls

Use `PlatformClient` with `HumanHTTPTransport`. Call `humanMoveQuote` before `humanMoveCommit`.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/platform/swift`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
