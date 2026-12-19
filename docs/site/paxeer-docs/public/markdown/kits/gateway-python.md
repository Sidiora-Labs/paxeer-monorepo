<!-- Source: https://docs.paxeer.app/kits/gateway-python/ -->

# Chainflow for Python

Prepare a synchronous or asynchronous market data client.

[SDKs and tools](https://docs.paxeer.app/kits) / Chainflow data gateway

## Install

Use the following commands after the next release.

```
python3 -m venv .venv
. .venv/bin/activate
python -m pip install chainflow-data-gateway==0.1.0
```

## Quickstart

Save as check.py and run python check.py.

```
from chainflow_data_gateway import ChainflowDataGateway

with ChainflowDataGateway() as client:
    print(client.gateway.list_health().strip())
```

## Source

See `sdk/chainflow/python` for the package, examples and changelog.
