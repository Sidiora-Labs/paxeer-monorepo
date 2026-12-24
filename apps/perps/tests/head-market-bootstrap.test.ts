import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

test("early market bootstrap selects the requested market without cross-market fallback", async () => {
  const { selectEarlyMarket, symbolFromLocation } =
    await import("../apps/web/src/native/earlyMarketBootstrap");
  const rows = [
    {
      symbol: "ETH",
      symbol_full: "PERP_ETH_USDC",
      mark_price: 3000,
    },
    {
      symbol: "BTC",
      symbol_full: "PERP_BTC_USDC",
      mark_price: 90000,
    },
  ] as any;
  assert.equal(
    symbolFromLocation("https://x.test/trade?symbol=perp_btc_usdc"),
    "PERP_BTC_USDC",
  );
  assert.equal(selectEarlyMarket(rows, "PERP_BTC_USDC")?.mark_price, 90000);
  assert.equal(selectEarlyMarket(rows, "PERP_SOL_USDC"), undefined);
});

test("workspace loading starts immediately and handles bootstrap failures", () => {
  const loader = read("apps/web/src/native/PaxeerNetwork.tsx");
  const bootstrap = read("apps/web/src/native/earlyMarketBootstrap.ts");
  assert.match(loader, /void import\("\.\/PaxeerWorkspace"\)/);
  assert.doesNotMatch(loader, /setTimeout|clearTimeout/);
  assert.match(bootstrap, /catch \{\s*return undefined;/);
});

test("ticker keeps its reactive REST refresh after bootstrap data", () => {
  const ticker = read("packages/hooks/src/paxeer-network/useTickerStream.ts");
  assert.match(ticker, /refreshInterval: DIRECT_TICKER_REFRESH_MS/);
  assert.match(ticker, /revalidateOnMount: bootstrap == null/);
  assert.match(ticker, /getAuthenticatedFeedMarket\(symbol\)/);
});

test("early header clears stale figures when the market changes", () => {
  const header = read("apps/web/src/native/EarlyTradeHeader.tsx");
  assert.match(header, /setQuote\(undefined\)/);
  assert.match(header, /currentRequest === requestId/);
  assert.match(header, /addEventListener\("popstate", refresh\)/);
});
