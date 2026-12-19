# LayerX.Sdk for .NET

Use this .NET 10 library for Agent and Human API clients, native program payloads and receipt checks. Targets Paxeer v7.2.0, EVM chain ID 125.

## Install

In a .NET 10 console project run `dotnet add package LayerX.Sdk --version 0.1.0` after publication.

## Quickstart

The public endpoint comes from [tools/platform/cli/README.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/tools/platform/cli/README.md). This read needs no wallet.

```csharp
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
```

Replace Program.cs and run `dotnet run`. The result is a hexadecimal count.

## API guide

| Call | Purpose |
| --- | --- |
| `Chains.EncodeCall` | Encode a registry query. |
| `Chains.DecodeGetChain` | Read a returned chain record. |
| `Chains.VirtualChainId` | Derive the EVM identifier. |

Invalid arguments throw ArgumentException. HTTP failures throw HttpRequestException. Check for a JSON-RPC error before reading result in production.

[Source](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/platform/dotnet) | [Issues](https://github.com/Sidiora-Labs/paxeer-monorepo/issues) | [Apache-2.0](LICENSE) | [Notices](NOTICE)
