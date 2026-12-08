import { FC, ReactNode, useMemo, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Box,
  cn,
  EmptyDataState,
  Flex,
  TabPanel,
  Tabs,
  Text,
} from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { useMarketsContext } from "../../../components/marketsProvider";
import { SymbolDisplay } from "../../../components/symbolDisplay";
import { PaxeerNetworkIcon } from "../../../icons";
import { MarketsHeaderReturns } from "./marketsHeader.script";

type MobileMarketsHeaderProps = MarketsHeaderReturns & {
  className?: string;
};

export const MobileMarketsHeader: FC<MobileMarketsHeaderProps> = (props) => {
  const {
    news,
    gainers,
    losers,
    total24Amount,
    totalOpenInterest,
    tvl,
    favorite,
  } = props;
  const [activeTab, setActiveTab] = useState("newListings");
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
      <BlockList
        total24Amount={total24Amount}
        totalOpenInterest={totalOpenInterest}
        tvl={tvl}
      />

      <Box intensity={700} r="xl" p={4} mt={2}>
        <Tabs
          variant="text"
          size="lg"
          value={activeTab}
          onValueChange={setActiveTab}
        >
          <TabPanel
            title={t("markets.newListings")}
            value="newListings"
            testid="oui-testid-markets-tab"
          >
            <CardItem data={news} onSymbol={onSymbol} />
          </TabPanel>
          <TabPanel
            title={t("markets.topGainers")}
            value="topGainers"
            testid="oui-testid-funding-tab"
          >
            <CardItem data={gainers} onSymbol={onSymbol} />
          </TabPanel>
          <TabPanel
            title={t("markets.topLosers")}
            value="topLosers"
            testid="oui-testid-funding-tab"
          >
            <CardItem data={losers} onSymbol={onSymbol} />
          </TabPanel>
        </Tabs>
      </Box>
    </div>
  );
};

type BlockListProps = {
  className?: string;
  total24Amount?: number;
  totalOpenInterest?: number;
  tvl?: number;
};

const BlockList: React.FC<BlockListProps> = (props) => {
  const { total24Amount, totalOpenInterest, tvl } = props;
  const { t } = useTranslation();

  const list = useMemo(() => {
    return [
      {
        label: (
          <Flex gapX={1}>
            <PaxeerNetworkIcon /> {t("markets.column.24hVolume")}
          </Flex>
        ),
        value: total24Amount,
      },
      {
        label: (
          <Flex gapX={1}>
            <PaxeerNetworkIcon /> {t("markets.openInterest")}
          </Flex>
        ),
        value: totalOpenInterest,
      },
      {
        label: (
          <Flex gapX={1}>
            <PaxeerNetworkIcon /> {`${t("common.assets")} (TVL)`}
          </Flex>
        ),
        value: tvl,
      },
    ];
  }, [t, total24Amount, totalOpenInterest, tvl]);

  return (
    // One row of 192-wide tiles that scrolls sideways, 16 from the edges.
    <div
      className={cn(
        "-oui-mx-3 oui-flex oui-flex-row oui-gap-2 oui-px-4",
        "oui-hide-scrollbar oui-overflow-x-auto",
        props.className,
      )}
    >
      {list?.map((item, index) => (
        <BlockItem key={`item-${index}`} {...item} />
      ))}
    </div>
  );
};

type BlockItemProps = {
  label: ReactNode;
  value?: number;
  rule?: string;
  dp?: number;
  className?: string;
};

const BlockItem: React.FC<BlockItemProps> = (props) => {
  return (
    // Tile: base-7 fill, radius 16, padding 16; label and figure 8 apart.
    <Box
      r="xl"
      p={4}
      className={cn(
        "oui-flex oui-w-48 oui-shrink-0 oui-flex-col oui-gap-2",
        "oui-bg-base-7 oui-text-base-contrast",
        props.className,
      )}
    >
      <Text
        as="div"
        size="xs"
        weight="semibold"
        className="oui-text-xs oui-text-base-contrast-54"
      >
        {props.label}
      </Text>

      <Text.numeral
        currency="$"
        dp={props.dp || 2}
        rm={Decimal.ROUND_DOWN}
        rule={(props.rule as any) || "human"}
        size="3xl"
        weight="bold"
        className={cn(
          "oui-text-3xl oui-font-bold oui-text-base-contrast",
          "oui-whitespace-nowrap oui-tabular-nums",
        )}
      >
        {props.value!}
      </Text.numeral>
    </Box>
  );
};

type CardItemProps = {
  data?: TListItem[];
  className?: string;
  onSymbol: (item: any) => void;
};

const CardItem: React.FC<CardItemProps> = (props) => {
  return (
    <Flex direction="column" itemAlign="start" mt={2}>
      {props.data?.length ? (
        props.data.map((item) => (
          <ListItem
            key={item.symbol}
            item={item}
            onSymbol={props.onSymbol}
            className="oui-px-0"
          />
        ))
      ) : (
        <EmptyDataState className="oui-w-full oui-py-4" />
      )}
    </Flex>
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
    // Row 60: coin 24, symbol 14/600; price and change 14 on the right.
    <Box
      width="100%"
      px={4}
      className={cn(
        "oui-grid oui-h-row-dense oui-grid-cols-[minmax(0,1fr)_theme(spacing.24)_theme(spacing.20)] oui-items-center oui-gap-x-3",
        "oui-cursor-pointer hover:oui-bg-base-6",
        props.className,
      )}
      onClick={() => {
        props.onSymbol(item);
      }}
    >
      <SymbolDisplay
        formatString="base"
        showIcon
        size="sm"
        className="oui-min-w-0 oui-text-sm [&_.oui-rounded-full.oui-shrink-0]:oui-size-6 [&_.oui-text-xs]:oui-text-sm"
      >
        {item.symbol}
      </SymbolDisplay>

      <Flex justify="end">
        <Text.numeral
          currency="$"
          size="sm"
          weight="semibold"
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
          size="sm"
          weight="semibold"
          showIdentifier
          className="oui-tabular-nums oui-text-end"
        >
          {item.change}
        </Text.numeral>
      </Flex>
    </Box>
  );
};
