import assert from "node:assert/strict";
import { test } from "node:test";
import type { GetServerSidePropsContext } from "next";
import { getServerSideProps } from "../apps/web/src/pages/[[...route]]";

const workspace = [
  "/",
  "/trade",
  "/trade/grid",
  "/perps",
  "/markets",
  "/auth/callback",
  "/portfolio",
  "/portfolio/positions",
  "/portfolio/orders",
  "/portfolio/assets",
  "/portfolio/feeTier",
  "/portfolio/apiKey",
  "/portfolio/agents",
  "/portfolio/history",
  "/portfolio/setting",
];
const missing = [
  "/missing",
  "/portfolio/missing",
  "/portfolio123",
  "/other/orders",
  "/portfolio/old/orders",
  "/leaderboard",
  "/en",
  "/en/trade",
  "/swap",
  "/portfolio/settings",
  "/trade/PERP_BTC_USDC",
  "/assets/nope.png",
];
const missingAssets = [
  "/assets/static/symbol_logo/HYPE.png",
  "/assets/static/missing.png",
];

function resolve(resolvedUrl: string) {
  let ended = false;
  const res = {
    statusCode: 200,
    end() {
      ended = true;
    },
  };
  const result = getServerSideProps({
    resolvedUrl,
    res,
  } as GetServerSidePropsContext);
  return { ...result, status: res.statusCode, ended };
}

test("workspace accepts account URLs, trading links and sign-in callbacks", () => {
  for (const url of [
    ...workspace,
    "/portfolio/history/",
    "/portfolio/orders?side=buy",
    "/auth/callback?code=example",
    "/trade?symbol=PERP_ETH_USDC",
  ])
    assert.deepEqual(
      resolve(url),
      { props: {}, status: 200, ended: false },
      url,
    );
});

test("unknown pages render a 404 and missing static assets end immediately", () => {
  for (const url of [...missing, ...missingAssets])
    assert.deepEqual(
      resolve(url),
      {
        props: { missing: true },
        status: 404,
        ended: missingAssets.includes(url),
      },
      url,
    );
});

// Run against the standalone runner to exercise file serving and error rendering.
const origin = process.env.PERPS_TEST_ORIGIN;
test("standalone route responses", { skip: !origin }, async () => {
  const expected = new Map<string, number>();
  for (const path of [
    ...workspace,
    "/terms",
    "/privacy",
    "/cookies",
    "/api/build-id",
    "/icons/icon-512.png",
    "/static/charting_library/charting_library.standalone.js",
  ])
    expected.set(path, 200);
  expected.set("/trade/", 308);
  for (const path of ["/404", ...missing, ...missingAssets])
    expected.set(path, 404);

  for (const [path, status] of expected) {
    const response = await fetch(new URL(path, origin), { redirect: "manual" });
    assert.equal(response.status, status, path);
    const body = await response.text();
    if (missingAssets.includes(path)) assert.equal(body.length, 0, path);
    else if (status === 404) {
      assert.match(body, /404 - Page not found/, path);
      assert.match(body, /href="\/portfolio"/, path);
      assert.match(body, /href="\/trade"/, path);
      assert.doesNotMatch(body, /Loading workspace/, path);
    } else if (workspace.includes(path)) {
      assert.match(body, /<main aria-busy="true"/, path);
      assert.match(body, /oui-scaffold-topNavbar/, path);
      assert.match(body, /oui-scaffold-bottomNav/, path);
      for (const href of ["/trade", "/portfolio", "/markets", "/trade/grid"])
        assert.ok(body.includes(`<a href="${href}"`), path);
      assert.doesNotMatch(
        body,
        /Loading workspace|<button|No positions/i,
        path,
      );
      if (path.startsWith("/portfolio")) {
        assert.match(body, /oui-portfolio-content/, path);
        assert.ok(body.includes(`href="${path}" aria-current="page"`), path);
      } else if (path === "/markets") {
        assert.match(body, /<h1[^>]*>Markets<\/h1>/);
      } else {
        for (const panel of [
          "tradingview",
          "orderBook",
          "orderEntry",
          "dataList",
        ])
          assert.ok(body.includes(`oui-trading-${panel}-container`), path);
        assert.match(body, /aria-label="Trade header"/, path);
      }
    } else if (status === 308)
      assert.equal(response.headers.get("location"), "/trade");
  }
});
