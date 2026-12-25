import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]


def test_routes_table_lists_archive_not_live() -> None:
    document = (ROOT / "docs/system/routes.md").read_text(encoding="utf-8")
    catalogue = json.loads(
        (ROOT / "tools/paxeer-x/route-catalogue.json").read_text(encoding="utf-8")
    )
    rows = [
        [cell.strip().strip("`") for cell in line.strip("|").split("|")]
        for line in document.splitlines()
        if line.startswith("| ")
    ]
    prefix = "/explorer/backend/api/v2/paxeer-x"
    for suffix in (
        "archive/anchors",
        "archive/receipts",
        "archive/receipts/{id}",
        "capabilities",
    ):
        path = f"{prefix}/{suffix}"
        served = f"/api/v2/paxeer-x/{suffix}"
        matches = [row for row in rows if row[1] == served]
        assert matches == [["GET", served, "Explorer origin/header checks"]], served
        hosted = [route for route in catalogue["routes"] if route["path"] == path]
        assert len(hosted) == 1, path
        route = hosted[0]
        assert route["upstream_path"] == served
        assert (route["method"], route["transport"], route["authentication"]) == (
            "GET", "http", "public-read"
        )
        assert (route["timeout_seconds"], route["retries"], route["consumers"]) == (8, 0, ["explorer"])

    paths = [row[1] for row in rows] + [route["path"] for route in catalogue["routes"]]
    for path in paths:
        assert not any(
            path == f"{prefix}/{retired}"
            or path.startswith(f"{prefix}/{retired}/")
            for retired in ("anchors", "receipts")
        ), f"Retired live API route: {path}"
