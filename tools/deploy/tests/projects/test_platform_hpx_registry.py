"""Check the hpx-registry project definition against its image sources."""

from __future__ import annotations

import ast
import fnmatch
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
DEFINITION = ROOT / "deploy/projects/platform/hpx-registry.kvx"
DOCKERFILE = ROOT / "docker/hpx-registry/Dockerfile"
SOURCE_FILES = (
    ROOT / "tools/hpx/registry/main.go",
    ROOT / "docker/hpx-registry/entrypoint.sh",
    ROOT / "docker/search-front/real-ip.sh",
)
ENV_NAME = re.compile(r"^PLATFORM_HPX_REGISTRY_[A-Z0-9_]+$")


def _parse_kvx(path: Path) -> dict[str, dict[str, object]]:
    sections: dict[str, dict[str, object]] = {}
    section: dict[str, object] | None = None
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("[") and stripped.endswith("]"):
            section = sections.setdefault(stripped[1:-1], {})
            continue
        if section is None or "=" not in stripped:
            continue
        key, raw = (part.strip() for part in stripped.split("=", 1))
        section[key] = ast.literal_eval(raw)
    return sections


def _source_variables() -> set[str]:
    variables: set[str] = set()
    for line in DOCKERFILE.read_text(encoding="utf-8").splitlines():
        match = re.match(r"\s*ARG\s+([A-Z][A-Z0-9_]*)", line)
        if match:
            variables.add(match.group(1))

    go = SOURCE_FILES[0].read_text(encoding="utf-8")
    variables.update(
        re.findall(r'(?:os\.Getenv|env|envInt)\(\s*"([A-Z][A-Z0-9_]*)"', go)
    )
    for path in SOURCE_FILES[1:]:
        shell = path.read_text(encoding="utf-8")
        variables.update(re.findall(r"\$\{([A-Z][A-Z0-9_]*)", shell))
        variables.update(re.findall(r"\$([A-Z][A-Z0-9_]*)\b", shell))
    return variables


def _copied_sources() -> list[str]:
    copied: list[str] = []
    for line in DOCKERFILE.read_text(encoding="utf-8").splitlines():
        match = re.match(r"\s*COPY\s+(.*)$", line)
        if not match or "--from=" in match.group(1):
            continue
        sources = match.group(1).split()
        sources = [item for item in sources if not item.startswith("--")]
        if len(sources) > 1:
            copied.append(sources[-2])
    return copied


def test_platform_hpx_registry_definition_matches_sources() -> None:
    sections = _parse_kvx(DEFINITION)
    service = sections["service.hpx-registry"]
    variables = sections["vars.hpx-registry"]
    inputs = sections["inputs.hpx-registry"]

    assert service["kind"] == "repo"
    assert service["dockerfile"] == "docker/hpx-registry/Dockerfile"
    assert service["root"] == "."
    assert service["health"] == "/healthz"
    assert service["restart"] == "ALWAYS"
    assert service["replicas"] == 1
    assert service["volume"] == "/srv/hpx"
    assert service["public"] == 1
    assert service["watch"]
    for pattern in service["watch"]:
        assert isinstance(pattern, str)
        assert (ROOT / pattern.removesuffix("/**")).exists(), pattern

    source_variables = _source_variables()
    assert set(variables) == source_variables
    for name, value in variables.items():
        assert isinstance(value, str) and value.startswith("env:")
        env_name = value.removeprefix("env:")
        assert env_name == f"PLATFORM_HPX_REGISTRY_{name}"
        assert ENV_NAME.fullmatch(env_name)
        assert env_name in inputs
        assert inputs[env_name] in {"generated", "provider", "chain", "operator"}

    assert set(inputs) == {
        value.removeprefix("env:")
        for value in variables.values()
        if isinstance(value, str) and value.startswith("env:")
    }

    for copied in _copied_sources():
        assert any(fnmatch.fnmatch(copied, pattern) for pattern in service["watch"]), copied

    entrypoint = (ROOT / "docker/hpx-registry/entrypoint.sh").read_text(encoding="utf-8")
    proxy_helper = (ROOT / "docker/search-front/real-ip.sh").read_text(encoding="utf-8")
    template = (ROOT / "tools/hpx/hosting/nginx-registry.conf.template").read_text(
        encoding="utf-8"
    )
    main = (ROOT / "tools/hpx/registry/main.go").read_text(encoding="utf-8")
    assert "${PORT}" in template and "${HPX_ADDR}" in template
    assert 'mux.HandleFunc("/healthz"' in main
    assert '"${PORT}"' not in entrypoint
    assert "${PORT" in entrypoint and "${HPX_ADDR" in entrypoint
    assert "LAYERX_TRUSTED_PROXIES" in proxy_helper
    assert "PORT" in variables and "HPX_ADDR" in variables


