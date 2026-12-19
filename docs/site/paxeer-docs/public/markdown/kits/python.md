<!-- Source: https://docs.paxeer.app/kits/python/ -->

# Platform for Python

Prepare Python payment requests and read execution evidence.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

Publication is planned for the next release of `layerx-sdk`.

```
python3 -m venv .venv
. .venv/bin/activate
python -m pip install layerx-sdk
```

## Quickstart

Use Python 3.11 or later on a Unix shell. Save the example as `check.py` and run `python check.py`.

```
from layerx_sdk import IdempotencyKey
key = IdempotencyKey("checkout-125")
print(type(key).__name__)
```

## Main calls

Pass the key to `ProductionClient.human` for a single logical operation. Use `PaymentRpc` for node requests.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `services/agent/sdk/python`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
