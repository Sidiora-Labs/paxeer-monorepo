import assert from "node:assert/strict";
import { test } from "node:test";
import { placeCounts, placeMode } from "../apps/web/src/server/placeCounts";

test("count is the default and other settings must be explicit", () => {
  const previous = process.env.PLACE_MODE;
  try {
    delete process.env.PLACE_MODE;
    assert.equal(placeMode(), "count");
    for (const value of ["on", "off", "count"])
      assert.equal(placeMode(value), value);
    for (const value of ["", "ON", "true", " count"])
      assert.throws(() => placeMode(value), /PLACE_MODE/);
  } finally {
    if (previous !== undefined) process.env.PLACE_MODE = previous;
  }
});

test("alarm uses disjoint windows, a strict threshold and the largest cause", (t) => {
  const info = t.mock.method(console, "info", () => {});
  const error = t.mock.method(console, "error", () => {});
  function windows(...samples: number[][]) {
    const counts = placeCounts("count");
    for (const [total, missing, doubled = 0] of samples) {
      for (let i = 0; i < total; i++)
        counts.record(
          i < missing
            ? "header_missing"
            : i < missing + doubled
              ? "header_doubled"
              : "US",
        );
      counts.flush();
      const line = info.mock.calls.at(-1)!.arguments[0] as string;
      const current = JSON.parse(line.slice("Place counts ".length));
      assert.equal(current.total, total);
      assert.equal(current.restricted.US, total - missing - doubled);
      assert.equal(current.unknown.header_missing, missing);
    }
  }

  windows([199, 10]);
  windows([1000, 10]);
  windows([199, 10], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [1, 0]);
  assert.equal(error.mock.callCount(), 0);
  windows([1000, 11], [1000, 0]);
  windows([100, 1, 2], [100, 3, 1]);
  assert.deepEqual(
    error.mock.calls.map((call) => call.arguments[0]),
    [
      "Place alarm layer=page unknown=11 total=1000 cause=header_missing",
      "Place alarm layer=page unknown=7 total=200 cause=header_missing",
    ],
  );
});
