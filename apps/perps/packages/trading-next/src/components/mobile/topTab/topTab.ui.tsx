import React from "react";
import { Box, cn } from "@paxeer-network/ui";
import { useTradingPageContext } from "../../../provider/tradingPageContext";
import { TopTabState } from "./topTab.script";

import { TradingviewWidget } from "../tradingview/tradingview.widget";

import { TradeDataWidget } from "../tradeData";

/**
 * Phone market block under the price: the stats strip, then the chart at full
 * width. Trades moved into the one tabbed panel under the chart.
 */
export const TopTab: React.FC<TopTabState & { className?: string }> = (
  props,
) => {
  const { tradingViewConfig } = useTradingPageContext();

  return (
    <Box
      className={cn(
        "oui-trading-topTab oui-w-full oui-border-b oui-border-line",
        props.className,
      )}
    >
      <Box px={4} py={2}>
        <React.Suspense fallback={null}>
          <TradeDataWidget symbol={props.symbol} />
        </React.Suspense>
      </Box>
      <React.Suspense fallback={null}>
        <TradingviewWidget
          symbol={props.symbol}
          tradingViewConfig={tradingViewConfig}
        />
      </React.Suspense>
    </Box>
  );
};
