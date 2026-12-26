import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { FeedTicker } from "../packages/paxeer-backend/src/nativeFeedMarkets";

async function marketModules() {
  process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL ??= "https://gateway.test";
  return {
    ...(await import("../packages/paxeer-backend/src/hooks/perps/useMarketsStream")),
    ...(await import("../packages/paxeer-backend/src/nativeFeedMarkets")),
    ...(await import("../packages/paxeer-backend/src/hooks/perps/useRealtimePrices")),
    ...(await import("../packages/paxeer-backend/src/nativeMetadata")),
    ...(await import("../packages/paxeer-backend/src/runtime")),
  };
}

function streamRow() {
  return {
    market_id: "1",
    symbol: "BTC",
    symbol_full: "Bitcoin",
    price: 110,
    change_24h: 0.8,
    price_24h: 100,
    volume_24h: 550,
    open_interest: 220,
    funding_8h: null,
    last_funding_rate_hourly: null,
    volume_7d: 1100,
    volume_30d: 2200,
    trades_count: 5,
    last_updated: Date.now(),
    perp_mark_price: 111,
    perp_index_price: 110,
    perp_basis_bps: 90.909,
    perp_funding_rate: null,
    perp_next_funding_ms: Date.now() + 3600000,
    perp_long_short_ratio: null,
    perp_liq_volume_24h: 0,
    perp_oi_contracts: 2,
    perp_oi_usd: 220,
    perp_volume_24h_contracts: 5,
    perp_volume_24h_usd: 550,
  };
}

function tickerRow(updated_at: number | null = Date.now()): FeedTicker {
  return {
    symbol: "PERP_BTC_USDC",
    paxeerSymbol: "BTC",
    mark_price: 110,
    index_price: 109,
    price_24h: 100,
    updated_at,
    open_interest: 218,
    last_funding_rate_hourly: "0.000001",
    last_funding_rate: 0.000001,
    "24h_open": 40,
    "24h_close": 50,
    "24h_high": 60,
    "24h_low": 30,
    "24h_amount": 5,
    "24h_volume": 550,
  };
}

async function streamChangeUsesThePriceAtTheStartOfTheWindow() {
  const { normalizeMarket } = await marketModules();
  const wire = { ...streamRow(), mark_price_24h: 120 };
  for (const change_24h of [0.8, -0.5, null, undefined]) {
    const market = normalizeMarket({ ...wire, change_24h });
    assert.ok(market);
    assert.ok(Math.abs(market.change_24h! + 7.5) < 1e-12);
    assert.equal(market.price_24h, 100);
    assert.equal(market.mark_price_24h, 120);
  }
  for (const invalid of [null, undefined, 0, -1, Infinity, "bad"]) {
    assert.equal(
      normalizeMarket({ ...wire, mark_price_24h: invalid })?.change_24h,
      null,
    );
  }
  for (const invalid of [null, undefined, 0, -1]) {
    const market = normalizeMarket({
      ...wire,
      price_24h: invalid,
      price: invalid,
    });
    assert.ok(market);
    assert.equal(market.price_24h, 0);
    assert.ok(Math.abs(market.change_24h! + 7.5) < 1e-12);
    assert.equal(
      normalizeMarket({ ...wire, perp_mark_price: invalid })?.change_24h,
      null,
    );
  }
  assert.equal(
    normalizeMarket({ ...wire, mark_price_24h: 111 })?.change_24h,
    0,
  );
}

async function streamMetricsUseTheServiceNamesAndUnits() {
  const { normalizeMarket, tickerFromSnapshot } = await marketModules();
  const row = { ...streamRow(), mark_price_24h: 120 };
  const receivedAt = row.last_updated + 86_400_000;
  const market = normalizeMarket(row, receivedAt);
  assert.ok(market);
  assert.equal(market.last_updated, row.last_updated);
  assert.equal(market.price_updated_at, receivedAt);
  assert.equal(market.volume_24h, 550);
  assert.equal(market.amount_24h, 5);
  assert.equal(market.open_interest, 220);
  assert.equal(market.high_24h, null);
  assert.equal(market.low_24h, null);
  const range = normalizeMarket({ ...row, high_24h: 120, low_24h: 98 });
  assert.equal(range?.high_24h, 120);
  assert.equal(range?.low_24h, 98);
  const ticker = tickerFromSnapshot(market);
  assert.equal(ticker.mark_price, 111);
  assert.equal(ticker.index_price, 110);
  assert.equal(normalizeMarket({ ...row, last_price: 109 })?.last_price, 109);
  for (const perp_mark_price of [null, undefined, 0, -1]) {
    const missing = normalizeMarket({ ...row, perp_mark_price });
    assert.ok(missing);
    assert.equal(missing.mark_price, null);
    assert.throws(() => tickerFromSnapshot(missing));
  }
  assert.equal(ticker["24h_open"], 120);
  assert.equal(ticker["24h_amount"], 5);
  assert.equal(ticker["24h_volume"], 550);
  assert.equal(ticker["24h_high"], null);
  assert.equal(ticker["24h_low"], null);
  const absent = normalizeMarket(
    { ...row, price: null, last_updated: null },
    receivedAt,
  );
  assert.ok(absent);
  assert.equal(absent.price, null);
  assert.equal(absent.last_updated, null);
  assert.equal(absent.price_updated_at, receivedAt);
}

