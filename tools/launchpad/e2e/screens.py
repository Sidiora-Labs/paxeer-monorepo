"""Join sampled visible values to orders, excluding unchanged rounded digits."""

import csv, json, re, statistics, sys
from datetime import datetime, timezone
from pathlib import Path

out = Path(sys.argv[1])
readings = [
    json.loads(line) for line in (out / "readings.ndjson").read_text().splitlines()
]
orders = [r for r in readings if "order" in r]
minutes = {}
for line in (out / "direct.ndjson").read_text().splitlines():
    trade = json.loads(line)
    minutes[trade["block"]] = datetime.fromtimestamp(
        trade["blockSeconds"], timezone.utc
    ).strftime("%Y-%m-%dT%H:%M:00.000Z")
stats = {}
for line in (out / "frames.ndjson").read_text().splitlines():
    f = json.loads(line)["frame"]
    if "market.stats." in f["topic"]:
        stats[int(f["payload"]["txCount24h"])] = f["payload"]


def expected(i):
    p = stats[i]
    wad = int(p["spotPriceWad"])
    amount = str(wad).zfill(18)
    zeros = len(amount) - len(amount.lstrip("0"))
    price = (
        "$0.0"
        + str(zeros).translate(
            str.maketrans(
                "0123456789",
                "\u2080\u2081\u2082\u2083\u2084\u2085\u2086\u2087\u2088\u2089",
            )
        )
        + amount[zeros : zeros + 4].rstrip("0")
    )
    cap = f"${wad*int(p['totalSupplyRaw'])/1e27:.2f}K"
    volume = f"${int(p['volume24hRaw'])/1e6:.2f}"
    return dict(
        price=price,
        cap=cap,
        volume=volume,
        count=p["txCount24h"],
        buys=p["buys24h"],
        sells=p["sells24h"],
    )


def parse(label, text):
    t = " ".join(text.split())

    def get(pattern):
        match = re.search(pattern, t, re.I)
        return match.group(1) if match else None

    return dict(
        buys=get(r"Buys (\d+) Sells"),
        sells=get(r"Sells (\d+) Net volume"),
        price=get(r"Price (\$[0-9.\u2080-\u2089]+)"),
        cap=get(r"market cap (\$[0-9.]+K)"),
        volume=get(r"Volume 24h (\$[\d.]+)"),
        count=get(r"Txns (\d+)"),
        statVolume=get(r"Stats .*?Volume (\$[\d.]+)"),
    )


rows = []
requests = []
last = {}
for i, t in enumerate(orders, 1):
    start = t["ms"]
    end = orders[i]["ms"] if i < len(orders) else start + 10000
    for event in readings:
        if (
            "path" in event
            and event.get("size") == t["size"]
            and start <= event["ms"] < end
        ):
            requests.append(
                dict(
                    size=t["size"],
                    n=t["n"],
                    block=t["block"],
                    path=event["path"],
                    status=event["status"],
                    start_ms=event["start"] - start if "start" in event else None,
                    response_ms=event["ms"] - start,
                )
            )
    if i not in stats:
        continue
    want = expected(i)
    want["statVolume"] = want["volume"]
    row = dict(size=t["size"], n=t["n"], block=t["block"], **want)
    observed = {}
    if any("candles" in r for r in readings):

        def close(sample):
            return next(
                (
                    c["close"]
                    for c in sample.get("candles", [])
                    if c["minute"] == minutes[t["block"]]
                ),
                None,
            )

        coin = sorted(
            (
                r
                for r in readings
                if r.get("label") == "coin" and r["size"] == t["size"] and r["ms"] < end
            ),
            key=lambda r: r["ms"],
        )
        prior = [r for r in coin if r["ms"] < start]
        row["chart_close"] = "miss"
        if prior and close(prior[-1]) == want["price"]:
            row["chart_close"] = "same"
        else:
            for r in coin:
                if r["ms"] >= start and close(r) == want["price"]:
                    row["chart_close"] = r["ms"] - start
                    break
        observed["chart_close_end"] = close(coin[-1]) if coin else None
    for label, fields in [
        ("coin", list(want)),
        ("home", ["price", "cap"]),
        ("terminal", ["cap"]),
    ]:
        samples = [
            r
            for r in readings
            if r.get("label") == label and r["size"] == t["size"] and r["ms"] < end
        ]
        samples.sort(key=lambda r: r["ms"])
        final = parse(label, samples[-1]["text"]) if samples else {}
        for k in fields:
            observed[label + "_" + k + "_end"] = final.get(k)
        prior = [r for r in samples if r["ms"] < start]
        before = parse(label, prior[-1]["text"]) if prior else {}
        for k in fields:
            field = label + "_" + k
            row[field] = (
                "same" if want[k] == last.get(k) or before.get(k) == want[k] else "miss"
            )
            if row[field] == "same":
                continue
            for r in samples:
                if r["ms"] >= start and parse(label, r["text"])[k] == want[k]:
                    row[field] = r["ms"] - start
                    break
    row.update(observed)
    rows.append(row)
    last = want
if requests:
    with (out / "requests.csv").open("w") as file:
        w = csv.DictWriter(file, fieldnames=list(requests[0]))
        w.writeheader()
        w.writerows(requests)
if rows:
    with (out / "screen.csv").open("w") as file:
        w = csv.DictWriter(file, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    for size in ("desktop", "phone"):
        for k in rows[0]:
            if "_" not in k or k.endswith("_end"):
                continue
            v = [r[k] for r in rows if r["size"] == size]
            times = [x for x in v if isinstance(x, int)]
            print(
                size,
                k,
                len(times),
                "miss",
                v.count("miss"),
                "same",
                v.count("same"),
                statistics.median(times) if times else "-",
                max(times, default="-"),
            )
