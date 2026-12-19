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
