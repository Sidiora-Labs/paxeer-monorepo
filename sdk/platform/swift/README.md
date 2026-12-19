# LayerXSDK for Swift

Use this Swift 5.9 library on iOS 15 or macOS 12 and later to encode calls, verify receipts and access Agent and Human services. Targets Paxeer v7.2.0, EVM chain ID 125.

## Install

The manifest lives in a subdirectory. Extract the source archive beside your app under LayerXSDK, add `.package(path: "../LayerXSDK")` to Package.swift and add `.product(name: "LayerXSDK", package: "LayerXSDK")` to your executable target. For a remote dependency, the release needs a separate repository with Package.swift at its root.

## Quickstart

The public endpoint comes from [tools/platform/cli/README.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/tools/platform/cli/README.md). This read needs no wallet.

```swift
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import LayerXSDK

let data = try Chains.encodeCall(.chainCount).map { String(format: "%02x", $0) }.joined()
var request = URLRequest(url: URL(string: "https://api1.mainnet-beta.paxeer.network/")!)
request.httpMethod = "POST"
request.timeoutInterval = 15
request.setValue("application/json", forHTTPHeaderField: "Content-Type")
request.httpBody = try JSONSerialization.data(withJSONObject: [
    "jsonrpc": "2.0", "id": 1, "method": "eth_call",
    "params": [["to": Chains.address, "data": "0x" + data], "latest"] as [Any]
])
let (bytes, _) = try await URLSession.shared.data(for: request)
struct Reply: Decodable { let result: String }
print(try JSONDecoder().decode(Reply.self, from: bytes).result)
```

Use this as main.swift and run `swift run` in your executable package. The result is the registered chain count in hex.

## API guide

| Call | Purpose |
| --- | --- |
| `Chains.encodeCall` | Encode a registry call. |
| `Chains.decodeGetChain` | Decode a returned chain record. |
| `Chains.virtualChainId` | Compute the EVM identifier. |

Handle thrown errors with do/catch. Transport errors propagate from URLSession and a missing JSON-RPC result fails decoding.

[Source](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/platform/swift) | [Issues](https://github.com/Sidiora-Labs/paxeer-monorepo/issues) | [Apache-2.0](LICENSE) | [Notices](NOTICE)
