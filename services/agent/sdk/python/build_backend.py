from __future__ import annotations

import base64
import csv
import gzip
import hashlib
import io
import tarfile
import tomllib
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PROJECT = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]
NAME = PROJECT["name"].replace("-", "_")
VERSION = PROJECT["version"]
DIST_INFO = f"{NAME}-{VERSION}.dist-info"
WHEEL_NAME = f"{NAME}-{VERSION}-py3-none-any.whl"
ZIP_TIME = (1980, 1, 1, 0, 0, 0)


def _metadata() -> bytes:
    headers = [
        "Metadata-Version: 2.4",
        f"Name: {PROJECT['name']}",
        f"Version: {VERSION}",
        f"Summary: {PROJECT['description']}",
        f"Author: {PROJECT['authors'][0]['name']}",
        f"Requires-Python: {PROJECT['requires-python']}",
        f"License-Expression: {PROJECT['license']}",
        *(f"License-File: {name}" for name in PROJECT["license-files"]),
        *(f"Classifier: {value}" for value in PROJECT["classifiers"]),
        *(f"Project-URL: {name}, {url}" for name, url in PROJECT["urls"].items()),
        "Description-Content-Type: text/markdown",
    ]
    for extra, dependencies in PROJECT["optional-dependencies"].items():
        headers.append(f"Provides-Extra: {extra}")
        headers.extend(f"Requires-Dist: {dep}; extra == '{extra}'" for dep in dependencies)
    return ("\n".join(headers) + "\n\n").encode() + (ROOT / PROJECT["readme"]).read_bytes()


def _wheel() -> bytes:
    return (
        b"Wheel-Version: 1.0\n"
        b"Generator: sidioralabs-layerx-sdk deterministic backend 1\n"
        b"Root-Is-Purelib: true\n"
        b"Tag: py3-none-any\n"
        b"\n"
    )


def _sources() -> dict[str, bytes]:
    paths = [
        *ROOT.glob("layerx_sdk/**/*.py"),
        *ROOT.glob("layerx_sdk/**/*.pyi"),
        ROOT / "layerx_sdk/py.typed",
        ROOT / "layerx_sdk/generated/guarantees.md",
        *ROOT.glob("examples/*.py"),
    ]
    files = {}
    for path in paths:
        if path.resolve() != path:
            raise ValueError(f"Unexpected link: {path.name}")
        files[path.relative_to(ROOT).as_posix()] = path.read_bytes()
    return files


def build_sdist(sdist_directory: str, config_settings: object | None = None) -> str:
    del config_settings
    files = _sources()
    for name in ("pyproject.toml", "build_backend.py", "README.md", "CHANGELOG.md", *PROJECT["license-files"]):
        files[name] = (ROOT / name).read_bytes()
    files["PKG-INFO"] = _metadata()
    prefix = f"{NAME}-{VERSION}"
    target = Path(sdist_directory) / f"{prefix}.tar.gz"
    target.parent.mkdir(parents=True, exist_ok=True)
    with gzip.GzipFile(str(target), "wb", mtime=0) as stream:
        with tarfile.open(fileobj=stream, mode="w", format=tarfile.PAX_FORMAT) as archive:
            for name, content in sorted(files.items()):
                entry = tarfile.TarInfo(f"{prefix}/{name}")
                entry.size = len(content)
                archive.addfile(entry, io.BytesIO(content))
    return target.name


def _wheel_files() -> dict[str, bytes]:
    files = {}
    data_root = f"{NAME}-{VERSION}.data/data/share/sidioralabs-layerx-sdk"
    for name, content in _sources().items():
        files[f"{data_root}/{name}" if name.startswith("examples/") else name] = content
    files[f"{data_root}/CHANGELOG.md"] = (ROOT / "CHANGELOG.md").read_bytes()
    for name in PROJECT["license-files"]:
        files[f"{DIST_INFO}/licenses/{name}"] = (ROOT / name).read_bytes()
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
    destination = Path(wheel_directory)
    destination.mkdir(parents=True, exist_ok=True)
    files = _wheel_files()
    files[f"{DIST_INFO}/RECORD"] = _record(files)
    wheel_path = destination / WHEEL_NAME
    with zipfile.ZipFile(wheel_path, "w") as archive:
        for name, content in sorted(files.items()):
            _write_entry(archive, name, content)
    return WHEEL_NAME


def get_requires_for_build_wheel(config_settings: object | None = None) -> list[str]:
    del config_settings
    return []
