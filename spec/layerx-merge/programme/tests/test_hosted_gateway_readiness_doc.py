"""Keep hosted gateway readiness pages aligned with the Rust response."""

from html import unescape
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[4]
SOURCE = ROOT / "services/platform/hosted/gateway/src/main.rs"
BACKEND_SOURCE = ROOT / "services/platform/hosted/gateway/src/backend_availability.rs"
DOCUMENTS = (
    "docs/site/paxeer-docs/src/app/platform-api/page.tsx",
    "docs/wiki/HostedGateway.md",
)


def document_text(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    if path.suffix != ".tsx":
        return text
    text = re.sub(
        r"<h([1-6])(?:\s[^>]*)?>(.*?)</h\1>",
        lambda match: "\n\n" + "#" * int(match[1]) + " " + match[2] + "\n\n",
        text,
        flags=re.DOTALL,
    )
    text = re.sub(r"</?code(?:\s[^>]*)?>", "`", text)
    text = re.sub(
        r"<(?:Link|a)\b[^>]*href=[\"']([^\"']+)[\"'][^>]*>(.*?)</(?:Link|a)>",
        lambda match: "[" + match[2] + "](" + match[1] + ")",
        text,
        flags=re.DOTALL,
    )
    text = re.sub(r"</(?:p|div|section|ul|ol)>", "\n\n", text)
    text = re.sub(r"<[^>]+>", "", text)
    return unescape(text)


def function_body(source: str, name: str) -> str:
    start = source.index(f"fn {name}(")
    opening = source.index("{", start)
    depth = 0
    for index in range(opening, len(source)):
        if source[index] == "{":
            depth += 1
        elif source[index] == "}":
            depth -= 1
            if depth == 0:
                return source[opening + 1:index]
    raise AssertionError(f"unterminated source function: {name}")


def readiness_section(path: Path) -> str:
    document = document_text(path)
    try:
        return document.split("## Readiness\n", 1)[1].split("\n## ", 1)[0]
    except IndexError as error:
        raise AssertionError(f"{path}: missing Readiness section") from error


def source_names() -> tuple[list[str], list[str], list[str]]:
    source = SOURCE.read_text(encoding="utf-8")
    readiness = function_body(source, "readiness")
    chain = function_body(source, "paxeer_chain_readiness")
    consensus = function_body(source, "consensus_readiness")
    scope = function_body(source, "gateway_readiness_scope")
    extract = lambda body: re.findall(r"BackendAvailability::(?:probed|not_configured)\(\"([^\"]+)\"", body)
    readiness_names = list(dict.fromkeys(extract(readiness)))
    backends = list(dict.fromkeys(readiness_names + extract(chain) + extract(consensus)))
    assert len(readiness_names) == 3, "readiness must contain its three direct backend sources"
    assert len(set(backends)) >= 5, "readiness must expose five backend sources"
    components_body = re.search(r"let components = serde_json::json!\(\{(.*?)\}\);", scope, re.DOTALL)
    assert components_body, "gateway_readiness_scope must define components"
    components = re.findall(r"\"([^\"]+)\"\s*:", components_body.group(1))
    kernel = re.findall(r"=>\s*\"([^\"]+)\"", BACKEND_SOURCE.read_text(encoding="utf-8"))
    assert kernel, "backend_availability.rs must expose kernel backend names"
    assert components, "gateway_readiness_scope must expose component names"
    return list(dict.fromkeys(backends)), list(dict.fromkeys(components)), list(dict.fromkeys(kernel))


def test_readiness_doc_describes_chain_only_document() -> None:
    backends, components, kernel_backends = source_names()
    for name in backends + components:
        for path in DOCUMENTS:
            section = readiness_section(ROOT / path)
            assert f"`{name}`" in section, f"{path}: missing readiness backend or component: {name}"

    for path in DOCUMENTS:
        section = readiness_section(ROOT / path)
        for name in kernel_backends:
            assert name not in section, f"{path}: forbidden kernel backend in Readiness: {name}"
        assert "principal_state_boundary" not in section, (
            f"{path}: forbidden readiness component: principal_state_boundary"
        )
        assert "\\" not in section, f"{path}: Readiness contains a rendered backslash"
        normalized = " ".join(section.split())
        claims = (
            ("/readyz endpoint", "GET /readyz"),
            ("/readyz/core endpoint", "GET /readyz/core"),
            ("HTTP 200 meaning", "HTTP 200"),
            ("HTTP 503 meaning", "HTTP 503"),
            ("chain serving capability", "capabilities.chain_serving"),
            ("30-second validity", "30 seconds"),
            ("chain backend requirement", "`paxeer_chain` is configured and ready"),
            ("configured backend requirement", "every configured backend is ready"),
            ("core scope response", "product_routes` set to `null"),
            ("503 causes", "HTTP 503 (`status: \"degraded\"`) means the chain backend is unconfigured or unavailable"),
            ("503 backend cause", "a configured backend is not ready"),
            ("503 product cause", "an incomplete product route report"),
            ("503 product scope", "On `/readyz` only"),
            ("503 clock cause", "readiness clock could not be read"),
            ("degraded backend detail", "affected backend in `backends`"),
            ("clock error", "readiness_clock_unavailable"),
            ("clock report omission", "without a report"),
            ("absent optional backends", "`consensus`, `indexer` and `paxeer_chain` remain listed as `not_configured`"),
            ("absent chain effect", "missing chain blocks readiness"),
        )
        for point, claim in claims:
            assert claim in normalized, f"{path}: missing readiness point: {point}"
