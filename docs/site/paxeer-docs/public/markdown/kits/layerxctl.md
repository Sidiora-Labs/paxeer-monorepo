<!-- Source: https://docs.paxeer.app/kits/layerxctl/ -->

# Node client CLI

Read pending EVM state or inspect a specific block.

[SDKs and tools](https://docs.paxeer.app/kits) / Command-line tools

## Install

The next release includes `layerxctl` as source. This crate disables registry publication. Build it from source.

```
git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
cargo install --path cmd/layerxctl
```

## Quickstart

Use Git and Rust on Unix. Set CONTRACT to a 20-byte target in hex, CALLDATA to ABI-encoded read input and ROOT_DER to a trusted DER certificate file for the HTTPS node. See [Connect to the network](https://docs.paxeer.app/connect).

```
layerxctl read-state --rpc-url "$PAXEER_RPC_URL" --to "$CONTRACT" --data "$CALLDATA" --ca-cert "$ROOT_DER"
```

## Main calls

Use `read-state` with `--block-height` for a historical read. The separate `submit` command broadcasts signed bytes.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `cmd/layerxctl`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
