import importlib.util
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location("pools_contract", Path(__file__).with_name("check.py"))
CHECK = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CHECK)

MEMBER = "# EvoSwap pools interface contract 1.1.0\n\nThis member is version 1.1.0.\n"
V2 = """
address constant PRICEFEED_PRECOMPILE_ADDRESS = 0x0000000000000000000000000000000000001020;
interface IPriceFeed {
    struct Round {
        uint256 indexPrice;
        uint256 markPrice;
        uint64 timestampMs;
        uint64 newestSourceMs;
        int64 height;
        uint32 sources;
        uint32 reportingPowerBps;
        uint32 dispersionBps;
        uint64 roundSeq;
        bool fresh;
    }
    function getRound(uint256 marketId) external view returns (Round memory);
    function getRounds(uint256[] calldata marketIds) external view returns (Round[] memory);
    event PriceAggregated(uint256 indexed marketId, uint256 indexPrice, uint256 markPrice,
                          uint64 timestampMs, uint32 sources, uint32 dispersionBps, uint64 roundSeq);
}
"""
V2_READS = V2[:V2.index("    event PriceAggregated")] + "}\n"


class ContractTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=CHECK.ROOT)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.member = self.write("spec/goal-2-network/contract/evoswap-pools-interface.md", MEMBER)

    def write(self, path, content):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content)
        return target

    def check(self):
        return CHECK.check(self.root, self.member)

    def test_missing_dependencies_are_explicit(self):
        self.assertEqual(self.check(), ["pmmmath: absent (not checked)", "PriceFeed: absent (not checked)"])

    def test_v1_is_allowed_without_claiming_v2(self):
        self.write("precompiles/pricefeed/PriceFeed.sol", V2.split("interface")[0] + "interface IPriceFeed {}")
        self.assertIn("PriceFeed: v1 only (v2 not checked)", self.check())

    def test_versions_match_and_comments_do_not_count(self):
        version = self.write("precompiles/pmmmath/version.go", 'package pmmmath\nconst ContractVersion = "1.1.0"\n')
        self.assertIn("pmmmath: version matches 1.1.0", self.check())
        for body in ('const ContractVersion = "1.0.0"', '// const ContractVersion = "1.1.0"', 'const Other = "1.1.0"'):
            with self.subTest(body=body):
                version.write_text(body)
                with self.assertRaises(CHECK.ContractError):
                    self.check()

    def test_member_version_must_be_consistent(self):
        self.member.write_text(MEMBER.replace("contract 1.1.0", "contract 2.0.0"))
        with self.assertRaisesRegex(CHECK.ContractError, "P12"):
            self.check()

    def test_full_v2_declarations(self):
        self.write("precompiles/pricefeed/PriceFeed.sol", V2)
        self.assertIn("PriceFeed: v2 declarations match", self.check())

    def test_v2_reads_without_synthetic_receipt_event(self):
        self.write("precompiles/pricefeed/PriceFeed.sol", V2_READS)
        notices = self.check()
        self.assertIn("PriceFeed: v2 declarations match", notices)
        self.assertIn("PriceFeed: PriceAggregated declaration absent (synthetic receipt not checked)", notices)
        result = subprocess.run([sys.executable, str(Path(CHECK.__file__)), "--root", str(self.root),
                                 "--member", str(self.member)], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("synthetic receipt not checked", result.stdout)

    def test_read_only_seam_is_authoritative(self):
        changed = V2_READS.replace("uint64 newestSourceMs;", "uint128 newestSourceMs;")
        self.write("spec/goal-2-network/seams/pools/src/interfaces/IPriceFeedV2.sol", changed)
        self.write("precompiles/pricefeed/PriceFeed.sol", changed)
        self.assertIn("PriceFeed: v2 declarations match", self.check())
        self.write("precompiles/pricefeed/PriceFeed.sol", V2_READS)
        with self.assertRaisesRegex(CHECK.ContractError, "Round fields"):
            self.check()

    def test_event_seam_does_not_require_declaration_in_read_interface(self):
        self.write("spec/goal-2-network/seams/pools/src/interfaces/IPriceFeedV2.sol", V2)
        self.write("precompiles/pricefeed/PriceFeed.sol", V2_READS)
        self.assertIn("PriceFeed: v2 declarations match", self.check())

    def test_present_event_must_match_even_with_read_only_seam(self):
        self.write("spec/goal-2-network/seams/pools/src/interfaces/IPriceFeedV2.sol", V2_READS)
        changed = V2.replace("uint256 indexed marketId", "uint64 indexed marketId")
        self.write("precompiles/pricefeed/PriceFeed.sol", changed)
        with self.assertRaisesRegex(CHECK.ContractError, "PriceAggregated fields"):
            self.check()

    def test_seam_is_authoritative_when_supplied(self):
        # A frozen seam takes precedence over the documented fallback layout.
        changed = V2.replace("uint64 newestSourceMs;", "uint128 newestSourceMs;")
        self.write("spec/goal-2-network/seams/pools/src/interfaces/IPriceFeedV2.sol", changed)
        self.write("precompiles/pricefeed/PriceFeed.sol", changed)
        self.assertIn("PriceFeed: v2 declarations match", self.check())

    def test_declaration_mutations_fail(self):
        mutations = [
            ("00001020;", "00001021;"), ("uint64 roundSeq;", "uint32 roundSeq;"),
            ("uint64 timestampMs;", ""), ("uint256 marketId)", "uint64 marketId)"),
            ("Round[] memory", "Round memory"), ("external view", "external"),
            ("getRounds", "otherRounds"), ("uint256 indexed marketId", "uint256 marketId"),
            ("uint64 roundSeq);", "uint32 roundSeq);"),
            ("uint64 roundSeq);", "uint64 roundSeq) anonymous;"),
            ("uint64 roundSeq);", "uint64 roundSeq)"),
            ("bool fresh;", "bool fresh; uint256 extra;"),
        ]
        for before, after in mutations:
            with self.subTest(before=before):
                self.assertIn(before, V2)
                self.write("precompiles/pricefeed/PriceFeed.sol", V2.replace(before, after))
                with self.assertRaises(CHECK.ContractError):
                    self.check()

    def test_missing_read_declarations_still_fail_without_event(self):
        for before, after in (("function getRound(", "function otherRound("),
                              ("function getRounds(", "function otherRounds("),
                              ("struct Round", "struct Other")):
            with self.subTest(before=before):
                self.write("precompiles/pricefeed/PriceFeed.sol", V2_READS.replace(before, after))
                with self.assertRaises(CHECK.ContractError):
                    self.check()

    def test_comments_cannot_supply_missing_declarations(self):
        self.write("precompiles/pricefeed/PriceFeed.sol", "/*" + V2 + "*/")
        with self.assertRaises(CHECK.ContractError):
            self.check()

    def test_cli_failure_exit(self):
        self.write("precompiles/pmmmath/version.go", 'const ContractVersion = "0.0.0"')
        result = subprocess.run([sys.executable, str(Path(CHECK.__file__)), "--root", str(self.root),
                                 "--member", str(self.member)], capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("ContractVersion", result.stderr)


if __name__ == "__main__":
    unittest.main()
