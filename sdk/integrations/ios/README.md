# LayerXMobile 0.1.0

Use LayerXMobile in an iOS wallet to request short-lived sessions from your broker,
read the human API, verify receipts and handle signed events. This release targets
Paxeer v7.2.0, chain 125, Swift 5.9+, iOS 15+ and macOS 12+.

## Install

After the 0.1.0 releases of LayerXSDK and LayerXMobile, add this dependency in Package.swift.

```swift
.package(url: "https://github.com/Sidiora-Labs/LayerXMobile.git", exact: "0.1.0")
```

Add `.product(name: "LayerXMobile", package: "LayerXMobile")` to the app target.
SwiftPM resolves LayerXSDK 0.1.0 and Swift Crypto 3.12.5.

## Check the installation

Run `swift run --package-path examples/quickstart Quickstart` on macOS.
This reads the package identity and checks the node in
[docs/wiki/PublicRpc.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/wiki/PublicRpc.md).
Expect `LayerXMobile 0.1.0 chain 125`. No account or broker is needed.

```swift
import Foundation
import LayerXMobile

var request = URLRequest(url: URL(string: "https://api1.mainnet-beta.paxeer.network/")!)
request.httpMethod = "POST"
request.setValue("application/json", forHTTPHeaderField: "Content-Type")
request.httpBody = Data(#"{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}"#.utf8)
let (data, response) = try await URLSession.shared.data(for: request)
struct Reply: Decodable { let result: String }
guard (response as? HTTPURLResponse)?.statusCode == 200,
      try JSONDecoder().decode(Reply.self, from: data).result == "0x7d"
else { throw URLError(.badServerResponse) }
print(platform_int_ios().name, platform_int_ios().version, "chain 125")
```

## Use the wallet API

Your operator supplies the human API URL, a session broker URL and trusted event public
keys. Keep service credentials on the server. The public RPC above serves chain queries.
See the [configuration guide](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/platform/content/framework/ios.md).

| Call | Use |
| --- | --- |
| `try LayerXMobile(declaredKeys: settings)` | Supply `layerx.service_url`, `layerx.session_broker_url` and `layerx.event_public_key.<id>`. |
| `try await mobile.client.profile()` | Read the profile using a brokered session. |
| `try mobile.gate()` | Create a receipt gate with trusted `layerx.receipt_keys`. |
| `try await mobile.consume(rawBody:headerFields:handle:)` | Verify original bytes and headers and claim delivery before calling the handler. |

Catch `MobileIntegrationError` and inspect `code` for configuration, session,
verification and delivery failures. Propagate other SDK and transport errors.
The quickstart throws on HTTP, decoding or chain mismatch failures.

[Source and homepage](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/integrations/ios)
| [Report a bug](https://github.com/Sidiora-Labs/paxeer-monorepo/issues/new?title=%5Bsdk%2Fintegrations%2Fios%5D%20)
| [Apache-2.0](LICENSE) | [NOTICE](NOTICE)
