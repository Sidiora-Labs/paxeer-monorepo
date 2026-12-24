import type { FeedMarket } from "@paxeer-network/paxeer-backend/nativeFeedMarkets";

export type EarlyMarketQuote = FeedMarket & { requestedSymbol: string };

export function symbolFromLocation(href: string): string {
  try {
    const value = new URL(href).searchParams.get("symbol");
    return /^PERP_[A-Z0-9]+_USDC$/i.test(value ?? "")
      ? value!.toUpperCase()
      : "PERP_ETH_USDC";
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
