import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { RegionNotice } from "../apps/web/src/legal/RegionNotice";
import {
  applyRegion,
  regionBlocks,
  type Place,
} from "../packages/paxeer-backend/src/region";

const interval = 300_000;

async function mount(t: TestContext, place: Place, visible = true) {
  const window = new Window();
  const { document } = window;
  Object.defineProperty(document, "visibilityState", {
    get: () => (visible ? "visible" : "hidden"),
  });
  const calls: number[] = [];
  type Reply = (signal: AbortSignal) => Promise<Response>;
  let answer: Reply = async () => Response.json({ place });
  const globals = {
    window,
    document,
    ResizeObserver: window.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url: string, { signal }: { signal: AbortSignal }) => {
      assert.equal(url, "/api/place");
      calls.push(Date.now());
      return answer(signal);
    },
  };
  const original = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true });
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const root = createRoot(
    globalThis.document.body.appendChild(
      globalThis.document.createElement("div"),
    ),
  );
  t.after(async () => {
    await act(async () => root.unmount());
    applyRegion("open");
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
    await window.happyDOM.close();
  });
  const navigate = (place: Place) =>
    act(async () =>
      root.render(createElement(RegionNotice, { page: { place } })),
    );
  await navigate(place);
  return {
    calls,
    navigate,
    reply(next: Place | Reply) {
      answer =
        typeof next === "function"
          ? next
          : async () => Response.json({ place: next });
    },
    tick: (ms: number) => act(async () => t.mock.timers.tick(ms)),
    show: (value: boolean) =>
      act(async () => {
        visible = value;
        document.dispatchEvent(new window.Event("visibilitychange"));
      }),
    banner: () =>
      document.querySelector('[role="region"]')?.getAttribute("aria-label"),
  };
}

test("visible decisions refresh every five minutes and update only new risk", async (t) => {
  const page = await mount(t, "open");
  page.reply("restricted");
  await page.tick(interval - 1);
  assert.deepEqual(page.calls, []);
  await page.tick(1);
  assert.equal(page.banner(), "Restricted jurisdiction");
  for (const action of ["open", "deposit"] as const)
    assert.ok(regionBlocks(action));
  for (const action of [
    "close",
    "reduce",
    "cancel",
    "withdraw",
    "protect",
  ] as const)
    assert.ok(!regionBlocks(action));
  page.reply("open");
  await page.tick(interval);
  assert.equal(page.banner(), undefined);
  assert.ok(!regionBlocks("open"));
  await page.tick(interval);
  await page.tick(interval);
  assert.deepEqual(page.calls, [300000, 600000, 900000, 1200000]);
});

test("open accepts unknown immediately and retries until open again", async (t) => {
  const page = await mount(t, "open");
  page.reply("unknown");
  await page.tick(interval);
  assert.equal(page.banner(), "Location unavailable");
  assert.ok(regionBlocks("open") && regionBlocks("deposit"));
  for (const action of [
    "close",
    "reduce",
    "cancel",
    "withdraw",
    "protect",
    "sell",
  ] as const)
    assert.ok(!regionBlocks(action));

  await page.tick(5000);
  await page.tick(15000);
  page.reply("open");
  await page.tick(60000);
  assert.deepEqual(page.calls, [300000, 305000, 320000, 380000]);
  assert.equal(page.banner(), undefined);
  assert.ok(!regionBlocks("open") && !regionBlocks("deposit"));
});

test("restricted survives unknown, failed and invalid repeats for five minutes each", async (t) => {
  const page = await mount(t, "restricted");
  const before = page.banner();
  for (const answer of [
    "unknown" as const,
    async () => {
      throw new Error("offline");
    },
    async () => new Response(null, { status: 503 }),
    async () => Response.json({ place: "open", extra: true }),
    async () => new Response("{"),
  ]) {
    page.reply(answer);
    const count = page.calls.length;
    await page.tick(interval - 1);
    assert.equal(page.calls.length, count);
    await page.tick(1);
    assert.equal(page.calls.length, count + 1);
    assert.equal(page.banner(), before);
    assert.equal(regionBlocks("open"), true);
  }
});

test("hidden pages stay quiet and resume on the original deadline or immediately if overdue", async (t) => {
  const page = await mount(t, "restricted", false);
  await page.tick(4 * interval);
  assert.deepEqual(page.calls, []);
  await page.show(true);
  assert.deepEqual(page.calls, [1200000]);
  await page.show(false);
  await page.tick(interval - 1);
  await page.show(true);
  assert.equal(page.calls.length, 1);
  await page.tick(1);
  assert.equal(page.calls.length, 2);
  await page.show(false);
  await page.tick(4 * interval);
  assert.equal(page.calls.length, 2);
  await page.show(true);
  assert.equal(page.calls.length, 3);
});

