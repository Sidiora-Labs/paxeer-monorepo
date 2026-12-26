import { MarketPrice } from "@paxeer-network/ui/marketPause";
import { useTranslation } from "@paxeer-network/i18n";
import { TokenIcon, Flex, Text, cn, Tooltip, Badge } from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { useMarketsContext } from "../marketsProvider";
import { SymbolDisplay } from "../symbolDisplay";

export type CollapseMarketsProps = {
  dataSource: any[];
};

export const CollapseMarkets: React.FC<CollapseMarketsProps> = (props) => {
  const { symbol, onSymbolChange } = useMarketsContext();
  const { t } = useTranslation();
  if (props.dataSource?.length === 0) {
    return null;
  }
  return (
    <div className="oui-custom-scrollbar oui-h-full oui-overflow-y-auto">
      <Flex direction="column" px={2} gapY={1}>
        {props.dataSource?.map((item) => {
          const content = (
            <Flex intensity={800} p={2} className="oui-gap-x-7" r="base">
              <Flex direction="column" itemAlign="start" gapY={1}>
                <Flex gapX={1}>
                  <TokenIcon symbol={item.symbol} className="oui-size-5" />
                  <SymbolDisplay formatString="base" size="2xs">
                    {item.symbol}
                  </SymbolDisplay>
                </Flex>
                <Text size="2xs" intensity={36}>
                  {t("markets.column.mark")}
                </Text>
                <Text size="2xs" intensity={36}>
                  {t("markets.column.24hPercentage")}
                </Text>
              </Flex>

              <Flex direction="column" itemAlign="end" gapY={1}>
                <Badge size="xs" color="primary">
                  {item.leverage}x
                </Badge>
                <MarketPrice symbol={item.symbol} compact>
                  <Text.numeral
                    dp={item.quote_dp ?? 2}
                    tick={item.quote_tick}
                    currency="$"
                    size="2xs"
                    intensity={80}
                  >
                    {item.mark_price}
                  </Text.numeral>
                </MarketPrice>
                <Text.numeral
                  rule="percentages"
                  coloring
                  rm={Decimal.ROUND_DOWN}
                  showIdentifier
                  size="2xs"
                >
                  {item.change}
                </Text.numeral>
              </Flex>
            </Flex>
          );

          return (
            <Tooltip
              side="right"
              sideOffset={6}
              content={content}
              delayDuration={0}
              key={item.symbol}
            >
              <Flex
                direction="column"
                justify="center"
                itemAlign="center"
                gapY={1}
                width={56}
                height={56}
                r="lg"
                className={cn(
                  "oui-cursor-pointer",
                  "hover:oui-bg-base-7",
                  symbol === item.symbol && "oui-bg-base-6 hover:oui-bg-base-6",
                )}
                onClick={() => {
                  onSymbolChange?.(item);
                }}
              >
                <TokenIcon symbol={item.symbol} className="oui-size-5" />
                <Text.numeral
                  rule="percentages"
                  coloring
                  rm={Decimal.ROUND_DOWN}
                  showIdentifier
                  size="2xs"
                >
                  {item.change}
                </Text.numeral>
              </Flex>
            </Tooltip>
          );
        })}
      </Flex>
    </div>
  );
};
