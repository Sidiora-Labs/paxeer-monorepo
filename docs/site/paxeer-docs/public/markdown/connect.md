<!-- Source: https://docs.paxeer.app/connect/ -->

# Connect to the network

Check the Paxeer X mainnet-beta chain ID, choose a public node and confirm a balance before using a wallet.

## Mainnet-beta

Paxeer X runs v7.2.0. Use EVM chain ID **125** (`0x7d`) and native currency PAX. The consensus chain ID is `hyperpax_125-1`.

Use the root path for both transports. Copy these aliases from `docs/readme/PUBLIC-RPC.md`, which also lists individual nodes for failover.

- HTTPS `https://api-mainnet-beta.paxeer.network`

- WebSocket `wss://api-mainnet-beta.paxeer.network`

- Explorer [Paxscan](https://paxscan.io) (see `apps/wallet/config/env/schema.ts`)

## Check the connection

Run this read-only request from a shell with curl. No wallet is required.

```
export PAXEER_RPC_URL=https://api-mainnet-beta.paxeer.network
export PAXEER_WS_URL=wss://api-mainnet-beta.paxeer.network
curl -fsS "$PAXEER_RPC_URL" -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```

Expect `0x7d` in the result. Stop if the value differs. See [Public RPC endpoints](https://docs.paxeer.app/public-rpc) for subscriptions and error handling.

## Get a test balance

For local experiments, use the [emulator](https://docs.paxeer.app/emulator). Mainnet-beta has no documented public faucet. Request an approved allocation through the operator and check the committed balance in Paxport. The hosted test faucet requires a configured backend and an authorized session. See `docs/paxeer-network.md` and [developer funding](https://docs.paxeer.app/developer-funding).
