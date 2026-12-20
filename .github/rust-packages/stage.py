"""Build the public Rust archives without changing the checkout."""

import argparse
import hashlib
import re
import shutil
import subprocess
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LAYERX = ROOT / "services/agent"
PROGRAMS = ROOT / "programs"
CRATES = {
    "layerx-types": LAYERX / "crates/layerx-types",
    "layerx-wire": LAYERX / "crates/layerx-wire",
    "layerx-crypto": LAYERX / "crates/layerx-crypto",
    "layerx-program-sdk": PROGRAMS / "sdk/rust",
}


def stage(old, source, dest):
    text = (source / "Cargo.toml").read_text()
    manifest = tomllib.loads(text)
    package = manifest["package"]
    name = "sidioralabs-" + old
    if package["name"] not in (old, name):
        raise ValueError(f"Unexpected package in {source}")

    # Only copy tracked publication inputs, even when the checkout has build output.
    tracked = subprocess.check_output(["git", "ls-files", "-z"], cwd=source)
    files = set(tracked.decode().split("\0"))
    for pattern in package["include"]:
        glob = pattern.removeprefix("/")
        if glob.endswith("/**"):
            glob += "/*"
        for path in source.glob(glob):
            relative = path.relative_to(source)
            if str(relative) in files and path.is_file() and not path.is_symlink():
                (dest / relative).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, dest / relative)

    text = text.replace(f'name = "{old}"', f'name = "{name}"', 1)
    text = text.replace("docs.rs/layerx-types", "docs.rs/sidioralabs-layerx-types")
    text = re.sub(r'^repository = .*$', f'repository = "{package["homepage"]}"', text, flags=re.M)
    if "lib" not in manifest:
        text += f'\n[lib]\nname = "{old.replace("-", "_")}"\n'

    # Keep paths for Cargo's workspace packaging order. Cargo removes them on upload.
    text = text.replace('layerx-types = { version', 'layerx-types = { package = "sidioralabs-layerx-types", version')
    for key, dep in manifest.get("dev-dependencies", {}).items():
        if isinstance(dep, dict) and "path" in dep and "version" not in dep:
            text = re.sub(rf"^{re.escape(key)} = .*\n", "", text, flags=re.M)
    # The explicit integration test targets live outside the publication include list.
    text = re.sub(r'\[\[test\]\]\nname = .*\npath = "tests/.*"\n\n', "", text)
    (dest / "Cargo.toml").write_text(text)

    readme = dest / "README.md"
    title, body = readme.read_text().split("\n", 1)
    title = title.replace("# " + old, "# " + name)
    body = body.replace(f"cargo add {old}@", f"cargo add {name}@")
    readme.write_text(f"{title}\n\nThe crate is `{old}` inside the monorepo and `{name}` on crates.io.\n{body}")


def workspace(out):
    layerx = (LAYERX / "Cargo.toml").read_text()
    programs = (PROGRAMS / "Cargo.toml").read_text()
    common = tomllib.loads(layerx)["workspace"]["package"]
    sdk = tomllib.loads(programs)["workspace"]["package"]
    if any(sdk[key] != value for key, value in common.items()):
        raise ValueError("The two workspaces need separate package metadata")
    sha2 = re.search(r"^sha2 = .*", programs, re.M).group()
    settings = layerx[layerx.index("[workspace.package]"):]
    settings = settings.replace("[workspace.dependencies]", "[workspace.dependencies]\n" + sha2)
    (out / "Cargo.toml").write_text(
        '[workspace]\nmembers = ["layerx-*"]\nresolver = "2"\n\n' + settings
    )
    lock = (LAYERX / "Cargo.lock").read_text()
    (out / "Cargo.lock").write_text(lock.replace('"layerx-types"', '"sidioralabs-layerx-types"'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    out = parser.parse_args().destination.resolve()
    if out.is_relative_to(ROOT) or out.exists():
        parser.error("Choose a new directory outside the repository")
    out.mkdir(parents=True)
    workspace(out)
    for old, source in CRATES.items():
        stage(old, source, out / old)
    subprocess.run(["cargo", "package", "--workspace", "--target-dir", "target"], cwd=out, check=True)
    for old in CRATES:
        name = "sidioralabs-" + old
        folder = out / "target/package" / (name + "-0.1.0")
        manifest = tomllib.loads((folder / "Cargo.toml").read_text())
        if manifest["package"]["name"] != name or manifest["lib"]["name"] != old.replace("-", "_"):
            raise ValueError(f"Unexpected identity for {old}")
        for key, dep in manifest.get("dependencies", {}).items():
            if key in CRATES and (dep.get("package") != "sidioralabs-" + key or dep["version"] != "=0.1.0"):
                raise ValueError(f"Unexpected dependency on {key}")
        archive = folder.with_name(folder.name + ".crate")
        print(hashlib.sha256(archive.read_bytes()).hexdigest(), archive.name)


if __name__ == "__main__":
    main()
