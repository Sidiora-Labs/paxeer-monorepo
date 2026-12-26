import { MarketPrice } from "@paxeer-network/ui/marketPause";
import React from "react";
import { cn, Flex, Text, TokenIcon, Divider } from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { SymbolDisplay } from "../symbolDisplay";

export interface MarketItemProps {
  symbol: string;
  tickerData: {
    mark_price: number;
    change: number;
    quote_dp: number;
    quote_tick: number;
  };
  isActive: boolean;
  onSymbolClick: (symbol: string) => void;
}

const MarketItemComponent: React.FC<MarketItemProps> = (props) => {
  const { symbol, tickerData, isActive, onSymbolClick } = props;

  const handleClick = React.useCallback(() => {
    onSymbolClick(symbol);
  }, [symbol, onSymbolClick]);

  return (
    <Flex
      direction="row"
      className={cn(
        "oui-me-3 oui-h-5 oui-shrink-0 oui-cursor-pointer oui-items-center oui-rounded",
        "oui-transition-all oui-duration-200",
      )}
      onClick={handleClick}
    >
      {/* Symbol */}
      <Flex gapX={1} itemAlign="center" className="oui-me-2">
        <TokenIcon symbol={symbol} className="oui-size-5" />
        <SymbolDisplay
          formatString="base"
          size="2xs"
          className="oui-text-base-contrast-80"
        >
          {symbol}
        </SymbolDisplay>
      </Flex>

      {/* Price */}
      <Flex gapX={1} className="oui-me-2">
        <MarketPrice symbol={symbol} compact>
          <Text.numeral
            dp={tickerData.quote_dp ?? 2}
            tick={tickerData.quote_tick}
            size="xs"
            className="oui-text-base-contrast-80"
          >
            {tickerData.mark_price}
          </Text.numeral>
        </MarketPrice>
      </Flex>

      {/* Change */}
      <Flex gapX={1} className="oui-me-3">
        <Text.numeral
          rule="percentages"
          coloring
          rm={Decimal.ROUND_DOWN}
          showIdentifier
          size="xs"
        >
          {tickerData.change}
        </Text.numeral>
      </Flex>

      {/* Divider */}
      <Divider direction="vertical" className="oui-h-5 oui-border-line" />
    </Flex>
  );
};

// Memoize the component to prevent unnecessary re-renders
export const MarketItem = React.memo<MarketItemProps>(
  MarketItemComponent,
  (prevProps, nextProps) => {
    return (
      prevProps.symbol === nextProps.symbol &&
      prevProps.isActive === nextProps.isActive &&
      prevProps.tickerData.mark_price === nextProps.tickerData.mark_price &&
      prevProps.tickerData.change === nextProps.tickerData.change &&
      prevProps.tickerData.quote_dp === nextProps.tickerData.quote_dp &&
      prevProps.tickerData.quote_tick === nextProps.tickerData.quote_tick &&
      prevProps.onSymbolClick === nextProps.onSymbolClick
    );
  },
);

MarketItem.displayName = "MarketItem";
