import { MarketPrice } from "@paxeer-network/ui/marketPause";
import { FC, ReactNode } from "react";
import { Flex, Text, cn, Badge, TokenIcon } from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { TriangleDownIcon } from "../../icons";
import { MarketsProviderProps } from "../marketsProvider";
import { SymbolBadge } from "../symbolBadge";
import { SymbolDisplay } from "../symbolDisplay";
import { RwaTooltip } from "../symbolInfoBarFull/rwaTooltip";
import { UseSymbolInfoBarScriptReturn } from "./symbolInfoBar.script";

export type Layout = "left" | "right";

export type SymbolInfoBarProps = Pick<MarketsProviderProps, "onSymbolChange"> &
  UseSymbolInfoBarScriptReturn & {
    className?: string;
    trailing?: ReactNode;
    onSymbol?: () => void;
  };

/**
 * Phone market bar: a 52 header row (pair mark, symbol and chevron opening the
 * markets sheet; the account block at the right), then a 56 price block with
 * the mark price and its 24h change. Flat on the page colour.
 */
export const SymbolInfoBar: FC<SymbolInfoBarProps> = (props) => {
  const {
    symbol,
    data,
    leverage,
    quoteDp,
    quoteTick,
    onSymbol,
    isRwa,
    open,
    closeTimeInterval,
    openTimeInterval,
  } = props;

  const symbolView = (
    <Flex
      itemAlign="center"
      className="oui-h-full oui-min-w-0 oui-cursor-pointer oui-gap-x-2"
      onClick={onSymbol}
    >
      <TokenIcon symbol={symbol} size="sm" />
      <SymbolDisplay
        formatString="base"
        size="base"
        className="oui-text-base oui-font-semibold oui-text-base-contrast [&_span]:oui-text-base"
        showBadge={false}
      >
        {symbol}
      </SymbolDisplay>
      <TriangleDownIcon className="oui-size-3 oui-shrink-0 oui-text-base-contrast-54" />
    </Flex>
  );

  const header = (
    <Flex
      itemAlign="center"
      justify="between"
      className="oui-h-13 oui-gap-x-3 oui-px-4"
    >
      <Flex itemAlign="center" className="oui-h-full oui-min-w-0 oui-gap-x-2">
        {symbolView}
        <Badge size="xs" color="primary">
          {leverage}x
        </Badge>
        <SymbolBadge symbol={symbol} />
        <RwaTooltip
          isRwa={isRwa}
          open={open}
          closeTimeInterval={closeTimeInterval}
          openTimeInterval={openTimeInterval}
        />
      </Flex>
      {props.trailing ? (
        <div className="oui-shrink-0 oui-text-2xs">{props.trailing}</div>
      ) : null}
    </Flex>
  );

  const priceBlock = (
    <Flex
      direction="column"
      itemAlign="start"
      justify="center"
      className="oui-h-14 oui-px-4"
    >
      <Text.numeral
        dp={quoteDp ?? 2}
        tick={quoteTick}
        size="2xl"
        weight="bold"
        intensity={98}
        className="oui-num"
      >
        {data?.["mark_price"]}
      </Text.numeral>
      <Text.numeral
        size="xs"
        weight="semibold"
        rule="percentages"
        coloring
        rm={Decimal.ROUND_DOWN}
        showIdentifier
        className="oui-num before:oui-me-0.5 [&.oui-text-trade-loss]:before:oui-content-['\2198'] [&.oui-text-trade-profit]:before:oui-content-['\2197']"
      >
        {data?.["change"]!}
      </Text.numeral>
    </Flex>
  );

  return (
    <Flex
      direction="column"
      itemAlign="stretch"
      className={cn(
        "oui-symbol-info-bar-mobile",
        "oui-w-full oui-bg-base-10",
        props.className,
      )}
    >
      {header}
      <MarketPrice symbol={symbol} noticeClassName="oui-px-4 oui-py-1">
        {priceBlock}
      </MarketPrice>
    </Flex>
  );
};
