"""Measure post-receipt projection commits. This does not estimate DOM latency."""

import csv, json, statistics, sys
from fractions import Fraction
from pathlib import Path

out = Path(sys.argv[1])


def records(name):
    return [json.loads(line) for line in (out / name).read_text().splitlines()]


orders = [r for r in records("direct.ndjson") if r["name"] in ("buy", "sell")]
frames = records("frames.ndjson")


def price(p):
    return Fraction(int(p["numerator"]), int(p["denominator"]))


rows = []
previous = None
for n, t in enumerate(orders, 1):
    row = dict(
        n=n,
        side=t["name"],
        height=t["block"],
        tx=t["hash"],
        submit=t["ms"] - t["start"],
    )
    for a in frames:
        f = a["frame"]
        p = f["payload"]
        k = f["topic"].split(".")[1]
        h = int(f["watermark"]["height"])
        if k in row or (k == "rankings" and h < t["block"]):
            continue
        if k == "rankings":
            if p["category"] != "trending" or not p["items"]:
                continue
        elif k == "stats":
            if int(p["txCount24h"]) != n:
                continue
            row["spot"] = str(Fraction(int(p["spotPriceWad"]), 10**18))
        elif k == "trades":
            if p["position"]["transactionHash"] != t["hash"]:
                continue
            row["execution"] = str(
                Fraction(int(p["usdlAmountRaw"]), int(p["tokenAmountRaw"]))
            )
        elif k == "candles":
            if p["lastPosition"]["transactionHash"] != t["hash"]:
                continue
            row["algorithm"] = p["algorithmVersion"]
            row["candle_watermark"] = h
            row["close"] = str(price(p["close"]))
            row["open"] = str(price(p["open"]))
            row["minute"] = p["start"]
            if previous and previous["minute"] != row["minute"]:
                row["continuous"] = row["open"] == previous["close"]
            previous = row
        row[k] = a["commitMS"] - t["ms"]
    rows.append(row)
with (out / "projections.csv").open("w") as file:
    writer = csv.DictWriter(
        file, fieldnames=list(dict.fromkeys(k for r in rows for k in r))
    )
    writer.writeheader()
    writer.writerows(rows)
print(
    "trades",
    len(rows),
    "minimum gap",
    min(b["ms"] - a["ms"] for a, b in zip(orders, orders[1:])),
)
for field in ("submit", "trades", "stats", "candles", "rankings"):
    values = [r[field] for r in rows if field in r]
    if values:
        print(field, len(values), statistics.median(values), max(values))
for key in ("spot", "execution"):
    pairs = [r for r in rows if key in r and "close" in r]
    print(
        "close equals", key, sum(r["close"] == r[key] for r in pairs), "/", len(pairs)
    )
print(
    "minute boundaries", [(r["n"], r["continuous"]) for r in rows if "continuous" in r]
)
