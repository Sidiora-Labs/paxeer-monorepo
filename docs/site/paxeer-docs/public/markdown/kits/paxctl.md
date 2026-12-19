<!-- Source: https://docs.paxeer.app/kits/paxctl/ -->

# Node operations CLI

Inspect available node and workflow management commands.

[SDKs and tools](https://docs.paxeer.app/kits) / Command-line tools

## Install

Build the 0.0.70 source archive with Go 1.26. The upstream module path installs a different client.

```
go build -trimpath -o paxctl .
./paxctl --version
./paxctl chain-id https://api-mainnet-beta.paxeer.network
```
