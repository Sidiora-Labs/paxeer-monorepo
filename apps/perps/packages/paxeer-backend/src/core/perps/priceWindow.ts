import Decimal from "decimal.js";

export function priceWindowChange(
  price: number | null | undefined,
  price24h: number | null | undefined,
): number | null {
  if (
    price == null ||
    price24h == null ||
    !Number.isFinite(price) ||
    !Number.isFinite(price24h) ||
    price <= 0 ||
    price24h <= 0
  )
    return null;
  return (price / price24h - 1) * 100;
}

// Market percentages are displayed with two places, truncated toward zero.
// Give every view a neutral sign when those two places are both zero.
export function changeFraction(percent: number | null): number | undefined {
  if (percent === null) return undefined;
  return Math.abs(percent) < 0.01 ? 0 : percent / 100;
}

// Match the loaded header's two-place, toward-zero numeral formatting.
export function formatWindowChange(absolute: number, percent: number): string {
  const amount = new Decimal(absolute).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const rate = new Decimal(changeFraction(percent) ?? 0).mul(100);
  return `${amount.toFixed(2)} / ${rate.toFixed(2, Decimal.ROUND_DOWN)}%`;
}

type TickerRow = {
  symbol: string;
  "24h_open"?: number | null;
  "24h_close"?: number | null;
  "24h_high"?: number | null;
  "24h_low"?: number | null;
  "24h_volume"?: number | null;
  "24h_amount"?: number | null;
};

type Ticker = {
  symbol: string;
  open: number | null | undefined;
  close: number | null | undefined;
  high: number | null | undefined;
  low: number | null | undefined;
  volume: number | null | undefined;
  amount: number | null | undefined;
};

export function tickerOfRow(row: TickerRow): Ticker {
  return {
    symbol: row.symbol,
    open: row["24h_open"],
    close: row["24h_close"],
    high: row["24h_high"],
    low: row["24h_low"],
    volume: row["24h_volume"],
    amount: row["24h_amount"],
  };
}

type TickerInfoFields = {
  "24h_open"?: unknown;
  "24h_close"?: unknown;
  "24h_high"?: unknown;
  "24h_low"?: unknown;
  "24h_volumn"?: unknown;
  "24h_volume"?: unknown;
  "24h_amount"?: unknown;
};

export function infoFieldsOfTicker(ticker: unknown): TickerInfoFields {
  const fields: TickerInfoFields = {};
  if (ticker === null || typeof ticker !== "object") return fields;

  if ("open" in ticker && ticker.open !== undefined)
    fields["24h_open"] = ticker.open;
  if ("close" in ticker && ticker.close !== undefined)
    fields["24h_close"] = ticker.close;
  if ("high" in ticker && ticker.high !== undefined)
    fields["24h_high"] = ticker.high;
  if ("low" in ticker && ticker.low !== undefined)
    fields["24h_low"] = ticker.low;
  if ("volume" in ticker && ticker.volume !== undefined) {
    fields["24h_volumn"] = ticker.volume;
    fields["24h_volume"] = ticker.volume;
  }
  if ("amount" in ticker && ticker.amount !== undefined)
    fields["24h_amount"] = ticker.amount;

  return fields;
}

// The history endpoint may return older candles to satisfy countback.
// Only include minute bars in the trailing day, never a partial short page.
export function dailyPriceRange(
  history: { s?: string; t?: number[]; h?: number[]; l?: number[] },
  now: number,
) {
  const { s, t, h, l } = history;
  if (
    s !== "ok" ||
    !t?.length ||
    h?.length !== t.length ||
    l?.length !== t.length
  )
    return;
  const end = Math.floor(now / 60000) * 60;
  const start = end - 86400;
  let first = Infinity;
  let last = -Infinity;
  let high = 0;
  let low = Infinity;
  for (let i = 0; i < t.length; i++) {
    if (!Number.isSafeInteger(t[i]) || (i && t[i] <= t[i - 1])) return;
    if (t[i] <= start || t[i] > end) continue;
    if (
      !Number.isFinite(h[i]) ||
      !Number.isFinite(l[i]) ||
      l[i] <= 0 ||
      h[i] < l[i]
    )
      return;
    first = Math.min(first, t[i]);
    last = t[i];
    high = Math.max(high, h[i]);
    low = Math.min(low, l[i]);
  }
  if (first > start + 60 || last < end - 120) return;
  return { high, low };
}
