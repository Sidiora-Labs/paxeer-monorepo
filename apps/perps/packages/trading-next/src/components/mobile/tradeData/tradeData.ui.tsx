import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Flex, Text } from "@paxeer-network/ui";
import { TradeDataState } from "./tradeData.script";

export const TradeData: FC<TradeDataState> = (props) => {
  const { t } = useTranslation();

  return (
    <Flex direction={"row"} wrap={"wrap"} itemAlign={"start"} gapY={6}>
      <Row
        title={t("common.markPrice")}
        value={props.ticker?.mark_price}
        dp={props.symbolInfo.quote_dp}
      />
      <Row
        title={t("common.indexPrice")}
        value={props.ticker?.index_price}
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
      direction={"column"}
      itemAlign={"start"}
      justify={"start"}
      width={"33.3333%"}
      className="oui-min-w-0 oui-pe-2 oui-text-2xs"
    >
      <Text size="2xs" weight="semibold" intensity={54}>{title}</Text>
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
        {showUSDC && <Text size="2xs" weight="semibold" intensity={54}>USDL</Text>}
      </Flex>
    </Flex>
  );
};
