import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "@paxeer-network/i18n";
import { formatWindowChange } from "@paxeer-network/paxeer-backend/core/perps/priceWindow";
import {
  loadEarlyMarket,
  requestedMarket,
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
  const { fundingRateDisplay } =
    require("../../../../packages/hooks/src/paxeer-network/fundingRateDisplay") as typeof import("../../../../packages/hooks/src/paxeer-network/fundingRateDisplay");
  return (
    fundingRateDisplay({ last_funding_rate_hourly: value }, Date.now())
      .est_funding_rate ?? "--"
  );
}

function changeDisplay(quote: EarlyMarketQuote): string {
  const mark = quote.mark_price;
  const previous = quote.mark_price_24h;
  if (mark == null || previous == null || quote.change_24h == null) return "--";
  return formatWindowChange(mark - previous, quote.change_24h);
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

export function EarlyTradeHeader({
  initialSymbol,
}: {
  initialSymbol?: string | string[];
}) {
  const [market, setMarket] = useState(() => requestedMarket(initialSymbol));
  const symbol = market.split("_")[1];
  const [quote, setQuote] = useState<EarlyMarketQuote>();

  useEffect(() => {
    const { preconnectMarketsStream } =
      require("@paxeer-network/paxeer-backend/hooks/perps/useMarketsStream") as typeof import("@paxeer-network/paxeer-backend/hooks/perps/useMarketsStream");
    preconnectMarketsStream();
    let active = true;
    let requestId = 0;
    const refresh = () => {
      const requestedSymbol = symbolFromLocation(window.location.href);
      setMarket(requestedSymbol);
      setQuote(undefined);
      const currentRequest = ++requestId;
      void loadEarlyMarket(requestedSymbol).then((next) => {
        if (active && currentRequest === requestId && next) {
          // Commit the matching pair before the workspace can replace the frame.
          flushSync(() => {
            setMarket(requestedSymbol);
            setQuote(next);
          });
        }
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
      className="frame-market oui-flex oui-w-full oui-flex-col oui-overflow-hidden oui-px-4 oui-font-semibold xl:oui-flex-row xl:oui-items-center xl:oui-gap-6 xl:oui-px-1 4xl:oui-gap-8"
    >
      {/* Reserve the token and gap, plus the desktop favorite and badge spacing. */}
      <strong className="oui-ml-8 oui-shrink-0 oui-self-center oui-justify-self-start oui-text-base oui-font-semibold xl:oui-mb-0.5 xl:oui-ml-12">
        {symbol}
      </strong>
      {quote ? <LiveQuotes symbol={symbol} quote={quote} /> : <Fields />}
    </header>
  );
}

// The market stream reads the configured gateway at import time. Keep it out
// of the server render and subscribe only once a matching quote is available.
function LiveQuotes({
  symbol,
  quote,
}: {
  symbol: string;
  quote: EarlyMarketQuote;
}) {
  const { MarketPrice } =
    require("@paxeer-network/ui/marketPause") as typeof import("@paxeer-network/ui/marketPause");
  const { useMarkOpen, withMarkOpen } =
    require("@paxeer-network/paxeer-backend/hooks/perps/useMarketsStream") as typeof import("@paxeer-network/paxeer-backend/hooks/perps/useMarketsStream");
  const open = useMarkOpen(quote.symbol);
  return (
    <MarketPrice symbol={symbol}>
      <Fields current={withMarkOpen(quote, open)} />
    </MarketPrice>
  );
}

function Fields({ current }: { current?: EarlyMarketQuote }) {
  const { t } = useTranslation();
  return (
    <>
      {fields.map(([label, render]) => (
        <div key={label} className="frame-quote oui-shrink-0">
          <div className="oui-text-xs oui-text-base-contrast-54">
            {t(label)}
          </div>
          <div className="oui-data-value oui-num oui-text-sm">
            {current ? render(current) : "--"}
          </div>
        </div>
      ))}
    </>
  );
}
