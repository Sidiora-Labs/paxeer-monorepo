import contextlib
import copy
import importlib.util
import io
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

SPEC = importlib.util.spec_from_file_location("pools_rehearsal", Path(__file__).with_name("run.py"))
RUN = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUN)

FAKE_PAXD = r'''#!/usr/bin/env python3
import json
from pathlib import Path
import signal
import sys
import threading
import time
import tomllib
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlsplit

args = sys.argv[1:]
home = Path(args[args.index("--home") + 1])
root = home.parent
options = json.loads((home / "fake-options.json").read_text())
def record(event):
    with (root / "events.jsonl").open("a") as output:
        output.write(json.dumps({"event": event, "node": home.name}) + "\n")

if args[:2] == ["tendermint", "show-node-id"]:
    print(("1" if home.name == "sequencer" else "2") * 40)
elif args[0] == "applycheck":
    assert (home / "applycheck-copy").is_file()
    assert home.name == "stopped-copy"
    assert not (root / "sequencer/running").exists()
    assert not (root / "follower/running").exists()
    assert (home / "data/state").read_text() == "committed"
    record("applycheck")
    report = json.loads((home / "fake-report.json").read_text())
    count = len(Path(args[args.index("--tx-file") + 1]).read_text().splitlines())
    assert all(len(form["results"]) == count for form in report["forms"])
    Path(args[args.index("--output") + 1]).write_text(json.dumps(report))
    sys.exit(options.get("apply_exit", 0))
elif args[0] == "start":
    config = tomllib.loads((home / "config/config.toml").read_text())
    app = tomllib.loads((home / "config/app.toml").read_text())
    assert app["sequencer"]["enable"] == (home.name == "sequencer")
    assert config["consensus"]["sequencer"]["enable"] is True
    assert config["p2p"]["pex"] is False
    assert "@127.0.0.1:" in config["p2p"]["persistent-peers"]
    assert app["grpc"]["enable"] is False
    if options.get("early_exit"):
        sys.exit(7)
    record("start")
    (home / "running").touch()
    current = root / "height"
    def block_height():
        return int(current.read_text()) if current.exists() else 4
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            method = request["method"]
            if method == "status":
                value = {"sync_info": {"latest_block_height": str(block_height())}}
            elif method in ("eth_sendRawTransaction", "broadcast_tx_sync"):
                assert (root / "applycheck.json").is_file()
                assert (root / "follower/running").exists()
                current.write_text("5")
                record("submit")
                value = "0x" + "ab" * 32 if method.startswith("eth_") else {"hash": "ab" * 32, "code": 0}
            elif method == "eth_getTransactionReceipt":
                value = {"blockNumber": "0x5", "status": "0x1"}
            elif method == "tx":
                value = {"height": "5", "tx_result": {"code": 0}}
            else:
                raise AssertionError(method)
            encoded = json.dumps({"jsonrpc": "2.0", "id": 1, "result": value}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)
    servers = []
    def finish(signum, frame):
        raise SystemExit(0)
    signal.signal(signal.SIGTERM, finish)
    signal.signal(signal.SIGINT, finish)
    try:
        parsed = urlsplit(config["rpc"]["laddr"])
        for address in ((parsed.hostname, parsed.port), (app["evm"]["http_address"], app["evm"]["http_port"])):
            server = HTTPServer(address, Handler)
            servers.append(server)
            threading.Thread(target=server.serve_forever, daemon=True).start()
        while True:
            time.sleep(0.05)
    finally:
        for server in servers:
            server.server_close()
        (home / "running").unlink()
        record("stop")
else:
    raise AssertionError(args[0])
'''


def apply_report(count=2):
    result = {"code": 0, "codespace": "", "gas_wanted": 21000, "gas_used": 21000,
              "events": [], "status": 1, "logs": []}
    return {"height": 5, "committed_height": 4, "comparison": {"equal": True},
            "forms": [{"name": name, "app_hash": "abcd", "results": [copy.deepcopy(result) for _ in range(count)]}
                      for name in RUN.FORMS]}


class RehearsalTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="pools-test-", dir=RUN.ROOT)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.binary = self.root / "paxd"
        self.binary.write_text(FAKE_PAXD)
        self.binary.chmod(0o700)
        self.home = self.root / "localnet"
        for name in ("sequencer", "follower"):
            node = self.home / name
            (node / "config").mkdir(parents=True)
            (node / "data").mkdir()
            (node / "data/state").write_text("committed")
            (node / "config/genesis.json").write_text('{"chain_id":"pools-local-125"}')
            (node / "config/config.toml").write_text('[rpc]\nladdr = "tcp://127.0.0.1:26657"\n[p2p]\npex = false\n')
            (node / "config/app.toml").write_text('[sequencer]\nenable = false\n[evm]\nhttp_address = "127.0.0.1"\n')
            (node / "fake-options.json").write_text("{}")
            (node / "fake-report.json").write_text(json.dumps(apply_report()))
        self.tx_file = self.root / "transactions.txt"
        self.tx_file.write_text("0x1234\n\nAQID\n")
        self.urls = []
        sockets = []
        try:
            for _ in range(3):
                sock = socket.socket()
                sock.bind(("127.0.0.1", 0))
                sockets.append(sock)
                self.urls.append("http://127.0.0.1:" + str(sock.getsockname()[1]))
        finally:
            for sock in sockets:
                sock.close()

    def args(self):
        return ["--home", str(self.home), "--transactions", str(self.tx_file), "--plan-height", "5",
                "--paxd", str(self.binary), "--timeout", "5", "--endpoint", self.urls[0],
                "--follower-endpoint", self.urls[1], "--evm-endpoint", self.urls[2]]

    def execute(self, args=None):
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = RUN.main(args or self.args())
        return code, stdout.getvalue(), stderr.getvalue()

    def output(self):
        return next(self.home.glob("pools-rehearsal-*"))

    def test_real_subprocess_lifecycle_three_forms_and_live_transactions(self):
        before = {str(path.relative_to(self.home)): path.read_bytes()
                  for node in ("sequencer", "follower") for path in (self.home / node).rglob("*") if path.is_file()}
        code, stdout, stderr = self.execute()
        self.assertEqual(code, 0, stderr)
        output = self.output()
        report = json.loads((output / "comparison.json").read_text())
        self.assertTrue(report["equal"])
        self.assertEqual([tx["height"] for tx in report["transactions"]], [5, 5])
        lines = [json.loads(line) for line in stdout.splitlines() if line.startswith("{")]
        self.assertEqual(len(lines), 8)
        self.assertEqual({(line["form"], line["transaction"]) for line in lines},
                         {(form, index) for form in (*RUN.FORMS, "localnet") for index in (1, 2)})
        events = [json.loads(line) for line in (output / "events.jsonl").read_text().splitlines()]
        boundary = next(index for index, event in enumerate(events) if event["event"] == "applycheck")
        self.assertEqual(sum(event["event"] == "stop" for event in events[:boundary]), 2)
        self.assertEqual(sum(event["event"] == "start" for event in events), 4)
        self.assertFalse(list(output.rglob("running")))
        for path, content in before.items():
            self.assertEqual((self.home / path).read_bytes(), content)

    def test_default_build_is_invoked_before_start(self):
        build = self.root / "build"
        build.mkdir()
        (build / "paxd").write_text(FAKE_PAXD)
        (build / "paxd").chmod(0o700)
        original = RUN.command
        calls = []
        def run_command(args, timeout, log):
            calls.append(args)
            if args == ["make", "paxd-build"]:
                log.write_text("built\n")
                return 0
            return original(args, timeout, log)
        args = self.args()
        index = args.index("--paxd")
        del args[index:index + 2]
        with mock.patch.object(RUN, "ROOT", self.root), mock.patch.object(RUN, "command", run_command):
            code, _, stderr = self.execute(args)
        self.assertEqual(code, 0, stderr)
        self.assertEqual(calls[0], ["make", "paxd-build"])
        self.assertEqual(calls[1][1], "applycheck")

    def test_remote_endpoints_refused_before_build_or_start(self):
        bad = ["http://192.0.2.1:80", "http://0.0.0.0:80", "http://[::]:80", "http://example.test:80",
               "http://127.0.0.1.example.test:80", "http://user:pass@127.0.0.1:80", "http://127.0.0.1:80/?x=1",
               "http://127.0.0.1:80/#x", "file:///tmp/rpc", "http://2130706433:80"]
        for value in bad:
            with self.subTest(value=value):
                args = self.args() + ["--endpoint", value]
                code, _, stderr = self.execute(args)
                self.assertEqual(code, 2)
                self.assertIn("loopback", stderr)
                self.assertNotIn("pass@", stderr)
        self.assertFalse(list(self.home.glob("pools-rehearsal-*")))

    def test_ipv6_and_localhost_endpoint_validation(self):
        self.assertEqual(RUN.endpoint("http://[::1]:8080"), "http://[::1]:8080")
        self.assertEqual(RUN.endpoint("http://localhost:8080"), "http://127.0.0.1:8080")

    def test_remote_peer_and_external_paths_refused(self):
        for document in ({"p2p": {"persistent-peers": "abcd@192.0.2.1:26656"}},
                         {"evm": {"http_address": "0.0.0.0"}},
                         {"sequencer": {"receipt-forward-url": "https://example.test:443"}},
                         {"state-commit": {"sc-directory": "../state"}}):
            with self.subTest(document=document), self.assertRaises(RUN.RehearsalError):
                RUN.validate_config(document)

    def test_mismatch_and_nonzero_exit_preserve_report_and_do_not_submit(self):
        for code_value in (0, 1):
            with self.subTest(code=code_value):
                changed = apply_report()
                changed["forms"][1]["results"][0]["gas_used"] += 1
                (self.home / "sequencer/fake-report.json").write_text(json.dumps(changed))
                (self.home / "sequencer/fake-options.json").write_text(json.dumps({"apply_exit": code_value}))
                code, stdout, _ = self.execute()
                self.assertEqual(code, 1)
                path = Path(next(line[7:] for line in stdout.splitlines() if line.startswith("report=")))
                report = json.loads(path.read_text())
                self.assertFalse(report["equal"])
                self.assertEqual(report["transactions"], [])
                self.assertFalse(list(path.parent.rglob("running")))

    def test_report_rejects_missing_forms_wrong_height_panics_and_incomplete_results(self):
        for change in (lambda report: report["forms"].pop(),
                       lambda report: report.update(height=6),
                       lambda report: report["forms"][0].update(panic="failure"),
                       lambda report: report["forms"][1].update(results=[])):
            report = apply_report()
            change(report)
            with contextlib.redirect_stdout(io.StringIO()):
                try:
                    self.assertFalse(RUN.compare(report, 2, 5))
                except RUN.RehearsalError:
                    pass

    def test_early_exit_cleans_up_and_reports_failure(self):
        (self.home / "sequencer/fake-options.json").write_text('{"early_exit":true}')
        code, _, stderr = self.execute()
        self.assertEqual(code, 2)
        self.assertIn("node exited", stderr)
        self.assertFalse(json.loads((self.output() / "comparison.json").read_text())["equal"])
        self.assertFalse(list(self.output().rglob("running")))

    def test_invalid_transactions_and_empty_lists_fail_before_start(self):
        for raw in ("", "0x123", "not base64!"):
            self.tx_file.write_text(raw)
            code, _, _ = self.execute()
            self.assertEqual(code, 2)
        self.assertFalse(list(self.home.glob("pools-rehearsal-*")))

    def test_symlink_home_content_is_refused(self):
        (self.home / "sequencer/data/link").symlink_to(self.tx_file)
        code, _, stderr = self.execute()
        self.assertEqual(code, 2)
        self.assertIn("regular files", stderr)

    def test_redirects_are_never_followed(self):
        class Redirect(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass
            def do_POST(self):
                self.send_response(302)
                self.send_header("Location", "http://192.0.2.1:80/")
                self.end_headers()
        server = HTTPServer(("127.0.0.1", 0), Redirect)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with self.assertRaisesRegex(RUN.RehearsalError, "redirects"):
                RUN.rpc("http://127.0.0.1:" + str(server.server_port), "status", {})
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__ == "__main__":
    unittest.main()
