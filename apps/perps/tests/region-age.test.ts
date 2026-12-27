import { strict as assert } from "node:assert";
import test from "node:test";
import { edition, monitorPlaceAge } from "../apps/web/src/server/placeAge";

test("a stale table warns once on startup and every day", (t) => {
  const day = 86_400_000;
  const warn = t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({
    apis: ["Date", "setInterval"],
    now: Date.parse(edition) + 45 * day,
  });
  const timer = monitorPlaceAge();
  assert.equal(warn.mock.callCount(), 0);
  t.mock.timers.tick(day);
  assert.equal(warn.mock.callCount(), 1);
  clearInterval(timer);
  monitorPlaceAge();
  assert.equal(warn.mock.callCount(), 2);
  t.mock.timers.tick(day - 1);
  assert.equal(warn.mock.callCount(), 2);
  t.mock.timers.tick(1);
  assert.equal(warn.mock.callCount(), 3);
});
