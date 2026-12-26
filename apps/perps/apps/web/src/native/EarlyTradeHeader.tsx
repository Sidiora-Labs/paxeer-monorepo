import { MarketPrice } from "@paxeer-network/ui/marketPause";
import { useEffect, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { preconnectMarketsStream } from "@paxeer-network/paxeer-backend/hooks/perps/useMarketsStream";
import { toNativeSymbol } from "@paxeer-network/paxeer-backend/nativeMetadata";
import { fundingRateDisplay } from "@paxeer-network/hooks";
import {
  loadEarlyMarket,
  symbolFromLocation,
  type EarlyMarketQuote,
} from "./earlyMarketBootstrap";

function display(
  value: number | null | undefined,
  decimals = 2,
  suffix = "",
): string {
  return typeof value === "number" && Number.isFinite(value)
    ? `${value.toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}${suffix}`
    : "--";
}

function fundingDisplay(value: bigint | null | undefined): string {
  if (typeof value !== "bigint") return "--";
  return (
    fundingRateDisplay({ last_funding_rate_hourly: value }, Date.now())
      .est_funding_rate ?? "--"
  );
}

function changeDisplay(quote: EarlyMarketQuote): string {
  const mark = quote.mark_price;
  const previous = quote.price_24h;
  const absolute =
    typeof mark === "number" &&
    typeof previous === "number" &&
    Number.isFinite(mark) &&
    Number.isFinite(previous)
      ? mark - previous
      : undefined;
  const decimals = quoteDecimals(mark);
  if (absolute == null || !Number.isFinite(absolute))
    return display(quote.change_24h, 2, "%");
  return `${display(absolute, decimals)} / ${display(quote.change_24h, 2, "%")}`;
}

function quoteDecimals(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
    return 2;
  return value >= 1 ? 2 : value >= 0.01 ? 4 : 6;
}

const fields = [
  ["markets.column.24hChange", changeDisplay],
  [
    "markets.symbolInfoBar.Mark",
    (quote: EarlyMarketQuote) =>
      display(quote.mark_price, quoteDecimals(quote.mark_price)),
  ],
  [
    "markets.symbolInfoBar.Index",
    (quote: EarlyMarketQuote) =>
      display(quote.index_price, quoteDecimals(quote.mark_price)),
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
    preconnectMarketsStream();
    let active = true;
    let requestId = 0;
    const refresh = () => {
      const requestedSymbol = symbolFromLocation(window.location.href);
      setSymbol(toNativeSymbol(requestedSymbol));
      setQuote(undefined);
      const currentRequest = ++requestId;
      void loadEarlyMarket(requestedSymbol).then((next) => {
        if (active && currentRequest === requestId) setQuote(next);
      });
    };
    refresh();
    window.addEventListener("popstate", refresh);
    return () => {
      active = false;
      window.removeEventListener("popstate", refresh);
    };
  }, []);

  return (
    <header
      aria-label="Trade header"
      className="oui-flex oui-h-[108px] oui-w-full oui-flex-col oui-items-stretch oui-gap-2 oui-overflow-hidden oui-border-b oui-border-line-8 oui-bg-base-10 oui-px-4 oui-font-semibold md:oui-h-14 md:oui-flex-row md:oui-items-center md:oui-gap-6"
    >
      <strong className="oui-shrink-0 oui-text-base">{symbol}</strong>
      <div className="oui-flex oui-min-w-0 oui-flex-1 oui-items-center oui-gap-6 oui-overflow-hidden">
        <MarketPrice symbol={symbol}>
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
        </MarketPrice>
      </div>
    </header>
  );
}
