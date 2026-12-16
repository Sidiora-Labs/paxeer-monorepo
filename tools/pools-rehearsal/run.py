#!/usr/bin/env python3
"""Rehearse signed pool transactions on a disposable loopback localnet."""

import argparse
import base64
from contextlib import contextmanager
import fcntl
import ipaddress
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import time
import tomllib
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
FORMS = ("sequencer", "follower_fast", "follower_ordinary")


class RehearsalError(ValueError):
    pass


def endpoint(value, schemes=("http",)):
    """Accept literal loopback addresses; never resolve an arbitrary hostname."""
    try:
        parsed = urllib.parse.urlsplit(value)
        host = parsed.hostname
        if host == "localhost":
            host = "127.0.0.1"
        if (parsed.scheme not in schemes or not host or not ipaddress.ip_address(host).is_loopback
                or parsed.username is not None or parsed.password is not None
                or parsed.query or parsed.fragment or parsed.path not in ("", "/")
                or not parsed.port):
            raise ValueError
        if "%" in host:
            raise ValueError
        authority = f"[{host}]:{parsed.port}" if ":" in host else f"{host}:{parsed.port}"
        return f"{parsed.scheme}://{authority}"
    except ValueError:
        raise RehearsalError("endpoint must be a credential-free loopback URL with a port") from None


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RehearsalError("RPC redirects are refused")


def rpc(url, method, params):
    url = endpoint(url)
    request = urllib.request.Request(url, json.dumps({
        "jsonrpc": "2.0", "id": 1, "method": method, "params": params,
    }).encode(), {"Content-Type": "application/json"})
    # Environment proxy settings must never route a local rehearsal off-machine.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    with opener.open(request, timeout=3) as response:
        data = json.load(response)
    if not isinstance(data, dict) or data.get("error") is not None or "result" not in data:
        raise RehearsalError("RPC " + method + " failed")
    return data["result"]


def transactions(path):
    result = []
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            if line.lower().startswith("0x"):
                if not re.fullmatch(r"0[xX](?:[0-9a-fA-F]{2})+", line):
                    raise ValueError
                kind = "ethereum"
            else:
                if not base64.b64decode(line, validate=True):
                    raise ValueError
                kind = "chain"
        except ValueError:
            raise RehearsalError(f"transaction {len(result) + 1} is not hex or base64") from None
        result.append((kind, line))
    if not result:
        raise RehearsalError("transactions must contain at least one signed transaction")
    return result


def validate_config(document):
    """Refuse remote listeners, peers, discovery sources and external state paths."""
    for key, value in document.items():
        if isinstance(value, dict):
            validate_config(value)
            continue
        if isinstance(value, list):
            for entry in value:
                validate_config({key: entry})
            continue
        if not isinstance(value, str) or not value:
            continue
        normalized = key.lower().replace("_", "-")
        if normalized in ("cors-allowed-origins", "ws-origins"):
            continue
        if any(word in normalized for word in ("directory", "-dir", "-file", "-path")):
            if Path(value).is_absolute() or ".." in Path(value).parts:
                raise RehearsalError("node configuration must use relative internal file paths")
        if any(word in normalized for word in ("peers", "seeds", "servers")):
            for peer in value.split(","):
                address = peer.strip().split("@")[-1]
                endpoint(address if "://" in address else "tcp://" + address, ("tcp", "http", "https"))
        elif "://" in value:
            endpoint(value, ("tcp", "http", "https", "ws", "wss", "grpc"))
        elif any(word in normalized for word in ("address", "laddr", "url", "endpoint")):
            if re.fullmatch(r"0x[0-9a-fA-F]{40}", value):
                continue
            if normalized in ("http-address", "ws-address"):
                try:
                    if not ipaddress.ip_address(value).is_loopback:
                        raise ValueError
                except ValueError:
                    raise RehearsalError("node HTTP addresses must be literal loopback IPs") from None
            else:
                endpoint("tcp://" + value, ("tcp",))


