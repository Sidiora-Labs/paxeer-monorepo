# layerxctl 0.1.0

Use layerxctl to query a Paxeer node or submit an already signed transaction. The client pins an operator-supplied DER trust anchor for HTTPS and permits plain HTTP only on loopback.

## Install

On Linux amd64 run `install -Dm755 layerxctl-0.1.0-linux-amd64 "$HOME/.local/bin/layerxctl"` with that directory on PATH. Once the LayerX crates are released, use `cargo install layerxctl --version 0.1.0` with Rust 1.91.1 or newer. The example uses OpenSSL and the Debian system trust store. Use an independently trusted copy of ISRG Root X2 on other systems.

## Quickstart

On Paxeer X v7.2.0 the EVM chain ID is 125 (0x7d). This read uses the public HTTPS endpoint in [docs/readme/PUBLIC-RPC.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/readme/PUBLIC-RPC.md). No account or local node is required.

```sh
openssl x509 -in /etc/ssl/certs/ISRG_Root_X2.pem -outform DER -out root.der
layerxctl chain-id --rpc-url https://api-mainnet-beta.paxeer.network --ca-cert root.der
```

## Commands

| Command | Effect |
| --- | --- |
| `chain-id` | Print the decimal EVM chain ID. Expect 125. |
| `read-state --to HEX40 --data HEX` | Read pending state or supply `--block-height N`. |
| `submit --transaction FILE` | Send a signed binary EIP-1559 transaction once. |
| `--help`, `--version` | Print usage or the package version. |

Each network command takes --rpc-url and, for HTTPS, --ca-cert. Invalid input and RPC errors go to stderr with a nonzero exit status. Inspect stdout before retrying a submission. A submitted result does not confirm a verified receipt.

## Project

[Repository](https://github.com/Sidiora-Labs/paxeer-monorepo) · [Homepage](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/cmd/layerxctl) · [Bugs](https://github.com/Sidiora-Labs/paxeer-monorepo/issues)

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
