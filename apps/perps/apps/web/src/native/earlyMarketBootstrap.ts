import type { FeedMarket } from "@paxeer-network/paxeer-backend/nativeFeedMarkets";

export type EarlyMarketQuote = FeedMarket & { requestedSymbol: string };

export function requestedMarket(value?: string | string[]): string {
  const match =
    typeof value === "string" &&
    /^(?:PERP_)?([A-Z0-9]+)(?:_USDC)?$/i.exec(value);
  return match ? `PERP_${match[1].toUpperCase()}_USDC` : "PERP_ETH_USDC";
}

export function symbolFromLocation(href: string): string {
  try {
    const values = new URL(href).searchParams.getAll("symbol");
    return requestedMarket(values.length === 1 ? values[0] : undefined);
  } catch {
    return "PERP_ETH_USDC";
  }
}

export function selectEarlyMarket(
  rows: readonly FeedMarket[],
  requestedSymbol: string,
): EarlyMarketQuote | undefined {
  const symbol = requestedSymbol.toUpperCase();
  const row = rows.find(
    (item) =>
      item.symbol_full.toUpperCase() === symbol ||
      `PERP_${item.symbol.toUpperCase()}_USDC` === symbol,
  );
  return row ? { ...row, requestedSymbol: symbol } : undefined;
}

export async function loadEarlyMarket(
  requestedSymbol: string,
): Promise<EarlyMarketQuote | undefined> {
  try {
    const { readAuthenticatedFeedMarkets } =
      await import("@paxeer-network/paxeer-backend/nativeFeedMarkets");
    return selectEarlyMarket(
      await readAuthenticatedFeedMarkets(),
      requestedSymbol,
    );
  } catch {
    return undefined;
  }
}
