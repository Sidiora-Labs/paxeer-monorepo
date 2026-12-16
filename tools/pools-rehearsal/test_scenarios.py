import base64
import copy
import contextlib
import io
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


SPEC = importlib.util.spec_from_file_location("pools_scenarios", Path(__file__).with_name("scenarios.py"))
SCENARIOS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SCENARIOS)


def comparison():
    result = {"code": 0, "status": 1, "receipt": {"status": 1}, "logs": []}
    return {
        "height": 4, "committed_height": 3, "comparison": {"equal": True},
        "forms": [{"name": name, "app_hash": "a" * 64, "results": [copy.deepcopy(result)],
                   **({"engine_library": "loaded"} if name == "follower_fast" else {})}
                  for name in SCENARIOS.FORMS],
    }


class HandoffTests(unittest.TestCase):
    def test_frozen_handoff_has_every_first_of_kind_and_native_case(self):
        documents = SCENARIOS.load_handoff()
        txs = documents["transactions.json"]
        expected = documents["expected.json"]
        self.assertEqual(131, len(expected["receipts"]))
        self.assertEqual(20, len(txs["firstOfKind"]))
        self.assertEqual({"pax-native-settle", "pax-pointer-take", "pax-native-exact-out-refund"},
                         set(expected["nativeOnly"]))
        self.assertTrue(any(receipt["status"] == 0 for receipt in expected["receipts"]))

    def test_changed_bytes_are_rejected_even_if_json_is_equivalent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in SCENARIOS.HANDOFF_DIGESTS:
                (root / name).write_bytes((SCENARIOS.FIXTURES / name).read_bytes())
            with (root / "transactions.json").open("ab") as stream:
                stream.write(b"\n")
            with self.assertRaisesRegex(SCENARIOS.QualificationError, "digest mismatch"):
                SCENARIOS.load_handoff(root)

    def test_missing_handoff_is_an_error(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(FileNotFoundError):
                SCENARIOS.load_handoff(Path(directory))


class ApplycheckTests(unittest.TestCase):
    def test_complete_three_form_report_is_accepted(self):
        self.assertEqual(3, len(SCENARIOS.check_comparison(comparison(), 1)))

    def test_equal_flag_does_not_hide_different_receipts_or_state(self):
        for change in (lambda f: f.update(app_hash="b" * 64),
                       lambda f: f["results"][0].update(status=0),
                       lambda f: f["results"][0].update(logs=[{"data": "AA=="}]),
                       lambda f: f["results"][0].update(code=1)):
            with self.subTest(change=change):
                report = comparison()
                change(report["forms"][1])
                with self.assertRaises(SCENARIOS.QualificationError):
                    SCENARIOS.check_comparison(report, 1)

    def test_intended_evm_revert_requires_native_code_and_error_receipt(self):
        report = comparison()
        for form in report["forms"]:
            form["results"][0].update(code=45, codespace="sdk", status=0,
                                      receipt={"vm_error": "execution reverted"})
        self.assertEqual(3, len(SCENARIOS.check_comparison(report, 1)))
        for changes in ({"code": 0}, {"codespace": "other"}, {"receipt": {}}, {"status": 1}):
            with self.subTest(changes=changes):
                changed = copy.deepcopy(report)
                for form in changed["forms"]:
                    form["results"][0].update(changes)
                with self.assertRaises(SCENARIOS.QualificationError):
                    SCENARIOS.check_comparison(changed, 1)

    def test_operational_failure_and_unloaded_fast_path_are_rejected(self):
        for field, value in (("error", "failed"), ("panic", "failed"), ("engine_library", "absent"),
                             ("app_hash", ""), ("results", [])):
            with self.subTest(field=field):
                report = comparison()
                report["forms"][1][field] = value
                with self.assertRaises(SCENARIOS.QualificationError):
                    SCENARIOS.check_comparison(report, 1)

    def test_incomplete_duplicate_or_reordered_forms_are_rejected(self):
        for names in (SCENARIOS.FORMS[:2], ("sequencer",) * 3, tuple(reversed(SCENARIOS.FORMS))):
            with self.subTest(names=names):
                report = comparison()
                report["forms"] = [dict(report["forms"][0], name=name) for name in names]
                with self.assertRaises(SCENARIOS.QualificationError):
                    SCENARIOS.check_comparison(report, 1)

    def test_receipt_failures_and_invalid_codes_never_pass(self):
        for field, value in (("receipt_error", "not found"), ("code", True), ("code", 7),
                             ("status", True), ("status", 3), ("receipt", None)):
            with self.subTest(field=field):
                report = comparison()
                for form in report["forms"]:
                    form["results"][0][field] = value
                with self.assertRaises(SCENARIOS.QualificationError):
                    SCENARIOS.check_comparison(report, 1)

    def test_wrong_checkpoint_or_false_comparison_is_rejected(self):
        for field, value in (("height", "4"), ("committed_height", 2), ("comparison", {"equal": False})):
            with self.subTest(field=field):
                report = comparison()
                report[field] = value
                with self.assertRaises(SCENARIOS.QualificationError):
                    SCENARIOS.check_comparison(report, 1)


class RefusalTests(unittest.TestCase):
    def logs(self, reason):
        data = reason.encode()
        payload = (bytes(32) + bytes.fromhex("08c379a0") + (32).to_bytes(32, "big")
                   + len(data).to_bytes(32, "big") + data + bytes((-len(data)) % 32))
        return [{"data": base64.b64encode(payload).decode()}]

    def test_real_abi_shape_and_expected_code_are_required(self):
        logs = self.logs("LXP_PMMMATH_DELEGATECALL")
        SCENARIOS.check_refusal(logs, "LXP_PMMMATH_DELEGATECALL")
        with self.assertRaises(SCENARIOS.QualificationError):
            SCENARIOS.check_refusal(logs, "LXP_PMMMATH_INVALID_INPUT")

    def test_empty_success_and_malformed_refusals_are_rejected(self):
        for logs in ([], [{"data": "AA=="}], self.logs("unrelated refusal")):
            with self.subTest(logs=logs):
                with self.assertRaises(SCENARIOS.QualificationError):
                    SCENARIOS.check_refusal(logs, "LXP_PRICEFEED_")


class EvidenceTests(unittest.TestCase):
    def records(self):
        records = []
        for phase in SCENARIOS.PHASES:
            for enabled in (False, True):
                height = {"before": 3, "crossing": 4, "after": 5}[phase]
                cases = [{"kind": kind, "status": 1, "probe": (1).to_bytes(32, "big").hex()}
                         for kind in sorted(SCENARIOS.STAGE2_CASES)]
                report = comparison()
                report["height"], report["committed_height"] = height, height - 1
                for form in report["forms"]:
                    result = dict(form["results"][0], logs=[{"data": base64.b64encode((1).to_bytes(32, "big")).decode()}])
                    form["results"] = [copy.deepcopy(result) for _ in cases]
                records.append({"scenario": "pricefeed_v2", "phase": phase, "first_in_block": enabled,
                                "plan_height": 4, "semantic_checks": True,
                                "blocks": [{"cases": cases, "applycheck": report,
                                            "localnet": {"equal": True, "leader_hash": "a" * 64, "follower_hash": "a" * 64}}]})
        return records

    def validate(self, records):
        with tempfile.TemporaryDirectory() as directory:
            for index, record in enumerate(records):
                (Path(directory) / f"evidence-{index}.json").write_text(json.dumps(record))
            return SCENARIOS.validate_evidence(Path(directory), ("pricefeed_v2",))

    def test_all_boundaries_and_both_plan_info_values_are_required(self):
        result = self.validate(self.records())
        self.assertTrue(result["completed"])
        self.assertEqual(6, result["runs"])
        with self.assertRaisesRegex(SCENARIOS.QualificationError, "matrix is incomplete"):
            self.validate(self.records()[:-1])

    def test_incomplete_or_duplicate_evidence_is_rejected(self):
        for mutate in (lambda r: r[0].update(semantic_checks=False),
                       lambda r: r[0].update(blocks=[]),
                       lambda r: r.append(copy.deepcopy(r[0])),
                       lambda r: r[0]["blocks"][0]["cases"][0].update(status=0),
                       lambda r: r[0]["blocks"][0]["cases"][0].update(probe="00"),
                       lambda r: r[0]["blocks"][0]["localnet"].update(follower_hash="b" * 64),
                       lambda r: r[0].update(plan_height=9)):
            with self.subTest(mutate=mutate):
                records = self.records()
                mutate(records)
                with self.assertRaises(SCENARIOS.QualificationError):
                    self.validate(records)

    def test_empty_matrix_cannot_pass(self):
        with self.assertRaises(SCENARIOS.QualificationError):
            self.validate([])

    def test_missing_semantic_case_cannot_pass(self):
        records = self.records()
        for record in records:
            record["blocks"][0]["cases"].pop()
            for form in record["blocks"][0]["applycheck"]["forms"]:
                form["results"].pop()
        with self.assertRaisesRegex(SCENARIOS.QualificationError, "omits a behaviour"):
            self.validate(records)


class CommandTests(unittest.TestCase):
    def test_remote_execution_and_invalid_timeouts_are_refused_before_running(self):
        for arguments in (("--all",), ("--localnet", "--all", "--timeout", "nan"),
                          ("--localnet", "--all", "--timeout", "0")):
            with self.subTest(arguments=arguments):
                with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
                    SCENARIOS.main(arguments)
                self.assertEqual(2, error.exception.code)


class HandoffEvidenceTests(unittest.TestCase):
    def records(self):
        documents = SCENARIOS.load_handoff()
        cases = [{"kind": receipt["kind"], "status": receipt["status"]}
                 for receipt in documents["expected.json"]["receipts"]]
        cases.extend({"kind": tx["kind"], "status": 1}
                     for tx in documents["transactions.json"]["nativeTransactions"])
        records = []
        for phase, plan, start in (("before", 10000, 2), ("crossing", 65, 2), ("after", 2, 3)):
            blocks = []
            for index, case in enumerate(cases):
                report = comparison()
                report["height"], report["committed_height"] = start + index, start + index - 1
                for form in report["forms"]:
                    if case["status"] == 0:
                        form["results"][0].update(code=45, codespace="sdk", status=0,
                                                  receipt={"vm_error": "execution reverted"})
                block = {"cases": [copy.deepcopy(case)], "applycheck": report,
                         "localnet": {"equal": True, "leader_hash": "a" * 64, "follower_hash": "a" * 64}}
                if case["kind"] in documents["expected.json"]["nativeOnly"]:
                    take = case["kind"] == "pax-pointer-take"
                    block["native_pax"] = {"before_wei": "1000", "after_wei": "1090" if take else "890",
                                           "gas_wei": "10", "value_wei": "0" if take else "200",
                                           "spent_wei": "-100" if take else "100"}
                blocks.append(block)
            records.append({"scenario": "stage1_first_of_kind", "phase": phase, "first_in_block": False,
                            "plan_height": plan, "semantic_checks": True, "blocks": blocks})
        return records

    def validate(self, records):
        with tempfile.TemporaryDirectory() as directory:
            for index, record in enumerate(records):
                (Path(directory) / f"evidence-{index}.json").write_text(json.dumps(record))
            return SCENARIOS.validate_evidence(Path(directory), ("stage1_first_of_kind",))

    def test_complete_handoff_and_native_cases_are_required_at_all_boundaries(self):
        report = self.validate(self.records())
        self.assertEqual(402, report["blocks"])
        self.assertTrue(report["completed"])

    def test_coverage_labels_cannot_hide_missing_or_reordered_transactions(self):
        for mutate in (lambda blocks: blocks.pop(0),
                       lambda blocks: blocks.reverse(),
                       lambda blocks: blocks.append(copy.deepcopy(blocks[-1]))):
            with self.subTest(mutate=mutate):
                records = self.records()
                mutate(records[0]["blocks"])
                with self.assertRaisesRegex(SCENARIOS.QualificationError, "complete ordered corpus"):
                    self.validate(records)

    def test_native_pax_balance_and_same_call_refund_evidence_cannot_be_omitted(self):
        for proof in (None, {}, {"before_wei": "1000", "after_wei": "790", "gas_wei": "10",
                                 "value_wei": "200", "spent_wei": "200"}):
            with self.subTest(proof=proof):
                records = self.records()
                records[0]["blocks"][-1]["native_pax"] = proof
                with self.assertRaises(SCENARIOS.QualificationError):
                    self.validate(records)


if __name__ == "__main__":
    unittest.main()
