<!-- Source: https://docs.paxeer.app/kits/gateway-go/ -->

# Chainflow for Go

Access market, explorer and price feed services from Go.

[SDKs and tools](https://docs.paxeer.app/kits) / Chainflow data gateway

## Install

Publication is planned for the next release of `chainflow-data-gateway`.

```
git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
cd sdk/chainflow/go
go mod download
```

## Quickstart

Use Git and Go 1.25. The module path has no host, so use the checked-in workspace and inspect the services on Client. The consumer example under testdata shows the local module replacement.

```
go test ./... -run TestCoinGeckoListMarketsParamsCommaJoinsIDs
go doc Client
```

## Main calls

`NewClient` accepts request options. With a configured REST credential, call `Gateway.ListHealth` with a context and check the error.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/chainflow/go`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