HOSTING = ROOT / "tools/hpx/hosting"
FOUNDATIONS = ROOT / "apps/explorer/toolkit/theme/foundations"
LANDING_COLOUR_ROLES = {
    "--ink": "accent",
    "--ink-press": "accent",
    "--ink-text": "accent",
    "--surface": "canvas",
    "--surface-lowest": "canvas",
    "--surface-low": "surface",
    "--surface-container": "surface",
    "--surface-high": "raised",
    "--surface-highest": "raised",
    "--surface-bright": "raised",
    "--on-surface": "textPrimary",
    "--on-surface-variant": "textSecondary",
    "--outline": "borderStrong",
    "--outline-variant": "hairline",
    "--primary": "accent",
    "--primary-container": "accentSoft",
    "--on-primary": "onAccent",
    "--on-primary-container": "textPrimary",
    "--secondary-container": "raised",
    "--on-secondary-container": "textSecondary",
    "--success": "positive",
    "--warning": "warning",
}


def _landing_style() -> tuple[str, dict[str, str]]:
    page = (HOSTING / "index.html").read_text(encoding="utf-8")
    match = re.search(r"<style>(.*?)</style>", page, re.S)
    assert match is not None
    style = re.sub(r"/\*.*?\*/", "", match[1], flags=re.S)
    root = re.search(r":root\s*\{([^}]+)\}", style)
    assert root is not None
    properties = dict(re.findall(r"(--[\w-]+)\s*:\s*([^;]+);", root[1]))
    return style, properties


def _normalise_colour(value: str) -> str:
    return re.sub(r"\s+", "", value).lower()


def test_landing_page_colours_are_roles_of_the_explorer_palette() -> None:
    palette = (FOUNDATIONS / "palette.ts").read_text(encoding="utf-8")
    dark = re.search(r"const DARK_ROLES = \{(.*?)\n\};", palette, re.S)
    assert dark is not None
    roles = dict(re.findall(r"(\w+):\s*'([^']+)'", dark[1]))
    assert roles and any(value.startswith("rgba(") for value in roles.values())
    style, properties = _landing_style()
    for name, role in LANDING_COLOUR_ROLES.items():
        assert _normalise_colour(properties[name]) == _normalise_colour(roles[role]), name

    # Image data carries the artwork's own palette.
    css = re.sub(r"url\([^)]*\)", "", style)
    literal_pattern = (
        r"#[0-9a-fA-F]{3,8}\b|"
        r"\b(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\([^()]*\)"
    )
    allowed = {_normalise_colour(value) for value in roles.values()}
    for name, value in properties.items():
        if re.search(literal_pattern, value):
            assert name in LANDING_COLOUR_ROLES, name
    literals = re.findall(literal_pattern, css)
    assert literals
    for literal in literals:
        assert _normalise_colour(literal) in allowed, literal
    # Other paint declarations derive from paired properties or CSS inheritance.
    paint = re.findall(
        r"(?:^|[;{])\s*(?:--[\w-]+|color|background(?:-image)?|border(?:-[\w-]+)?|"
        r"outline|box-shadow|mask-image)\s*:\s*([^;{}]+)",
        css,
    )
    for value in paint:
        without_literals = re.sub(literal_pattern, "", value)
        assert not re.search(
            r"\b(?:black|white|red|blue|green|gray|grey)\b", without_literals
        )
    schemes = re.findall(r"color-scheme:\s*([^;]+);", style)
    assert schemes and set(schemes) == {"dark"}
    page = (HOSTING / "index.html").read_text(encoding="utf-8")
    theme = re.search(r'<meta name="theme-color" content="([^"]+)">', page)
    assert theme is not None
    assert _normalise_colour(theme[1]) == _normalise_colour(roles["canvas"])


def test_landing_page_radii_and_shadows_follow_the_explorer_theme() -> None:
    borders = (FOUNDATIONS / "borders.ts").read_text(encoding="utf-8")
    shadows = (FOUNDATIONS / "shadows.ts").read_text(encoding="utf-8")
    style, properties = _landing_style()
    for step, key in {
        "xs": "control",
        "sm": "control",
        "md": "card",
        "lg": "card",
        "xl": "card",
        "full": "pill",
    }.items():
        radius = re.search(rf"\b{key}:\s*\{{ value: '([^']+)' \}}", borders)
        assert radius is not None
        assert properties[f"--shape-{step}"] == radius[1]
    for step, key in {1: "card", 2: "overlay", 3: "overlay"}.items():
        shadow = re.search(rf"\b{key}:\s*\{{ value: '([^']+)' \}}", shadows)
        assert shadow is not None
        expected = shadow[1].replace("{colors.hairline}", "var(--outline-variant)")
        assert properties[f"--elevation-{step}"] == expected
        if expected != "none":
            geometry = re.sub(r"var\([^)]*\)", "", expected).split()
            assert len(geometry) == 4
            assert geometry[2] == "0", "raised surfaces have no shadow blur"
    assert LANDING_COLOUR_ROLES["--outline-variant"] == "hairline"
    for selector in [".feature-card", ".install-card"]:
        card = re.search(re.escape(selector) + r"\s*\{([^}]+)\}", style)
        assert card is not None
        assert "box-shadow: var(--elevation-1);" in card[1]


