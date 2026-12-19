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
