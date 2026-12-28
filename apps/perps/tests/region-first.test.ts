import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { test, type TestContext } from "node:test";
import type { NextApiRequest, NextApiResponse } from "next";
import type { PrerenderManifest } from "next/dist/build";
import {
  NodeNextRequest,
  NodeNextResponse,
} from "next/dist/server/base-http/node";
import { defaultConfig } from "next/dist/server/config-shared";
import DevServer, { type Options } from "next/dist/server/dev/next-dev-server";
import { getRequestMeta } from "next/dist/server/request-meta";
import api from "../apps/web/src/pages/api/place";
import { createLookup, getServerSideProps } from "../apps/web/src/server/place";
import { placeCounts } from "../apps/web/src/server/placeCounts";
import { packed } from "../apps/web/src/server/placeTable";

const data = readFileSync(
  new URL("../apps/web/place/place.bin", import.meta.url),
);

function capture(t: TestContext) {
  const info = t.mock.method(console, "info", () => {});
  return (service: { flush(): void }) => {
    service.flush();
    const line = info.mock.calls.at(-1)!.arguments[0] as string;
    assert.match(line, /^Place counts /);
    return JSON.parse(line.slice("Place counts ".length));
  };
}

test("only the document render is first for Next pages, data and the place API", async (t) => {
  // Run Next's own data route handler without building a prerender manifest.
  class PagesServer extends DevServer {
    protected getPrerenderManifest() {
      return { preview: {} } as PrerenderManifest;
    }
  }
  const options: Partial<Options> = {
    dir: "apps/web",
    conf: { ...defaultConfig },
  };
  const server = new PagesServer(options as Options);
  t.after(() => server.close());
  const flush = capture(t);
  const service = createLookup(
    async () => data,
    "on",
    () => packed("1.32.233.1"),
  );
  const shared = globalThis as typeof globalThis & { __place?: typeof service };
  const previous = shared.__place;
  shared.__place = service;
  t.after(() => {
    shared.__place = previous;
  });

  for (const url of ["/markets", "/_next/data/development/markets.json"]) {
    const raw = new IncomingMessage(new Socket());
    raw.method = "GET";
    raw.url = url;
    const req = new NodeNextRequest(raw);
    const res = new ServerResponse(raw);
    const parsed = { pathname: url };
    await server["handleNextDataRequest"](
      req,
      new NodeNextResponse(res),
      parsed,
    );
    assert.equal(parsed.pathname, "/markets");
    const original = req.originalRequest as NextApiRequest;
    assert.equal(
      getRequestMeta(original, "isNextDataReq"),
      url === "/markets" ? undefined : true,
    );
    const result = await getServerSideProps({
      req: original,
      res,
      query: {},
      resolvedUrl: parsed.pathname,
    });
    assert.deepEqual(result, { props: { place: "restricted" } });
    assert.equal(res.getHeader("Cache-Control"), "private, no-store");
    const counts = flush(service);
    assert.equal(counts.total, 1);
    assert.equal(counts.first.total, Number(url === "/markets"));
  }

  const req = new IncomingMessage(new Socket()) as NextApiRequest;
  const res = new ServerResponse<IncomingMessage>(req) as NextApiResponse;
  const json = t.mock.fn();
  res.json = json;
  await api(req, res);
  assert.deepEqual(json.mock.calls[0].arguments, [{ place: "restricted" }]);
  const counts = flush(service);
  assert.equal(counts.total, 1);
  assert.equal(counts.first.total, 0);
});

test("first preserves the outcome buckets and decision modes across windows", async (t) => {
  const flush = capture(t);
  for (const mode of ["on", "count", "off"] as const) {
    let input: Buffer | "peer_unknown" = "peer_unknown";
    const service = createLookup(
      async () => data,
      mode,
      () => input,
    );
    const req = new IncomingMessage(new Socket());
    for (const first of [true, false]) {
      for (const [value, outcome] of [
        [packed("1.0.0.1"), "open"],
        [packed("1.32.233.1"), "restricted"],
        ["peer_unknown", "unknown"],
      ] as const) {
        input = value;
        assert.equal(
          await service.decide(req, first),
          mode === "on" ? outcome : "open",
        );
      }
    }
    const { first, mode: logged, ...all } = flush(service);
    const empty = flush(service);
    assert.equal(logged, mode);
    assert.equal(empty.total, 0);
    assert.equal(empty.first.total, 0);
    for (const [counts, scale] of [
      [first, 1],
      [all, 2],
    ] as const) {
      const n = mode === "off" ? 0 : scale;
      assert.deepEqual(counts, {
        total: n * 3,
        open: n,
        restricted: { ...empty.restricted, US: n },
        unknown: { ...empty.unknown, peer_unknown: n },
      });
    }
  }
});

test("alarm includes both first and repeat decisions", (t) => {
  const flush = capture(t);
  const error = t.mock.method(console, "error", () => {});
  const counts = placeCounts("count");
  for (let i = 0; i < 197; i++) counts.record("open", true);
  assert.equal(flush(counts).first.total, 197);
  for (let i = 0; i < 3; i++) counts.record("header_missing", false);
  assert.equal(flush(counts).first.total, 0);
  assert.deepEqual(
    error.mock.calls.map((call) => call.arguments[0]),
    ["Place alarm layer=page unknown=3 total=200 cause=header_missing"],
  );
});
