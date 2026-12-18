"""Repeatable per-request RPC latency targets in milliseconds for the indexer rig."""

import random

# (calls per minute, lower bound, upper bound). Keep the long tail and
# shuffle within a minute so the slowest calls do not all hit one pass.
NORMAL = (
    (2100, 3, 14),
    (226, 15, 55),
    (99, 56, 120),
    (15, 121, 300),
    (9, 301, 450),
    (1, 700, 700),
)
SLOW = (
    (1660, 6, 29),
    (192, 30, 148),
    (64, 149, 300),
    (15, 301, 467),
    (18, 468, 750),
    (1, 1300, 1300),
)


def profile(slow):
    rng = random.Random(125)
    bands = SLOW if slow else NORMAL
    while True:
        values = [rng.uniform(lo, hi) for count, lo, hi in bands for _ in range(count)]
        rng.shuffle(values)
        yield from values
