import json
import unittest
from unittest.mock import patch

import generate_precompiles as generator


class GeneratorTest(unittest.TestCase):
    def test_checked_in_tables_match_sources(self):
        with patch("sys.argv", ["generate_precompiles.py", "--check"]):
            generator.main()

    def test_check_rejects_stale_address_table(self):
        stale = generator.HERE / "precompiles_historical.json"
        with patch.object(generator, "BACKEND", stale), patch("sys.argv", ["generate_precompiles.py", "--check"]):
            with self.assertRaisesRegex(SystemExit, "stale ABI table"):
                generator.main()

    def test_contract_coverage_and_versions(self):
        contracts = json.loads(generator.BACKEND.read_text())
        self.assertEqual(len(contracts), 42)
        exchange = contracts["0x" + "1015".zfill(40)]
        self.assertEqual(exchange["name"], "Exchange")
        self.assertIn("cancelByCloid", {item["name"] for item in exchange["current"]})
        self.assertIn("depositMargin", {item["name"] for item in exchange["historical"]})
        self.assertNotIn("depositMargin", {item["name"] for item in exchange["current"]})
        for contract in contracts.values():
            self.assertTrue(contract["current"])
            self.assertTrue(contract["name"])
            for entry in contract["historical"]:
                self.assertNotIn(entry, contract["current"])


if __name__ == "__main__":
    unittest.main()
