import tarfile
import tomllib
from pathlib import Path
from typing import get_args

import pytest

import build_backend
import layerx_sdk as sdk


ROOT = Path(__file__).resolve().parents[1]


def test_package_contract():
    manifest = tomllib.loads((ROOT / "pyproject.toml").read_text())
    assert sdk.layerx_sdk_py_package() == {
        "name": manifest["project"]["name"],
        "version": manifest["project"]["version"],
        "contract_major": manifest["tool"]["layerx-build"]["contract-major"],
    }
    assert sdk.platform_sdk_python()["version"] == manifest["project"]["version"]
    assert set(sdk.AGENT_OPERATIONS).isdisjoint(sdk.RETIRED_OPERATION_NAMES)
    assert set(get_args(sdk.Operation)) - set(sdk.AGENT_OPERATIONS) == {
        "budget.state", "mcp.invoke", "policy.dry_run",
    }
    assert set(sdk.AGENT_OPERATIONS) <= set(get_args(sdk.Operation))


def test_source_distribution(tmp_path):
    filename = build_backend.build_sdist(str(tmp_path))
    with tarfile.open(tmp_path / filename) as archive:
        names = {member.name.split("/", 1)[1] for member in archive}
    assert {"LICENSE", "NOTICE", "PKG-INFO", "README.md", "build_backend.py",
            "layerx_sdk/py.typed", "examples/quickstart.py"} <= names
    assert not any("__pycache__" in name or name.startswith("tests/") for name in names)


def test_chain_id(monkeypatch):
    client = sdk.PxClient("https://api-mainnet-beta.paxeer.network")
    result = "0x7d"

    def read(method, params):
        assert (method, params) == ("eth_chainId", [])
        return result

    monkeypatch.setattr(client, "_call_result", read)
    assert client.get_chain_id() == 125
    result = "0x07d"
    with pytest.raises(ValueError, match="invalid-chain-id"):
        client.get_chain_id()
