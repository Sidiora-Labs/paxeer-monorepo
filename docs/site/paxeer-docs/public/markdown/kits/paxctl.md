<!-- Source: https://docs.paxeer.app/kits/paxctl/ -->

# Node operations CLI

Inspect available node and workflow management commands.

[SDKs and tools](https://docs.paxeer.app/kits) / Command-line tools

## Source build

Build `paxctl` from source, in the monorepo at `tools/paxctl`. Fork replacements prevent installation by version. You can also use a release executable.

```
cd tools/paxctl
go build -trimpath -o paxctl .
./paxctl --version
./paxctl chain-id https://api-mainnet-beta.paxeer.network
```
