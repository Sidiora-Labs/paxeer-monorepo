import { useEffect, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { preconnectMarketsStream } from "@paxeer-network/paxeer-backend/hooks/perps/useMarketsStream";
import {
  loadEarlyMarket,
  symbolFromLocation,
  type EarlyMarketQuote,
} from "./earlyMarketBootstrap";

function display(value: number | null | undefined, suffix = ""): string {
  return typeof value === "number" && Number.isFinite(value)
    ? `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}${suffix}`
    : "--";
}

function fundingDisplay(value: bigint | null | undefined): string {
  return typeof value === "bigint"
    ? `${(Number(value) / 1e16).toFixed(4)}%`
    : "--";
}

const fields = [
  [
    "markets.column.24hChange",
    (quote: EarlyMarketQuote) => display(quote.change_24h, "%"),
  ],
  [
    "markets.symbolInfoBar.Mark",
    (quote: EarlyMarketQuote) => display(quote.mark_price),
  ],
  [
    "markets.symbolInfoBar.Index",
    (quote: EarlyMarketQuote) => display(quote.index_price),
  ],
  [
    "markets.symbolInfoBar.predFundingRate",
    (quote: EarlyMarketQuote) => fundingDisplay(quote.last_funding_rate_hourly),
  ],
] as const;

export function EarlyTradeHeader() {
  const { t } = useTranslation();
  const [symbol, setSymbol] = useState("PERP_ETH_USDC");
  const [quote, setQuote] = useState<EarlyMarketQuote>();

  useEffect(() => {
    const requestedSymbol = symbolFromLocation(window.location.href);
    setSymbol(requestedSymbol);
    preconnectMarketsStream();
    let active = true;
    void loadEarlyMarket(requestedSymbol).then((next) => {
      if (active) setQuote(next);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <header
      aria-label="Trade header"
      className="oui-flex oui-min-h-14 oui-w-full oui-items-center oui-gap-6 oui-overflow-hidden oui-border-b oui-border-line-8 oui-bg-base-10 oui-px-4 oui-font-semibold"
    >
      <strong className="oui-shrink-0 oui-text-base">{symbol}</strong>
      <div className="oui-flex oui-min-w-0 oui-flex-1 oui-items-center oui-gap-6 oui-overflow-hidden">
        {fields.map(([label, render]) => (
          <div key={label} className="oui-min-w-20 oui-shrink-0">
            <div className="oui-text-xs oui-text-base-contrast-54">
              {t(label)}
            </div>
            <div className="oui-data-value oui-num oui-text-sm">
              {quote ? render(quote) : "--"}
            </div>
          </div>
        ))}
      </div>
    </header>
  );
}