def test_landing_page_faces_are_one_list_in_every_file() -> None:
    typography = (FOUNDATIONS / "typography.ts").read_text(encoding="utf-8")
    body = re.search(r"BODY_TYPEFACE = .*?\?\? '([^,']+)", typography)
    mono = re.search(r'''MONO_TYPEFACE = '\"([^\"]+)\"''', typography)
    assert body is not None and mono is not None
    body_family, mono_family = body[1], mono[1]
    expected_faces = {
        "Inter-Light.woff2": (body_family, "300"),
        "Inter-Regular.woff2": (body_family, "400"),
        "Inter-Medium.woff2": (body_family, "500"),
        "Inter-Bold.woff2": (body_family, "700"),
        "JetBrainsMono-Regular.woff2": (mono_family, "400"),
        "JetBrainsMono-Medium.woff2": (mono_family, "500"),
    }
    manifest = (HOSTING / "fonts.sha256").read_text(encoding="utf-8").splitlines()
    checksums = {}
    for line in manifest:
        digest, name = line.split()
        assert re.fullmatch(r"[0-9a-f]{64}", digest)
        assert name not in checksums
        checksums[name] = digest
    assert set(checksums) == set(expected_faces)

    style, properties = _landing_style()
    faces = re.findall(r"@font-face\s*\{([^}]+)\}", style)
    assert len(faces) == len(expected_faces)
    names = []
    for face in faces:
        source = re.search(
            r'src: url\("\./fonts/([^"/]+)"\) format\("woff2"\);', face
        )
        family = re.search(r'font-family: "([^"]+)";', face)
        weight = re.search(r"font-weight: (\d+);", face)
        assert source is not None and family is not None and weight is not None
        names.append(source[1])
        assert (family[1], weight[1]) == expected_faces[source[1]]
        assert "font-style: normal;" in face and "font-display: swap;" in face
    assert len(set(names)) == len(names) and set(names) == set(checksums)
    assert properties["--font-sans"] == (
        f'"{body_family}", "Google Sans", Roboto, ui-sans-serif, system-ui, sans-serif'
    )
    assert properties["--font-mono"] == (
        f'"{mono_family}", ui-monospace, "SFMono-Regular", Menlo, monospace'
    )

    deploy = (HOSTING / "deploy.sh").read_text(encoding="utf-8")
    file_list = re.search(r"FONT_FILES=\((.*?)\)", deploy, re.S)
    assert file_list is not None
    deployed = file_list[1].split()
    assert len(deployed) == len(checksums) and set(deployed) == set(checksums)
    origin = re.search(r'FONT_ORIGIN="([^"]+)"', deploy)
    assert origin is not None
    assert origin[1] == "https://raw.githubusercontent.com"
    docker = DOCKERFILE.read_text(encoding="utf-8")
    assert f'"{origin[1]}/$font_path/$font"' in docker
    assert '"$FONT_ORIGIN/$font_path/$font"' in deploy
    for prefix, publisher in {
        "Inter": "rsms/inter/v4.1/docs/font-files",
        "JetBrainsMono": "JetBrains/JetBrainsMono/v2.304/fonts/webfonts",
    }.items():
        routing = f'{prefix}-*) font_path="{publisher}" ;;'
        assert routing in deploy and routing in docker
    assert "awk '{print $2}' fonts.sha256" in docker
    assert "sha256sum -c fonts.sha256" in docker
    assert 'sha256sum -c "$SCRIPT_DIR/fonts.sha256"' in deploy

    for path in ["nginx.conf", "nginx-registry.conf.template"]:
        nginx = (HOSTING / path).read_text(encoding="utf-8")
        routes = re.findall(r"location ~ (\^/fonts/\S+) \{", nginx)
        assert len(routes) == 1
        # Expand the bounded filename alternatives, then compare the entire set.
        expanded = [routes[0].removeprefix("^/fonts/").removesuffix("$")]
        while any("(" in item for item in expanded):
            alternatives = []
            for item in expanded:
                group = re.search(r"\(\?:([^()]+)\)", item)
                if group is None:
                    alternatives.append(item)
                else:
                    alternatives.extend(
                        item[: group.start()] + option + item[group.end() :]
                        for option in group[1].split("|")
                    )
            assert alternatives != expanded
            expanded = alternatives
        assert set(expanded) == {name.replace(".", r"\.") for name in checksums}
        for name in checksums:
            assert re.fullmatch(routes[0], f"/fonts/{name}")
            assert not re.fullmatch(routes[0], f"/fonts/{name}.extra")
        assert "default_type font/woff2;" in nginx
        assert "location /fonts/ {\n        return 404;" in nginx
        assert "default-src 'self';" in nginx
    page = (HOSTING / "index.html").read_text(encoding="utf-8")
    assert "SIL OPEN FONT LICENSE Version 1.1" in page
    assert "Copyright (c) 2016 The Inter Project Authors" in page
    assert "Copyright 2020 The JetBrains Mono Project Authors" in page
