<!-- Source: https://docs.paxeer.app/kits/fastapi/ -->

# FastAPI

Protect Python routes and validate webhook configuration.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Use the following commands after the next release.

```
python3 -m venv .venv
. .venv/bin/activate
python -m pip install layerx-fastapi==0.1.0 httpx
```

## Quickstart

Save as check.py and run python check.py.

```
import json
from urllib.request import Request, urlopen
from fastapi import FastAPI
from fastapi.testclient import TestClient
from layerx_fastapi import canonical_json

app = FastAPI()

@app.get("/network")
def network():
    body = canonical_json({"jsonrpc": "2.0", "id": 1, "method": "eth_chainId", "params": []})
    request = Request("https://api-mainnet-beta.paxeer.network", body.encode(),
                      {"Content-Type": "application/json"})
    with urlopen(request, timeout=10) as response:
        if json.load(response).get("result") != "0x7d":
            raise RuntimeError("Check Paxeer RPC")
    return {"network": "eip155:125"}

with TestClient(app) as client:
    print(client.get("/network").raise_for_status().json())
```

## Source

See `sdk/integrations/fastapi` for the package, examples and changelog.
