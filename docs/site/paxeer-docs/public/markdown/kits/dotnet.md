<!-- Source: https://docs.paxeer.app/kits/dotnet/ -->

# Platform for .NET

Prepare JSON values for Human API operations in C#.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

This platform package has a separate release schedule. Check `sdk/platform/dotnet` for availability before installing.

```
dotnet new console
dotnet add package LayerX.Sdk
```

## Quickstart

Use .NET 10. Replace `Program.cs` with this example and run `dotnet run`.

```
using LayerX.Sdk;
var currency = JsonValue.String("PAX");
Console.WriteLine(currency);
```

## Main calls

Use `PlatformClient` with `HumanHttpTransport`. Request a quote with `HumanMoveQuoteAsync` before an authorized commit.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/platform/dotnet`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
