#!/usr/bin/env python3
"""Observe one pool on Paxeer 125. No wallet, dependencies or transaction methods.

Use --passive for one snapshot and one bounded SSE connection only.
Default mode is for a coordinated funded test. It buffers early stream frames,
checks canonical logs and samples public reads serially after swap detection.
"""
import argparse
import datetime
import json
import queue
import re
import threading
import time
import urllib.parse
import urllib.request

SITE = "https://launchpad.paxeer.app"
API = "https://api-next-a8479faa.up.railway.app/v2"
RPC = "https://api5.mainnet-beta.paxeer.network"
SWAP = "0xa234ab85728295548823d8a26077ecc77aa5815f9ed8f4c5e6fd390ac851d4cc"


def ms():
    return time.time_ns() // 1000000


def read(url, body=None):
    data = json.dumps(body).encode() if body else None
    req = urllib.request.Request(url, data, {"Origin": SITE, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=6) as response:
        return json.load(response)


def rpc(method, *params):
    response = read(RPC, dict(jsonrpc="2.0", id=1, method=method, params=params))
    if "error" in response:
        raise RuntimeError(method + " failed")
    return response["result"]


def listen(query, cursor, events, seconds):
    req = urllib.request.Request(SITE + "/v2/stream/sse?" + query, headers={
        "Origin": SITE, "Accept": "text/event-stream", "Last-Event-ID": cursor})
    try:
        with urllib.request.urlopen(req, timeout=seconds + 5) as response:
            for line in response:
                if line.startswith(b"data:"):
                    frame = json.loads(line[5:])
                    if "topic" in frame and "payload" in frame:
                        events.put_nowait((ms(), frame))
                    elif frame.get("op") == "resnapshot_required":
                        print("SSE resnapshot required", flush=True)
                        return
                    elif frame.get("op") == "subscribed":
                        print("SSE subscribed", flush=True)
    except Exception as exc:
        print("SSE error", type(exc).__name__, getattr(exc, "code", ""), flush=True)
        return
    print("SSE closed", flush=True)


def iso(seconds):
    return datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%S.000Z")


def watch(pool, emitter, seconds):
    if int(rpc("eth_chainId"), 16) != 125:
        raise RuntimeError("chain mismatch")
    start = int(rpc("eth_blockNumber"), 16) + 1
    print("Watching from block", start, flush=True)
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        time.sleep(0.44)
        head = int(rpc("eth_blockNumber"), 16)
        if head < start:
            continue
        logs = rpc("eth_getLogs", {"address": emitter, "topics": [SWAP, "0x" + pool[2:].zfill(64)],
                                   "fromBlock": hex(start), "toBlock": hex(head)})
        for log in logs:
            if log.get("removed"):
                continue
            observed = ms()
            block = rpc("eth_getBlockByNumber", log["blockNumber"], False)
            if block["hash"] == log["blockHash"]:
                return log, int(block["timestamp"], 16), observed
        start = head + 1
    return None


def measure(pool, events, swap, baseline):
    log, seconds, observed = swap
    height = int(log["blockNumber"], 16)
    tx, index = log["transactionHash"], int(log["logIndex"], 16)
    print("block", height, iso(seconds), tx, index, "chain observation ms", observed - seconds * 1000)
    start = seconds // 60 * 60
    root = API + "/pools/" + pool
    candle = urllib.parse.urlencode(dict(interval="1m", **{"from": iso(start)}, to=iso(start+60)))
    paths = {"trades": root + "/trades?limit=50", "stats": root + "/stats",
             "candles": root + "/candles?" + candle, "holders": root + "/holders",
             "rankings": API + "/rankings/volume?limit=100",
             "price": API + "/snapshots?topics=market.price." + pool}
    seen = set()

    def matches(position):
        return bool(position and position.get("transactionHash") == tx
                    and position.get("blockHash") == log["blockHash"]
                    and int(position.get("logIndex", -1)) == index)

    def record(kind, name, when, payload):
        if (kind, name) in seen:
            return
        seen.add((kind, name))
        fields = ("spotPriceWad", "circulatingMarketCapUsdlRaw", "volume24hRaw",
                  "txCount24h", "holderCount", "trades", "rank")
        print(kind, name, when - seconds * 1000, "ms",
              {k: payload[k] for k in fields if k in payload}, flush=True)

    def check(kind, name, when, data):
        if name == "trades" and matches(data.get("position")):
            record(kind, name, when, data)
        elif name == "price" and matches(data["source"].get("position")):
            record(kind, name, when, data)
        elif name == "candles" and matches(data.get("lastPosition")):
            record(kind, name, when, data)
        elif name == "stats" and matches(data.get("sourceUpperPosition")):
            record(kind, name, when, data)
            if data.get("circulatingMarketCapUsdlRaw") is not None:
                record(kind, "cap", when, data)
        elif name == "holders":
            pos = data.get("toPosition") or {}
            if (pos.get("blockHash") == log["blockHash"] and pos.get("transactionHash") == tx
                    and data.get("coverage") == "complete" and not data.get("stale")):
                record(kind, name, when, data)
        elif name == "rankings":
            wm = data.get("watermark") or {}
            if (int(wm.get("height", -1)) < height or wm.get("integrity") != "healthy"
                    or data["snapshotId"] == baseline["snapshotId"]):
                return
            for item in data["items"]:
                if item.get("poolAddress") == pool:
                    record(kind, name, when, item)

    expected = {("read", name) for name in [*paths, "cap"]}
    expected |= {("push", name) for name in [*paths, "cap"] if name != "holders"}
    # At most 54 serial GETs. A missing result is never inferred from arrival order.
    for delay in (0, 0.15, 0.3, 0.6, 1, 2, 4, 8, 16):
        if expected <= seen:
            break
        time.sleep(delay)
        for name, url in paths.items():
            while not events.empty():
                when, frame = events.get_nowait()
                check("push", frame["topic"].split(".")[1], when, frame["payload"])
            if ("read", name) in seen and (name != "stats" or ("read", "cap") in seen):
                continue
            try:
                data = read(url)["data"]
                when = ms()
                if name in ("candles", "trades"):
                    for item in data["items"]:
                        check("read", name, when, item)
                elif name == "price":
                    check("read", name, when, data["snapshot"]["topics"][0]["payload"])
                else:
                    check("read", name, when, data.get("stats", data.get("snapshot", data)))
            except (OSError, ValueError, KeyError) as exc:
                print(name, type(exc).__name__, getattr(exc, "code", ""))
    if rpc("eth_getBlockByNumber", log["blockNumber"], False)["hash"] != log["blockHash"]:
        raise SystemExit("Reorg detected, discard this run")
    print("Unobserved", sorted(expected - seen))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pool")
    parser.add_argument("--seconds", type=int, default=60, choices=range(1, 301), metavar="1..300")
    parser.add_argument("--passive", action="store_true")
    args = parser.parse_args()
    pool = args.pool.lower()
    if not re.fullmatch("0x[0-9a-f]{40}", pool):
        parser.error("expected pool address")
    topics = [f"market.candles.{pool}.1m", f"market.price.{pool}", "market.rankings.volume",
              f"market.stats.{pool}", f"market.trades.{pool}"]
    query = urllib.parse.urlencode({"topics": ",".join(topics)})
    snapshot = read(API + "/snapshots?" + query)["data"]["snapshot"]
    heads = {t["topic"]: t["payload"] for t in snapshot["topics"]}
    print("Snapshot topics", len(heads), "1s unsupported, portfolio private", flush=True)
    events = queue.Queue(maxsize=2048)
    threading.Thread(target=listen, args=(query, snapshot["resumeCursor"], events, args.seconds),
                     daemon=True).start()
    if args.passive:
        deadline = time.monotonic() + args.seconds
        count = swaps = 0
        while time.monotonic() < deadline:
            try:
                _, frame = events.get(timeout=max(0, deadline - time.monotonic()))
                count += 1
                swaps += frame["topic"] == topics[-1]
            except queue.Empty:
                break
        print(args.seconds, "seconds,", count, "frames,", swaps, "trade frames")
        return
    swap = watch(pool, heads[topics[-1]]["emittingContract"], args.seconds)
    if swap:
        measure(pool, events, swap, heads[topics[2]])
    else:
        print("No matching swap observed")


if __name__ == "__main__":
    main()
