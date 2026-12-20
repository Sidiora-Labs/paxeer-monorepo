<!-- Source: https://docs.paxeer.app/kits/swift/ -->

# Platform for Swift

Read the chain registry with LayerXSDK 0.1.0 from source.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Source build

Build `LayerXSDK` from source, in the monorepo at `sdk/platform/swift`. The library is not in a registry.

## Quickstart

In a Swift executable package beside the checkout, add the local dependency and link the product to your target.

```
.package(path: "../paxeer-monorepo/sdk/platform/swift")
.product(name: "LayerXSDK", package: "swift")
```

Use [main.swift](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/sdk/platform/swift/examples/quickstart/main.swift) from the checkout as your executable entry point. Run the package to print the registered chain count in hexadecimal without a wallet.

```
swift run
```

## Main calls

Use `PlatformClient` with `HumanHTTPTransport`. Call `humanMoveQuote` before `humanMoveCommit`.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/platform/swift`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
