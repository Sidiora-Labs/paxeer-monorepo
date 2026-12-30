from html import unescape
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[4]
SITE = "docs/site/paxeer-docs/src/app"
VERIFICATION = "docs/wiki/SdkTerminalVerification.md"
DOCUMENTS = {
    f"{SITE}/receipts/page.tsx": "pax_sequencerReceipt",
    f"{SITE}/program-workspace/page.tsx": "verify deployment and execution receipts",
    VERIFICATION: "pax_sequencerReceipt",
    "docs/wiki/ProgramsWorkspace.md": "[SDK terminal verification](SdkTerminalVerification.md)",
}
VECTORS = (
    "vector-v1-receipted-positive.json",
    "vector-v2-receipted-revert.json",
    "vector-v3-receipt-refusals.json",
    "vector-v4-committed.json",
)


def test_docs_name_no_retired_paths() -> None:
    archive = (ROOT / SITE / "relay-archive/page.tsx").read_text(encoding="utf-8")
    for required in ("paxd", "--mode full", "--mode archive", "eth_getTransactionReceipt"):
        assert required in archive, required
    navigation = (ROOT / "docs/site/paxeer-docs/src/components/nav.ts").read_text(encoding="utf-8")
    assert "title: 'Relay archive (retired)', href: '/relay-archive'" in navigation

    for name, description in DOCUMENTS.items():
        document = (ROOT / name).read_text(encoding="utf-8")
        assert description in document, name
        for retired in ("terminal-v4.test.py", "receipt-programs"):
            assert retired not in document, f"{name}: retired reference {retired}"

    # The verification guide owns the fixture inventory. The workspace links to it.
    guide = (ROOT / VERIFICATION).read_text(encoding="utf-8")
    source = "daemon/committed-fixture/vectors/"
    assert source in guide
    for vector in VECTORS:
        assert vector in guide, vector
        assert (ROOT / source / vector).is_file(), vector


def test_no_docs_page_links_retired_relay_archive() -> None:
    pages = sorted((ROOT / "docs/site/paxeer-docs/src/app").rglob("page.tsx"))
    assert pages, "no documentation pages found"
    offending_pages = [
        str(page.relative_to(ROOT))
        for page in pages
        if re.search(r"href=[\"\'](?:[^\"\']*/)?relay-archive\.md(?:[?#][^\"\']*)?[\"\']", page.read_text(encoding="utf-8"))
    ]
    assert not offending_pages, (
        f"retired relay/archive link target remains in: {', '.join(offending_pages)}"
    )


def page_text(name: str) -> str:
    source = (ROOT / name).read_text(encoding="utf-8")
    return " ".join(unescape(re.sub(r"<[^>]+>", "", source)).split())


def test_inbound_pages_describe_sequencer_receipt_verification() -> None:
    pages = {
        "docs/wiki/PortableVerifier.md": "[SDK sequencer receipt verification](SdkTerminalVerification.md)",
        f"{SITE}/proofs/page.tsx": "Verify the node receipt key’s Ed25519 signature",
        f"{SITE}/agents/page.tsx": "receipted verifies execution, and committed verifies inclusion",
        f"{SITE}/sdk/page.tsx": "Verify receipt signatures and committed inclusion",
        f"{SITE}/programs/page.tsx": "verify the submitted transaction and its committed receipt",
    }
    retired_descriptions = (
        "CALL terminal decoder",
        "Program CALL terminal",
        "SdkTerminalVerification.md:17-19",
        "SdkTerminalVerification.md:50-62",
        "SdkTerminalVerification.md:57-58",
    )
    for name, description in pages.items():
        document = page_text(name)
        assert description in document, f"{name}: missing receipt verification guidance"
        for retired in retired_descriptions:
            assert retired not in document, f"{name}: retired reference {retired}"


def test_custody_credit_docs_are_retired() -> None:
    pages = {
        "docs/wiki/Bridge.md": "has no custody-credit activity",
        "docs/wiki/Programs.md": "kernel custody credit activity and its light client are retired",
        f"{SITE}/programs/page.tsx": (
            "A principal funds it by calling the program with a Transfer402 grant "
            "for that Asset, that account and a maximum amount"
        ),
        "docs/wiki/Custody.md": "funding a per-asset ledger account affect different balances",
        f"{SITE}/custody/page.tsx": "layerxcustody precompile at 0x0000000000000000000000000000000000001013 is disabled",
    }
    retired_references = (
        "lxp_bridge_credit",
        "lxp_bridge_light",
        "lxp_ctx_bridge_credit",
        "LXP_BRIDGE_CREDIT",
        "custody-credit-profile/v1",
        "custody-issued:",
    )
    for name, description in pages.items():
        document = page_text(name)
        assert description in document, f"{name}: missing current funding or retirement guidance"
        for retired in retired_references:
            assert retired not in document, f"{name}: retired reference {retired}"
