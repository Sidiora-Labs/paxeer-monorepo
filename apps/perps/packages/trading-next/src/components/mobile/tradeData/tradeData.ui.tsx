import { useMarketPause } from "@paxeer-network/paxeer-backend/marketPause";
import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Flex, Text } from "@paxeer-network/ui";
import { TradeDataState } from "./tradeData.script";

export const TradeData: FC<TradeDataState> = (props) => {
  const { t } = useTranslation();

  const pause = useMarketPause(props.ticker?.symbol ?? "");
  return (
    <Flex direction={"row"} itemAlign={"center"} gapX={3}>
      <Row
        title={t("common.markPrice")}
        value={pause ? undefined : props.ticker?.mark_price}
        dp={props.symbolInfo.quote_dp}
      />
      <Row
        title={t("common.indexPrice")}
        value={pause ? undefined : props.ticker?.index_price}
        dp={props.symbolInfo.quote_dp}
      />
      <Row
        title={t("markets.column.24hVolume")}
        value={props.vol_24h}
        dp={props.symbolInfo.quote_dp}
        rule="human"
        showUSDC
      />
      <Row
        title={t("trading.column.24High")}
        value={props.ticker?.["24h_high"]}
        dp={props.symbolInfo.quote_dp}
      />
      <Row
        title={t("trading.column.24Low")}
        value={props.ticker?.["24h_low"]}
        dp={props.symbolInfo.quote_dp}
      />
      <Row
        title={t("markets.openInterest")}
        value={props.openInterest}
        dp={props.symbolInfo.quote_dp}
        rule="human"
        showUSDC
      />
    </Flex>
  );
};

const Row = (props: {
  title: string;
  value: any;
  dp?: number;
  rule?: "percentages" | "price" | "human";
  showUSDC?: boolean;
}) => {
  const { title, value, showUSDC, dp, rule = "price" } = props;
  return (
    <Flex
      direction={"row"}
      itemAlign={"center"}
      justify={"start"}
      gap={1}
      // One pair per 24 line; the strip holding the pairs (`:has(> pair)`)
      // becomes a two-row grid (three rows on narrow screens) flowing by column that scrolls sideways with
      // no scrollbar when the pairs outgrow the view.
      className="oui-h-6 oui-shrink-0 oui-whitespace-nowrap oui-text-2xs [:has(>&)]:oui-grid [:has(>&)]:oui-grid-flow-col [:has(>&)]:oui-grid-rows-2 max-[460px]:[:has(>&)]:oui-grid-rows-3 [:has(>&)]:oui-auto-cols-max [:has(>&)]:oui-overflow-x-auto [:has(>&)]:oui-overflow-y-hidden [:has(>&)]:oui-hide-scrollbar [:has(>&)]:[scrollbar-width:none]"
    >
      <Text size="2xs" weight="semibold" intensity={54}>
        {title}
      </Text>
      <Flex gap={1}>
        <Text.numeral
          rule={rule}
          dp={dp}
          size="2xs"
          weight="semibold"
          intensity={98}
        >
          {value}
        </Text.numeral>
        {showUSDC && value != null && (
          <Text size="2xs" weight="semibold" intensity={54}>
            USDL
          </Text>
        )}
      </Flex>
    </Flex>
  );
};
