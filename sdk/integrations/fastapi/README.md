# LayerX for FastAPI

FastAPI service authors can challenge unpaid requests with x402, check receipts before releasing a resource and handle signed webhooks. Use Python 3.11 or later with Paxeer X v7.2.0 (chain 125).

## Quickstart

Install the integration and the HTTP client for the local test. Save the following as `quickstart.py` and run `python quickstart.py`. The example sends one request through FastAPI and reads the chain ID at the public endpoint in [docs/readme/PUBLIC-RPC.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/readme/PUBLIC-RPC.md). Expect `eip155:125`. No payment or account is needed.

```sh
python -m pip install sidioralabs-layerx-fastapi==0.1.0 'httpx>=0.27,<0.29'
```

```python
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

## Protect a resource

| Call | Use |
| --- | --- |
| `canonical_json(value)` | Encode protocol JSON deterministically. |
| `read_declared_config(environment)` | Validate the offer, receipt keys and webhook settings. |
| `mount_layerx(app, options)` | Register the resource and webhook handlers with FastAPI. |
| `create_layerx_mount(options)` | Construct handlers for custom routing. |
| `decode_payment_required_header(value)` | Inspect the offer in a 402 response. |

See [the paid API](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/sdk/integrations/fastapi/examples/paid_api.py) for `LayerXMountOptions`. Supply your resource handler, a durable fulfillment repository, a delivery store and an event handler. Pin trusted receipt and webhook public keys on the server. Replace the single-process delivery store before running multiple workers.

Configuration errors raise `IntegrationError`. Protocol checks raise `MiddlewareError`. Inspect their `code` fields. HTTP 402 carries an offer. Release content only through the verified handler. RPC and HTTP failures in the example raise exceptions.

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
