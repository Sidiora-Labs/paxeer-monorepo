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