test("initial unknown keeps the 5, 15 and 60 second retries until resolved", async (t) => {
  const page = await mount(t, "unknown");
  await page.tick(5000);
  await page.tick(15000);
  page.reply("open");
  await page.tick(60000);
  assert.equal(page.banner(), undefined);
  await page.tick(interval - 1);
  assert.deepEqual(page.calls, [5000, 20000, 80000]);
  await page.tick(1);
  assert.equal(page.calls.length, 4);
});

test("visibility events cannot overlap a request and the next deadline starts at completion", async (t) => {
  const page = await mount(t, "open");
  let finish!: (response: Response) => void;
  page.reply(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  await page.tick(interval);
  await page.show(false);
  await page.tick(2000);
  await page.show(true);
  assert.deepEqual(page.calls, [interval]);
  await act(async () => finish(Response.json({ place: "restricted" })));
  assert.equal(page.banner(), "Restricted jurisdiction");
  await page.tick(interval - 1);
  assert.equal(page.calls.length, 1);
  await page.tick(1);
  assert.deepEqual(page.calls, [interval, 2 * interval + 2000]);
});

const offline = async () => {
  throw new Error("offline");
};

test("failed checks retry quickly but cannot renew open past ten minutes", async (t) => {
  const page = await mount(t, "open");
  page.reply(offline);
  await page.tick(interval);
  assert.ok(!regionBlocks("open"));
  page.reply(async () => new Response(null, { status: 503 }));
  await page.tick(5000);
  page.reply(async () => new Response("{"));
  await page.tick(15000);
  page.reply(async () => Response.json({ place: "open", extra: true }));
  for (let i = 0; i < 4; i++) await page.tick(60000);
  assert.deepEqual(
    page.calls,
    [300000, 305000, 320000, 380000, 440000, 500000, 560000],
  );
  await page.tick(39999);
  assert.equal(page.banner(), undefined);
  assert.ok(!regionBlocks("deposit"));
  await page.tick(1);
  assert.equal(page.banner(), "Location unavailable");
  assert.ok(regionBlocks("open") && regionBlocks("deposit"));
  page.reply("open");
  await page.tick(5000);
  assert.ok(!regionBlocks("open"));
});

test("a successful retry renews open and restores the five-minute interval", async (t) => {
  const page = await mount(t, "open");
  page.reply(offline);
  await page.tick(interval);
  page.reply("open");
  await page.tick(5000);
  page.reply(offline);
  await page.tick(interval);
  assert.deepEqual(page.calls, [300000, 305000, 605000]);
  assert.ok(!regionBlocks("open"));
  await page.tick(interval);
  assert.ok(regionBlocks("open"));
});

test("an overdue visible page checks immediately even after a recent failure", async (t) => {
  const page = await mount(t, "open");
  page.reply(offline);
  await page.tick(interval);
  await page.show(false);
  await page.tick(1000);
  await page.show(true);
  assert.deepEqual(page.calls, [300000, 301000]);
  assert.ok(!regionBlocks("open"));
  await page.show(false);
  await page.tick(interval);
  await page.show(true);
  assert.deepEqual(page.calls, [300000, 301000, 601000]);
  assert.equal(page.banner(), "Location unavailable");
});

test("open expires during a hung check and the request still aborts at twelve seconds", async (t) => {
  const page = await mount(t, "open", false);
  let signal!: AbortSignal;
  page.reply(
    (request) =>
      new Promise<Response>((_, reject) => {
        signal = request;
        request.addEventListener("abort", () => reject(request.reason));
      }),
  );
  await page.tick(599000);
  await page.show(true);
  assert.ok(!regionBlocks("open"));
  await page.tick(1000);
  assert.equal(page.banner(), "Location unavailable");
  await page.tick(10999);
  assert.ok(!signal.aborted);
  await page.tick(1);
  assert.ok(signal.aborted);
  page.reply("open");
  await page.tick(5000);
  assert.deepEqual(page.calls, [599000, 616000]);
  assert.ok(!regionBlocks("open"));
});

test("navigation applies fresh decisions, preserves restrictions and discards old checks", async (t) => {
  const page = await mount(t, "open");
  let finish!: (response: Response) => void;
  page.reply(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  await page.tick(interval);
  await page.navigate("unknown");
  assert.equal(page.banner(), "Location unavailable");
  await act(async () => finish(Response.json({ place: "open" })));
  assert.ok(regionBlocks("open"));
  await page.navigate("restricted");
  await page.navigate("unknown");
  assert.equal(page.banner(), "Restricted jurisdiction");
  await page.navigate("open");
  assert.ok(!regionBlocks("open"));
  await page.tick(interval - 1);
  await page.navigate("open");
  page.reply(offline);
  await page.tick(interval);
  assert.deepEqual(page.calls, [300000, 899999]);
  await page.tick(5000);
  assert.equal(page.calls.length, 3);
  assert.ok(!regionBlocks("open"));
  await page.tick(interval - 5000);
  assert.equal(page.banner(), "Location unavailable");
});
