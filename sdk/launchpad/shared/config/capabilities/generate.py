"""Generate frozen.json from the immutable v1 catalogue and deployment releases."""
import hashlib
import json
from pathlib import Path

here = Path(__file__).resolve().parent
source = (here / "../../../protocol/contracts/v1/capabilities.json").read_bytes()
entries = []
for entry in json.loads(source)["capabilities"]:
    entries.append({
        "id": entry["id"],
        "state": entry["state"],
        "requiredForRelease": entry["requiredForRelease"],
        "prerequisites": [{k: p[k] for k in ("id", "kind", "state")}
                          for p in entry["prerequisites"]],
    })

version = "paxeer125-v7.1.0"
# Multicall evaluates each child independently. Never include a permit or For selector.
entries.append({
    "id": "caller_payment",
    "state": "blocked",
    "requiredForRelease": False,
    "prerequisites": [{"id": "v7.1.0", "kind": "deployment", "state": "blocked"}],
    "routerSignatures": [
        "buy(address,uint256,uint256,uint256)",
        "sell(address,uint256,uint256,uint256)",
        "swapTokenForToken(address,address,uint256,uint256,uint256)",
        "createMarket(string,string,uint8,address)",
    ],
})
catalog = {
    "schemaVersion": 1,
    "sourceSha256": hashlib.sha256(source).hexdigest(),
    "capabilities": entries,
    "released": [
        {"id": "core_market", "deploymentVersion": "paxeer125-v6.12.0"},
        {"id": "core_market", "deploymentVersion": version},
        {"id": "caller_payment", "deploymentVersion": version},
    ],
}
(here / "frozen.json").write_text(json.dumps(catalog, indent=2) + "\n")
