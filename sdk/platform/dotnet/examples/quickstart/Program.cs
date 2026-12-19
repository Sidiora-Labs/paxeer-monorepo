using System.Net.Http.Json;
using System.Text.Json;
using LayerX.Sdk;

using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
var data = "0x" + Convert.ToHexStringLower(Chains.EncodeCall("chainCount"));
var request = new { jsonrpc = "2.0", id = 1, method = "eth_call",
    @params = new object[] { new { to = Chains.Address, data }, "latest" } };
using var response = await http.PostAsJsonAsync("https://api1.mainnet-beta.paxeer.network/", request);
response.EnsureSuccessStatusCode();
var body = await response.Content.ReadFromJsonAsync<JsonElement>();
Console.WriteLine(body.GetProperty("result").GetString());