async function freshTickersUseTheMarkPriceWindowAndKeepNullMetrics() {
  const { normalizeFeedMarkets, tickersFromWire } = await marketModules();
  const now = Date.now();
  const row = { ...tickerRow(now), mark_price_24h: 100 };
  const [market] = normalizeFeedMarkets([row], now);
  assert.ok(market);
  assert.ok(Math.abs(market.change_24h! - 10) < 1e-12);
  assert.equal(market.price_24h, 100);
  assert.equal(market.price_updated_at, now);
  assert.equal(market.volume_24h, 550);
  assert.equal(market.amount_24h, 5);
  assert.equal(market.open_interest, 218);
  assert.equal(market.last_funding_rate_hourly, 1000000000000n);
  assert.equal(market.funding_8h, 8000000000000n);
  const explicit = { ...row, mark_price_24h: 125 };
  assert.equal(tickersFromWire([explicit]).BTC["24h_open"], 125);
  assert.equal(
    tickersFromWire([{ ...row, mark_price_24h: null }]).BTC["24h_open"],
    null,
  );
  const tickers = tickersFromWire([row]);
  assert.equal(tickers.BTC["24h_open"], 100);
  assert.equal(tickers.BTC.index_price, 109);
  assert.equal(tickers.BTC["24h_high"], 60);
  const [absent] = normalizeFeedMarkets(
    [
      {
        ...row,
        mark_price_24h: null,
        price_24h: null,
        index_price: null,
        open_interest: null,
        last_funding_rate: null,
        last_funding_rate_hourly: null,
        "24h_open": null,
        "24h_close": null,
        "24h_high": null,
        "24h_low": null,
      },
    ],
    now,
  );
  assert.ok(absent);
  assert.equal(absent.change_24h, null);
  assert.equal(absent.price_24h, 0);
  assert.equal(absent.index_price, null);
  assert.equal(absent.open_interest, 0);
  assert.equal(absent.high_24h, null);
  assert.equal(absent.low_24h, null);
  assert.equal(absent.funding_8h, null);
}

async function tickerReceiptIsIndependentOfWireTime() {
  const { normalizeFeedMarkets, tickersFromWire } = await marketModules();
  const now = Date.now();
  for (const updated_at of [now - 30001, now + 60000, null, undefined]) {
    const row = tickerRow(updated_at ?? null);
    if (updated_at === undefined) Reflect.deleteProperty(row, "updated_at");
    const [market] = normalizeFeedMarkets([row], now);
    assert.equal(market.price_updated_at, now);
    assert.equal(market.last_updated, updated_at ?? null);
    assert.equal(tickersFromWire([row]).BTC.mark_price, row.mark_price);
  }
  for (const mark_price of [null, 0, -1, NaN, Infinity]) {
    const row = { ...tickerRow(), mark_price };
    assert.deepEqual(normalizeFeedMarkets([row], now), []);
    assert.deepEqual(tickersFromWire([row]), {});
  }
}