@contextmanager
def stopped_home(home):
    held = []
    try:
        for directory, dirs, files in os.walk(home):
            for name in dirs + files:
                path = Path(directory) / name
                mode = path.lstat().st_mode
                if not (stat.S_ISDIR(mode) or stat.S_ISREG(mode)):
                    raise RehearsalError("node homes must contain only regular files and directories")
                if name == "LOCK" or name.endswith(("-LOCK", ".lock", ".lock.guard")):
                    handle = path.open("r+b")
                    held.append(handle)
                    try:
                        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        fcntl.lockf(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    except OSError:
                        raise RehearsalError("node home is still in use") from None
        yield
    finally:
        for handle in held:
            handle.close()


def set_toml(path, changes):
    lines = path.read_text().splitlines()
    section = ""
    seen = set()
    output = []
    for line in lines:
        header = re.match(r"\s*\[([^]]+)\]\s*(?:#.*)?$", line)
        if header:
            section = header[1]
        setting = re.match(r"\s*([\w-]+)\s*=", line)
        pair = (section, setting[1]) if setting else None
        if pair in changes:
            line = pair[1] + " = " + json.dumps(changes[pair])
            seen.add(pair)
        output.append(line)
    # Insert missing entries inside their section, including absent sections.
    for pair, value in changes.items():
        if pair in seen:
            continue
        header = "[" + pair[0] + "]"
        index = next((i + 1 for i, line in enumerate(output) if line.strip() == header), None)
        if index is None:
            output.extend(["", header])
            index = len(output)
        output.insert(index, pair[1] + " = " + json.dumps(value))
    path.write_text("\n".join(output) + "\n")


def free_port():
    with socket.socket() as server:
        server.bind(("127.0.0.1", 0))
        return server.getsockname()[1]


def configure(home, consensus, evm, peer, p2p_port, sequencing):
    set_toml(home / "config/config.toml", {
        ("rpc", "laddr"): consensus.replace("http://", "tcp://"),
        ("rpc", "pprof-laddr"): "", ("p2p", "laddr"): f"tcp://127.0.0.1:{p2p_port}",
        ("p2p", "persistent-peers"): peer, ("p2p", "bootstrap-peers"): "",
        ("p2p", "external-address"): "", ("p2p", "pex"): False,
        ("p2p", "allow-duplicate-ip"): True, ("statesync", "enable"): False,
        ("instrumentation", "prometheus"): False, ("consensus.sequencer", "enable"): True,
    })
    parsed = urllib.parse.urlsplit(evm)
    set_toml(home / "config/app.toml", {
        ("api", "enable"): False, ("grpc", "enable"): False,
        ("grpc-web", "enable"): False, ("telemetry", "enabled"): False,
        ("evm", "http_enabled"): True, ("evm", "http_address"): parsed.hostname,
        ("evm", "http_port"): parsed.port, ("evm", "ws_enabled"): False,
        ("sequencer", "enable"): sequencing,
    })


def command(args, timeout, log):
    with log.open("ab") as output:
        try:
            result = subprocess.run(args, cwd=ROOT, stdin=subprocess.DEVNULL, stdout=output,
                                    stderr=subprocess.STDOUT, timeout=timeout, check=False)
        except subprocess.TimeoutExpired:
            raise RehearsalError("command timed out; see " + str(log)) from None
    return result.returncode


def stop(processes):
    forced = False
    for process in processes:
        if process.poll() is None:
            process.send_signal(signal.SIGTERM)
    for process in processes:
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
            forced = True
    if forced:
        raise RehearsalError("node required a forced stop; no snapshot is safe")


def wait_for(callback, processes, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if any(process.poll() is not None for process in processes):
            raise RehearsalError("node exited before readiness; inspect node logs")
        try:
            value = callback()
            if value:
                return value
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            pass
        time.sleep(0.1)
    raise RehearsalError("localnet readiness timed out")


def height(url):
    status = rpc(url, "status", {})
    return int(status["sync_info"]["latest_block_height"])


def compare(report, count, plan_height):
    forms = report.get("forms", [])
    if [form.get("name") for form in forms] != list(FORMS):
        raise RehearsalError("applycheck did not return all three execution forms")
    if report.get("height") != plan_height or report.get("committed_height") != plan_height - 1:
        raise RehearsalError("applycheck did not execute at the requested plan height")
    equal = report.get("comparison", {}).get("equal") is True
    reference = forms[0]
    for form in forms:
        results = form.get("results") or []
        valid = (len(results) == count and not form.get("error") and not form.get("panic")
                 and bool(form.get("app_hash")) and all(isinstance(result, dict) and
                 type(result.get("code")) is int for result in results))
        equal = equal and valid and results == reference.get("results") and form.get("app_hash") == reference.get("app_hash")
        for index in range(count):
            result = results[index] if index < len(results) else {}
            print(json.dumps({"transaction": index + 1, "form": form["name"],
                              "code": result.get("code"), "status": result.get("status"),
                              "complete": valid}), flush=True)
    return equal


def rehearse(args):
    endpoints = [endpoint(value) for value in (args.endpoint, args.follower_endpoint, args.evm_endpoint)]
    if len(set(endpoints)) != 3:
        raise RehearsalError("node endpoints must be distinct")
    txs = transactions(args.transactions)
    source = args.home.resolve()
    for name in ("sequencer", "follower"):
        node = source / name
        if node.is_symlink() or not node.is_dir():
            raise RehearsalError("home must contain stopped sequencer and follower directories")
        for config in ("config.toml", "app.toml"):
            validate_config(tomllib.loads((node / "config" / config).read_text()))
    genesis = [(source / name / "config/genesis.json").read_bytes() for name in ("sequencer", "follower")]
    if genesis[0] != genesis[1]:
        raise RehearsalError("localnet nodes must share the same genesis")
    if not json.loads(genesis[0]).get("chain_id"):
        raise RehearsalError("genesis must declare a chain id")
    output = Path(tempfile.mkdtemp(prefix="pools-rehearsal-", dir=source))
    report = {"plan_height": args.plan_height, "equal": False, "completed": False, "transactions": []}
    processes = []
    logs = []
    try:
        binary = args.paxd.resolve() if args.paxd else ROOT / "build/paxd"
        if not args.paxd and command(["make", "paxd-build"], args.build_timeout, output / "build.log"):
            raise RehearsalError("paxd build failed; inspect build.log")
        for name in ("sequencer", "follower"):
            with stopped_home(source / name):
                shutil.copytree(source / name, output / name)
        ids = []
        for name in ("sequencer", "follower"):
            result = subprocess.run([str(binary), "tendermint", "show-node-id", "--home", str(output / name)],
                                    capture_output=True, text=True, timeout=args.timeout, check=False)
            node_id = result.stdout.strip()
            if result.returncode or not re.fullmatch(r"[0-9a-fA-F]{40}", node_id):
                raise RehearsalError("paxd did not return a valid node id")
            ids.append(node_id)
        ports = [free_port(), free_port()]
        follower_evm = f"http://127.0.0.1:{free_port()}"
        for index, name in enumerate(("sequencer", "follower")):
            configure(output / name, endpoints[index], endpoints[2] if index == 0 else follower_evm,
                      f"{ids[1-index]}@127.0.0.1:{ports[1-index]}", ports[index], index == 0)
        tx_file = output / "transactions.txt"
        tx_file.write_text("\n".join(raw for _, raw in txs) + "\n")

        def start():
            for name in ("follower", "sequencer"):
                log = (output / (name + ".log")).open("ab")
                logs.append(log)
                cmd = [str(binary), "start", "--home", str(output / name)]
                processes.append(subprocess.Popen(cmd, cwd=output / name, stdin=subprocess.DEVNULL,
                                                  stdout=log, stderr=subprocess.STDOUT))

        start()
        wait_for(lambda: height(endpoints[0]) >= args.plan_height - 1, processes, args.timeout)
        stop([processes[1]])
        wait_for(lambda: height(endpoints[1]) >= args.plan_height - 1, [processes[0]], args.timeout)
        stop([processes[0]])
        processes.clear()
        snapshot = output / "stopped-copy"
        with stopped_home(output / "sequencer"):
            shutil.copytree(output / "sequencer", snapshot)
        (snapshot / "applycheck-copy").touch()
        apply_report = output / "applycheck.json"
        code = command([str(binary), "applycheck", "--home", str(snapshot), "--tx-file", str(tx_file),
                        "--output", str(apply_report)], args.timeout, output / "applycheck.log")
        report["applycheck_exit_code"] = code
        if not apply_report.is_file():
            raise RehearsalError("applycheck produced no report; inspect applycheck.log")
        checked = json.loads(apply_report.read_text())
        report["applycheck"] = checked
        report["equal"] = compare(checked, len(txs), args.plan_height) and code == 0
        if not report["equal"]:
            return 1
        start()
        wait_for(lambda: all(height(url) >= args.plan_height - 1 for url in endpoints[:2]), processes, args.timeout)
        for index, (kind, raw) in enumerate(txs, 1):
            if kind == "ethereum":
                tx_hash = rpc(endpoints[2], "eth_sendRawTransaction", [raw])
                receipt = wait_for(lambda: rpc(endpoints[2], "eth_getTransactionReceipt", [tx_hash]), processes, args.timeout)
                included = int(receipt["blockNumber"], 16)
                result = {"transaction": index, "kind": kind, "height": included, "status": receipt.get("status")}
            else:
                sent = rpc(endpoints[0], "broadcast_tx_sync", {"tx": raw})
                if int(sent.get("code", -1)) != 0:
                    raise RehearsalError(f"transaction {index} was refused by localnet admission")
                def included_tx():
                    try:
                        return rpc(endpoints[0], "tx", {"hash": base64.b64encode(bytes.fromhex(sent["hash"])).decode(), "prove": False})
                    except RehearsalError:
                        return None
                receipt = wait_for(included_tx, processes, args.timeout)
                included = int(receipt["height"])
                result = {"transaction": index, "kind": kind, "height": included, "code": receipt["tx_result"]["code"]}
            if included < args.plan_height:
                raise RehearsalError("live transaction was included below the plan height")
            wait_for(lambda: height(endpoints[1]) >= included, processes, args.timeout)
            report["transactions"].append(result)
            print(json.dumps(dict(result, form="localnet")), flush=True)
        stop(processes)
        processes.clear()
        report["completed"] = True
        return 0
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        report["equal"] = False
        report["error"] = str(error) if isinstance(error, RehearsalError) else "rehearsal failed; inspect local logs and input files"
        raise RehearsalError(report["error"]) from None
    finally:
        try:
            stop(processes)
        finally:
            for log in logs:
                log.close()
            (output / "comparison.json").write_text(json.dumps(report, indent=2) + "\n")
            print("report=" + str(output / "comparison.json"), flush=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, required=True)
    parser.add_argument("--transactions", type=Path, required=True)
    parser.add_argument("--plan-height", type=int, required=True)
    parser.add_argument("--endpoint", default="http://127.0.0.1:26657")
    parser.add_argument("--follower-endpoint", default="http://127.0.0.1:27657")
    parser.add_argument("--evm-endpoint", default="http://127.0.0.1:8545")
    parser.add_argument("--paxd", type=Path, help="Use an already built paxd instead of make paxd-build")
    parser.add_argument("--timeout", type=float, default=120)
    parser.add_argument("--build-timeout", type=float, default=1200)
    args = parser.parse_args(argv)
    if (args.plan_height < 2 or args.timeout <= 0 or args.build_timeout <= 0
            or not math.isfinite(args.timeout) or not math.isfinite(args.build_timeout)):
        parser.error("plan height must be at least 2 and timeouts must be positive")
    try:
        return rehearse(args)
    except (OSError, ValueError) as error:
        message = str(error) if isinstance(error, RehearsalError) else "invalid or unavailable rehearsal inputs"
        print("pools-rehearsal: " + message, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
