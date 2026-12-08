import { FC, ReactNode, useMemo } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Box, cn, EmptyDataState, Flex, Text } from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { useMarketsContext } from "../../../components/marketsProvider";
import { SymbolDisplay } from "../../../components/symbolDisplay";
import { PaxeerNetworkIcon } from "../../../icons";
import { MarketsHeaderReturns } from "./marketsHeader.script";

/** -----------MarketsHeader start ------------ */
type MarketsHeaderProps = MarketsHeaderReturns & {
  className?: string;
};
export const MarketsHeader: FC<MarketsHeaderProps> = (props) => {
  const {
    news,
    gainers,
    losers,
    total24Amount,
    totalOpenInterest,
    tvl,
    favorite,
  } = props;
  const { onSymbolChange } = useMarketsContext();
  const { t } = useTranslation();

  const onSymbol = (item: any) => {
    onSymbolChange?.(item);
    favorite.addToHistory(item);
  };

  return (
    <div
      id="oui-markets-header"
      className={cn("oui-overflow-hidden", props.className)}
    >
      <div className="oui-grid oui-grid-cols-3 oui-gap-4">
        <BlockList
          total24Amount={total24Amount}
          totalOpenInterest={totalOpenInterest}
          tvl={tvl}
        />
        <CardItem
          data={news}
          title={
            <Text.gradient color="brand">
              {t("markets.newListings")}
            </Text.gradient>
          }
          onSymbol={onSymbol}
        />
        <CardItem
          data={gainers}
          title={
            <Text className="oui-text-success-light">
              {t("markets.topGainers")}
            </Text>
          }
          onSymbol={onSymbol}
        />
        <CardItem
          data={losers}
          title={
            <Text className="oui-text-danger-light">
              {t("markets.topLosers")}
            </Text>
          }
          onSymbol={onSymbol}
        />
      </div>
    </div>
  );
};
/** -----------MarketsHeader end ------------ */

type BlockListProps = {
  className?: string;
  total24Amount?: number;
  totalOpenInterest?: number;
  tvl?: number;
};

/** -----------MarketsHeader start ------------ */
const BlockList: React.FC<BlockListProps> = (props) => {
  const { total24Amount, totalOpenInterest, tvl } = props;
  const { t } = useTranslation();

  const list = useMemo(() => {
    return [
      {
        label: (
          <Flex gapX={1} itemAlign="center">
            <PaxeerNetworkIcon /> {t("markets.column.24hVolume")}
          </Flex>
        ),
        value: total24Amount,
      },
      {
        label: (
          <Flex gapX={1} itemAlign="center">
            <PaxeerNetworkIcon /> {t("markets.openInterest")}
          </Flex>
        ),
        value: totalOpenInterest,
      },
      {
        label: (
          <Flex gapX={1} itemAlign="center">
            <PaxeerNetworkIcon /> {`${t("common.assets")} (TVL)`}
          </Flex>
        ),
        value: tvl,
      },
    ];
  }, [t, total24Amount, totalOpenInterest, tvl]);

  return (
    <div
      className={cn(
        "oui-col-span-3 oui-grid oui-grid-cols-3 oui-gap-4",
        props.className,
      )}
    >
      {list?.map((item, index) => (
        <BlockItem key={`item-${index}`} {...item} />
      ))}
    </div>
  );
};
/** -----------MarketsHeader start ------------ */

type BlockItemProps = {
  label: ReactNode;
  value?: number;
  rule?: string;
  dp?: number;
};

const BlockItem: React.FC<BlockItemProps> = (props) => {
  return (
    <Box
      intensity={700}
      r="xl"
      p={6}
      className={cn(
        "oui-flex oui-w-full oui-flex-col oui-gap-2",
        "oui-border-0 oui-shadow-none oui-text-base-contrast",
      )}
    >
      <Text
        as="div"
        weight="semibold"
        className="oui-text-sm oui-text-base-contrast-54 [&_svg]:oui-size-4"
      >
        {props.label}
      </Text>

      <Text.numeral
        currency="$"
        dp={props.dp || 0}
        rm={Decimal.ROUND_DOWN}
        rule={props.rule as any}
        className={cn(
          "oui-text-3xl oui-font-bold",
          "oui-tabular-nums oui-text-base-contrast",
        )}
      >
        {props.value!}
      </Text.numeral>
    </Box>
  );
};

type CardItemProps = {
  data?: TListItem[];
  title: ReactNode;
  className?: string;
  onSymbol: (item: any) => void;
};

const CardItem: React.FC<CardItemProps> = (props) => {
  return (
    <Box intensity={700} r="xl" py={4} className={props.className}>
      <Box px={6}>
        <Text.gradient color="brand" size="sm" weight="semibold">
          {props.title}
        </Text.gradient>
      </Box>

      <Flex direction="column" itemAlign="start" mt={2}>
        {props.data?.length ? (
          props.data.map((item, index) => (
            <ListItem key={item.symbol} item={item} onSymbol={props.onSymbol} />
          ))
        ) : (
          <EmptyDataState className="oui-w-full oui-py-4" />
        )}
      </Flex>
    </Box>
  );
};

type TListItem = {
  symbol: string;
  price: string;
  change: number;
  precision: number;
  [x: string]: any;
};

type ListItemProps = {
  item: TListItem;
  className?: string;
  onSymbol: (item: any) => void;
};

const ListItem: React.FC<ListItemProps> = (props) => {
  const { item } = props;

  return (
    <Box
      width="100%"
      px={6}
      className={cn(
        "oui-grid oui-h-control-sm oui-grid-cols-[minmax(0,1fr)_6rem_4.5rem] oui-items-center oui-gap-x-3",
        "oui-cursor-pointer hover:oui-bg-base-6 [&>*:first-child_.oui-text-xs:not(.oui-rounded-sm)]:oui-text-sm",
        props.className,
      )}
      onClick={() => {
        props.onSymbol(item);
      }}
    >
      <SymbolDisplay
        formatString="base"
        showIcon
        size="xs"
        className="oui-min-w-0"
      >
        {item.symbol}
      </SymbolDisplay>

      <Flex justify="end">
        <Text.numeral
          currency="$"
          size="xs"
          weight="regular"
          dp={item.quote_dp}
          tick={item.quote_tick}
          className="oui-tabular-nums oui-text-end"
        >
          {item["24h_close"]}
        </Text.numeral>
      </Flex>

      <Flex justify="end">
        <Text.numeral
          rule="percentages"
          coloring
          size="xs"
          weight="regular"
          showIdentifier
          className="oui-tabular-nums oui-text-end"
        >
          {item.change}
        </Text.numeral>
      </Flex>
    </Box>
  );
};
