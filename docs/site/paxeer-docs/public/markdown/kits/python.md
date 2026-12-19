<!-- Source: https://docs.paxeer.app/kits/python/ -->

# Platform for Python

Prepare Python payment requests and read execution evidence.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

Use the following commands after the next release.

```
python3 -m venv .venv
. .venv/bin/activate
python -m pip install layerx-sdk==0.1.0
```

## Quickstart

Save as check.py and run python check.py.

```
from layerx_sdk import PxClient

chain_id = PxClient("https://api-mainnet-beta.paxeer.network").get_chain_id()
if chain_id != 125:
    raise RuntimeError("Unexpected chain")
print("Paxeer X", chain_id)
```

## Source

See `services/agent/sdk/python` for the package, examples and changelog.
