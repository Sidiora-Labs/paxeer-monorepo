import Decimal from "./decimal";

export type OrderBookSpread =
  | number
  | "noSellers"
  | "noBuyers"
  | "noOrders"
  | null;

type Levels = readonly (readonly number[])[];

// Display asks run high to low, bids high to low. Only all-NaN rows are
// padding. A bad price on a populated level must not expose a deeper quote.
function bestPrice(rows: Levels, step: 1 | -1): number | undefined {
  for (
    let i = step === 1 ? 0 : rows.length - 1;
    i >= 0 && i < rows.length;
    i += step
  ) {
    const row = rows[i];
    if (row?.length && row.every(Number.isNaN)) continue;
    const price = row?.[0];
    return Number.isFinite(price) && price > 0 ? price : NaN;
  }
}

/** Percent for a quoted spread, a missing-side label, or null for an invalid book. */
export function getOrderBookSpread(
  asks: Levels,
  bids: Levels,
  raw?: { asks: Levels; bids: Levels },
): OrderBookSpread {
  // Grouping by depth can move or discard a crossed/locked best ask.
  // Raw levels on both sides arrive best first.
  if (raw) {
    const ask = bestPrice(raw.asks, 1);
    const bid = bestPrice(raw.bids, 1);
    if (Number.isNaN(ask) || Number.isNaN(bid)) return null;
    if (ask !== undefined && bid !== undefined && ask <= bid) {
      return ask === bid ? 0 : null;
    }
  }

  const ask = bestPrice(asks, -1);
  const bid = bestPrice(bids, 1);
  if (Number.isNaN(ask) || Number.isNaN(bid)) return null;
  if (ask === undefined) return bid === undefined ? "noOrders" : "noSellers";
  if (bid === undefined) return "noBuyers";
  if (ask < bid) return null;
  if (ask === bid) return 0;

  const ask1 = new Decimal(ask);
  const bid1 = new Decimal(bid);
  const mid = ask1.add(bid1).div(2);
  return ask1
    .sub(bid1)
    .div(mid)
    .mul(1_000_000)
    .add(0.1)
    .toDecimalPlaces(0, Decimal.ROUND_CEIL)
    .div(10_000)
    .toNumber();
}

/** Standalone book views may omit the stream's spread. Preserve an explicit dash. */
export function resolveOrderBookSpread(props: {
  spread?: OrderBookSpread;
  isLoading?: boolean;
  asks: Levels;
  bids: Levels;
}): OrderBookSpread {
  if (props.isLoading) return null;
  return props.spread === undefined
    ? getOrderBookSpread(props.asks, props.bids)
    : props.spread;
}
