export interface MarketPriceStatus {
  price_time: number | null;
  price_stale: boolean | null;
  price_max_age_ms: number | null;
}

export const unknownPriceStatus: MarketPriceStatus = {
  price_time: null,
  price_stale: null,
  price_max_age_ms: null,
};

// Reject seconds, microseconds and impossible dates without using the client clock.
function isPriceTime(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1_000_000_000_000 &&
    value < 10_000_000_000_000
  );
}

export function servicePriceStatus(
  row: Partial<MarketPriceStatus>,
): MarketPriceStatus | null {
  if (typeof row.price_stale !== "boolean") return null;
  const maxAge = row.price_max_age_ms;
  return {
    price_stale: row.price_stale,
    price_time: isPriceTime(row.price_time) ? row.price_time : null,
    price_max_age_ms:
      typeof maxAge === "number" && Number.isSafeInteger(maxAge) && maxAge >= 0
        ? maxAge
        : null,
  };
}

/** Only public market summaries carry the price time in last_updated. */
export function inferMarketPriceStatus(
  rows: unknown,
): Map<string, MarketPriceStatus> {
  const result = new Map<string, MarketPriceStatus>();
  if (!Array.isArray(rows) || rows.length < 3) return result;

  let newest = 0;
  for (const row of rows) {
    if (
      typeof row?.symbol !== "string" ||
      !/^[A-Z0-9]+$/.test(row.symbol) ||
      result.has(row.symbol) ||
      !isPriceTime(row.last_updated)
    )
      return new Map();
    newest = Math.max(newest, row.last_updated);
    result.set(row.symbol, {
      ...unknownPriceStatus,
      price_time: row.last_updated,
    });
  }
  for (const row of rows) {
    result.set(
      row.symbol,
      servicePriceStatus(row) ?? {
        price_time: row.last_updated,
        price_stale: newest - row.last_updated >= 60_000,
        price_max_age_ms: null,
      },
    );
  }
  return result;
}
