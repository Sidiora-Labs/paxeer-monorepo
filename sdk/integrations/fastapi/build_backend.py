from __future__ import annotations

import base64
import csv
import hashlib
import io
import tarfile
import gzip
from pathlib import Path
import tomllib
import zipfile

ROOT = Path(__file__).resolve().parent
PROJECT = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
PACKAGE = "layerx_fastapi"
NAME = PROJECT["name"].replace("-", "_")
VERSION = PROJECT["version"]
DIST_INFO = f"{NAME}-{VERSION}.dist-info"
WHEEL_NAME = f"{NAME}-{VERSION}-py3-none-any.whl"
ZIP_TIME = (1980, 1, 1, 0, 0, 0)


def _metadata() -> bytes:
    project = PROJECT
    requires = "".join(f"Requires-Dist: {value}\n" for value in project["dependencies"])
    for extra, dependencies in sorted(project.get("optional-dependencies", {}).items()):
        requires += f"Provides-Extra: {extra}\n"
        for value in dependencies:
            dependency, separator, marker = value.partition(";")
            condition = f'({marker.strip()}) and ' if separator else ""
            requires += (
                f"Requires-Dist: {dependency.strip()}; {condition}extra == \"{extra}\"\n"
            )
    fields = "".join(f"Project-URL: {k}, {v}\n" for k, v in project["urls"].items())
    fields += "".join(f"Classifier: {v}\n" for v in project["classifiers"])
    fields += "".join(f"License-File: {v}\n" for v in project["license-files"])
    return (
        "Metadata-Version: 2.4\n"
        f"Name: {project['name']}\n"
        f"Version: {VERSION}\n"
        "Summary: Receipt-gated x402 FastAPI integration for the LayerX protocol\n"
        "Requires-Python: >=3.11\n"
        f"{requires}"
        f"License-Expression: {project['license']}\n"
        f"Author: {project['authors'][0]['name']}\n"
        f"{fields}Description-Content-Type: text/markdown\n\n"
        + (ROOT / project["readme"]).read_text(encoding="utf-8")
    ).encode()


def _wheel() -> bytes:
    return (
        "Wheel-Version: 1.0\n"
        "Generator: sidioralabs-layerx-fastapi deterministic backend 1\n"
        "Root-Is-Purelib: true\n"
        "Tag: py3-none-any\n"
        "\n"
    ).encode()


def _runtime_files() -> dict[str, bytes]:
    return {
        f"{PACKAGE}/{path.name}": path.read_bytes()
        for path in sorted((ROOT / PACKAGE).iterdir())
        if path.name == "py.typed" or (path.suffix == ".py" and not path.name.startswith("test_"))
    }


def build_sdist(sdist_directory: str, config_settings=None) -> str:
    stem = f"{NAME}-{VERSION}"
    archive = Path(sdist_directory) / f"{stem}.tar.gz"
    archive.parent.mkdir(parents=True, exist_ok=True)
    files = _runtime_files()
    for name in ("build_backend.py", "pyproject.toml", "README.md", "CHANGELOG.md",
                 "examples/quickstart.py", *PROJECT["license-files"]):
        files[name] = (ROOT / name).read_bytes()
    files["PKG-INFO"] = _metadata()
    with gzip.GzipFile(str(archive), "wb", mtime=0) as stream:
        with tarfile.open(fileobj=stream, mode="w") as tar:
            for name, data in sorted(files.items()):
                info = tarfile.TarInfo(f"{stem}/{name}")
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
    return archive.name


def _source_files(root: Path) -> dict[str, bytes]:
    files = _runtime_files()
    for name in PROJECT["license-files"]:
        files[f"{DIST_INFO}/licenses/{name}"] = (root / name).read_bytes()
    data = f"{NAME}-{VERSION}.data/data/share/sidioralabs-layerx-fastapi"
    for name in ("examples/quickstart.py", "CHANGELOG.md"):
        files[f"{data}/{name}"] = (root / name).read_bytes()
    files[f"{DIST_INFO}/METADATA"] = _metadata()
    files[f"{DIST_INFO}/WHEEL"] = _wheel()
    return files


def _record(files: dict[str, bytes]) -> bytes:
    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\n")
    for name, content in sorted(files.items()):
        digest = base64.urlsafe_b64encode(hashlib.sha256(content).digest()).rstrip(b"=").decode()
        writer.writerow((name, f"sha256={digest}", len(content)))
    writer.writerow((f"{DIST_INFO}/RECORD", "", ""))
    return output.getvalue().encode()


def _write_entry(archive: zipfile.ZipFile, name: str, content: bytes) -> None:
    info = zipfile.ZipInfo(name, ZIP_TIME)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    archive.writestr(info, content, compresslevel=9)


def build_wheel(
    wheel_directory: str,
    config_settings: object | None = None,
    metadata_directory: str | None = None,
) -> str:
    del config_settings, metadata_directory
    root = Path(__file__).resolve().parent
    destination = Path(wheel_directory)
    destination.mkdir(parents=True, exist_ok=True)
    files = _source_files(root)
    files[f"{DIST_INFO}/RECORD"] = _record(files)
    wheel_path = destination / WHEEL_NAME
    with zipfile.ZipFile(wheel_path, "w") as archive:
        for name, content in sorted(files.items()):
            _write_entry(archive, name, content)
    return WHEEL_NAME


def get_requires_for_build_wheel(config_settings: object | None = None) -> list[str]:
    del config_settings
    return []