async function workspaceRowsPreserveThePriceWindowAndNotionalUnits() {
  const {
    normalizeFeedMarkets,
    nativeMarketRows,
    updateNativeSnapshot,
    getNativeSnapshot,
  } = await marketModules();
  const previous = getNativeSnapshot().markets;
  try {
    updateNativeSnapshot({
      markets: normalizeFeedMarkets([{ ...tickerRow(), mark_price_24h: 100 }]),
    });
    const row = nativeMarketRows().find(
      (market) => market.symbol === "PERP_BTC_USDC",
    );
    assert.ok(row);
    assert.equal(row["24h_open"], 100);
    assert.equal(row["24h_volume"], 5);
    assert.equal(row["24h_amount"], 550);
    assert.equal(row.open_interest * row.index_price, 218);
    assert.equal(
      row.timestamp,
      getNativeSnapshot().markets[0].price_updated_at,
    );
    updateNativeSnapshot({
      markets: normalizeFeedMarkets([
        { ...tickerRow(), price_24h: null, "24h_volume": 0 },
      ]),
    });
    assert.equal(
      nativeMarketRows().find((market) => market.symbol === row.symbol)?.[
        "24h_amount"
      ],
      0,
    );
    assert.equal(
      nativeMarketRows().find((market) => market.symbol === row.symbol)?.[
        "24h_open"
      ],
      undefined,
    );
  } finally {
    updateNativeSnapshot({ markets: previous });
  }
}

function serviceFieldListsCarryThePriceWindowAndTickerTime() {
  const records = readFileSync(
    new URL(
      "../../../services/platform/perps-data/internal/records/records.go",
      import.meta.url,
    ),
    "utf8",
  );
  const rest = readFileSync(
    new URL(
      "../../../services/platform/perps-data/internal/rest/venue.go",
      import.meta.url,
    ),
    "utf8",
  );
  const feeds = readFileSync(
    new URL(
      "../../../services/platform/perps-data/internal/feeds/topics.go",
      import.meta.url,
    ),
    "utf8",
  );
  function fields(source: string, name: string) {
    const body = source.match(
      new RegExp(`type ${name} struct \\{([\\s\\S]*?)\\n\\}`),
    )?.[1];
    assert.ok(body, name);
    return new Set(
      [...body.matchAll(/json:"([^"]+)"/g)].map((match) => match[1]),
    );
  }
  const marketFields = fields(records, "MarketRecord");
  for (const key of Object.keys(streamRow()))
    assert.ok(marketFields.has(key), key);
  assert.ok(marketFields.has("price_24h"));
  assert.ok(marketFields.has("last_updated"));
  if (marketFields.has("mark_price_24h")) {
    assert.match(
      feeds,
      /window := prices\[r\.MarketID\]\s+r\.Price24h = window\.Price\s+r\.MarkPrice24h = window\.Mark24h\(\)/,
    );
  } else {
    assert.match(feeds, /r\.Price24h = prices\[r\.MarketID\]\.Price/);
  }
  for (const name of ["venueTicker", "venueTickerEntry"]) {
    const tickerFields = fields(rest, name);
    assert.ok(tickerFields.has("price_24h"));
    if (marketFields.has("mark_price_24h"))
      assert.ok(tickerFields.has("mark_price_24h"));
    assert.ok(tickerFields.has("updated_at"));
    if (name === "venueTickerEntry") {
      for (const key of Object.keys(tickerRow()))
        assert.ok(tickerFields.has(key), key);
    }
  }
  if (marketFields.has("mark_price_24h")) {
    assert.match(
      rest,
      /window := prices\[market\]\s+entry\.Price24h = window\.MarkPrice\s+entry\.MarkPrice24h = window\.Mark24h\(\)/,
    );
  } else {
    assert.match(rest, /entry\.Price24h = prices\[market\]\.MarkPrice/);
  }
  assert.match(rest, /entry\.UpdatedAt = &ms/);
  assert.match(rest, /ms := at\.Time\.UnixMilli\(\)/);
}

test(streamChangeUsesThePriceAtTheStartOfTheWindow);
test(streamMetricsUseTheServiceNamesAndUnits);
test(freshTickersUseTheMarkPriceWindowAndKeepNullMetrics);
test(tickerReceiptIsIndependentOfWireTime);
test(workspaceRowsPreserveThePriceWindowAndNotionalUnits);
test(serviceFieldListsCarryThePriceWindowAndTickerTime);

test("a ticker without a prior mark has no change even with a day price", async () => {
  const { normalizeFeedMarkets, receiveFeedMarkets } = await marketModules();
  const ticker = tickerRow();
  for (const row of [ticker, { ...ticker, mark_price_24h: null }]) {
    assert.equal(normalizeFeedMarkets([row])[0].change_24h, null);
    assert.equal(receiveFeedMarkets([row])[0].change_24h, null);
  }
});

test("a market day price and wire change cannot substitute for a prior mark", async () => {
  const { normalizeMarket } = await marketModules();
  assert.equal(normalizeMarket(streamRow())?.change_24h, null);
});

