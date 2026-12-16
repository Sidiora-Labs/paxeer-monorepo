"""Project committed product route contracts into the node's public catalogue."""
import json
from pathlib import Path

root = Path(__file__).resolve().parent.parent
source = json.loads((root / "tools/paxeer-x/route-catalogue.json").read_text())
service_fields = {
    "id", "purpose", "exposure", "discovery_path", "transport",
    "authentication", "version",
}
private_route_fields = {
    "upstream", "upstream_path", "source", "owner_source",
    "forwarded_headers", "attestor_authorization_headers",
}
services = [
    {key: value for key, value in service.items() if key in service_fields}
    for service in source["services"] if service["exposure"] == "product"
]
public_ids = {service["id"] for service in services}
catalogue = {
    "schema": source["schema"],
    "chain_id": source["chain_id"],
    "canonical_origin": source["canonical_origin"],
    "services": services,
    "routes": [
        {key: value for key, value in route.items() if key not in private_route_fields}
        for route in source["routes"] if route.get("service") in public_ids
    ],
}
# These methods are served by the node itself, independently of hosted discovery.
catalogue["services"].append({
    "id": "node_rpc", "purpose": "Committed inference, oracle and pool reads",
    "exposure": "product", "discovery_path": "/", "transport": "json-rpc",
    "authentication": "none", "version": "1",
})
for name in (
    "px_getInferenceRooms", "px_getInferenceRoom", "px_getInferenceRoomAt", "px_getInferenceDeal",
    "px_getInferencePeer", "px_getInferencePeerAt", "px_getInferenceReceipts",
    "px_getOracleRound", "px_getOracleRounds", "px_getPools",
    "px_getPool", "px_quotePool",
):
    catalogue["routes"].append({
        "id": "node_rpc:" + name, "service": "node_rpc", "method": name,
        "path": "/", "transport": "json-rpc", "authentication": "none",
        "version": "1", "consumers": (
            ["developer"] if name in ("px_getInferenceRoomAt", "px_getInferencePeerAt")
            else ["wallet", "explorer", "developer"]
        ),
    })
for name in ("px_getOracleRound", "px_getOracleRounds", "px_getPools", "px_getPool", "px_quotePool"):
    assert sum(route.get("method") == name for route in catalogue["routes"]) == 1, name
(root / "rpc/px_route_catalogue.json").write_text(json.dumps(catalogue, indent=2) + "\n")
