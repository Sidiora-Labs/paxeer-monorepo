# sidioralabs-layerx-sdk

Python applications use this typed SDK to read Paxeer state, call the Agent and Human APIs and verify receipts. The network client is synchronous. Install `sidioralabs-layerx-sdk[derivation]` for key derivation, receipt signature verification and credential envelopes.

## Install

Use Python 3.11 or later.

```sh
python -m pip install sidioralabs-layerx-sdk==0.1.0
```

## Read the network

Save this as `quickstart.py` and run `python quickstart.py`.
The public root in [docs/wiki/PublicRpc.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/wiki/PublicRpc.md) accepts `eth_chainId` without a key.
Expect `Paxeer X 125` on the first line.

```python
from layerx_sdk import PxClient

chain_id = PxClient("https://api-mainnet-beta.paxeer.network").get_chain_id()
if chain_id != 125:
    raise RuntimeError("Unexpected chain")
print("Paxeer X", chain_id)
```

## Main calls

| Call | Purpose |
| --- | --- |
| `PxClient.get_chain_id()` | Read the EVM chain ID as an int. |
| `PxClient.get_network()` | Read chain ID and observed heights. |
| `PxClient.get_balances(account)` | Read balances across assets. |
| `Client.call(operation, request)` | Call an Agent operation through your configured transport. |
| `Client.approval_list(request)` | List decisions awaiting review. |
| `parse_amount(text)` | Parse a canonical unsigned decimal into an int. |
| `verify_sequencer_receipt` | Check a receipt with independently trusted keys. |

Catch `PxRpcError` for RPC errors, `OSError` for transport failures and `ValueError` for malformed responses. Invalid amounts raise `ValueError` or `OverflowError`.

## Compatibility

Paxeer X v7.2.0, chain ID 125. [SDK compatibility](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/sdk/COMPATIBILITY.md) covers contract 2.x, node interface 1.x and daemon 0.1.x.
An observed height or a transaction hash alone cannot prove settlement.

## License

Apache-2.0. See [LICENSE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/sdk/python/LICENSE) and [NOTICE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/sdk/python/NOTICE).
