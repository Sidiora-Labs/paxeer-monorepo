<!-- Source: https://docs.paxeer.app/kits/gateway-python/ -->

# Chainflow for Python

Prepare a synchronous or asynchronous market data client.

[SDKs and tools](https://docs.paxeer.app/kits) / Chainflow data gateway

## Install

Publication is planned for the next release of `chainflow-data-gateway`.

```
python3 -m venv .venv
. .venv/bin/activate
python -m pip install chainflow-data-gateway
```

## Quickstart

Use Python 3.11 or later on a Unix shell. Save the example as `check.py` and run `python check.py`.

```
from chainflow_data_gateway import ChainflowDataGateway
with ChainflowDataGateway() as client:
    print(callable(client.gateway.list_health))
```

## Main calls

Expect True. For a real request set the REST credential on the server before calling `gateway.list_health()`. Use `AsyncChainflowDataGateway` in an event loop.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/chainflow/python`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