test("both feeds use the prior mark when the day price disagrees", async () => {
  const { normalizeMarket, normalizeFeedMarkets } = await marketModules();
  const [ticker] = normalizeFeedMarkets([
    { ...tickerRow(), mark_price_24h: 125 },
  ]);
  const market = normalizeMarket({ ...streamRow(), mark_price_24h: 125 });
  assert.ok(Math.abs(ticker.change_24h! + 12) < 1e-12);
  assert.ok(Math.abs(market!.change_24h! + 11.2) < 1e-12);
});

test("trailing day excludes older and future candles and rejects incomplete history", async () => {
  const { dailyPriceRange } =
    await import("../packages/paxeer-backend/src/core/perps/priceWindow");
  const bars = {
    s: "ok",
    t: [0, 60, 86340, 86400, 86460],
    h: [999, 80, 100, 93, 400],
    l: [1, 70, 90, 89, 5],
  };
  assert.deepEqual(dailyPriceRange(bars, 86400000), { high: 100, low: 70 });
  assert.equal(dailyPriceRange(bars, 172860000), undefined);
  assert.equal(dailyPriceRange({ ...bars, l: [0] }, 86400000), undefined);
  assert.equal(
    dailyPriceRange({ ...bars, t: [900, 960, 1020, 1080, 1140] }, 86400000),
    undefined,
  );
  assert.equal(dailyPriceRange({ s: "no_data" }, 86400000), undefined);
});

test("day range excludes older bars and rejects short or malformed history", async () => {
  const { dailyPriceRange } =
    await import("../packages/paxeer-backend/src/core/perps/priceWindow");
  const bars = {
    s: "ok",
    t: [0, 60, 120, 86400],
    h: [500, 105, 115, 110],
    l: [1, 95, 98, 97],
  };
  assert.deepEqual(dailyPriceRange(bars, 86400000), { high: 115, low: 95 });
  assert.equal(dailyPriceRange({ ...bars, s: "no_data" }, 86400000), undefined);
  assert.equal(dailyPriceRange({ ...bars, h: [10] }, 86400000), undefined);
  assert.equal(
    dailyPriceRange({ ...bars, l: [1, 0, 1, 2] }, 86400000),
    undefined,
  );
  assert.equal(
    dailyPriceRange({ ...bars, t: [0, 60, 120, 86040] }, 86400000),
    undefined,
  );
  assert.equal(dailyPriceRange(bars, 86580000), undefined);
});
test("position risk and last trade stay separate from the index", async () => {
  const {
    normalizeMarket,
    updateNativeSnapshot,
    getNativeSnapshot,
    nativeMarketRows,
  } = await marketModules();
  const { nativePositionRows } =
    await import("../packages/paxeer-backend/src/nativeClient");
  const { liqPrice } = await import("../packages/perp/src/positions/liqPrice");
  const previous = getNativeSnapshot();
  const units = (n: number) => String(BigInt(n) * 10n ** 18n);
  try {
    const market = normalizeMarket({ ...streamRow(), last_price: 109 });
    assert.ok(market);
    updateNativeSnapshot({ markets: [market] });
    const ticker = nativeMarketRows().find(
      (row) => row.symbol === "PERP_BTC_USDC",
    );
    assert.ok(ticker);
    assert.equal(ticker.mark_price, 111);
    assert.equal(ticker.index_price, 110);
    assert.equal(ticker.last_price, 109);
    updateNativeSnapshot({
      positions: [
        {
          marketId: ticker.marketId,
          positionId: "1",
          isLong: true,
          sizeUsd: units(200),
          entryPrice: units(100),
          collateralUsd: units(20),
          leverage: units(10),
          openedAt: null,
        },
      ],
    });
    const [position] = nativePositionRows();
    assert.equal(position.mark_price, 111);
    assert.equal(position.notional, 222);
    assert.equal(position.unrealized_pnl, 22);
    assert.equal(position.unrealized_pnl_index, 20);
    const estimate = (markPrice: number) =>
      liqPrice({
        symbol: position.symbol!,
        markPrice,
        positionQty: position.position_qty,
        totalCollateral: 20,
        positions: [],
        MMR: 0.05,
        baseMMR: 0.05,
        baseIMR: 0.1,
        IMRFactor: 0,
        costPosition: position.cost_position,
      });
    assert.equal(estimate(position.mark_price), estimate(111));
    assert.notEqual(estimate(position.mark_price), estimate(110));
  } finally {
    updateNativeSnapshot(previous);
  }
});
