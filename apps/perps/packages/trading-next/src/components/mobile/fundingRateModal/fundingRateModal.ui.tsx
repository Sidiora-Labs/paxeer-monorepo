import React from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Flex, Text, Divider } from "@paxeer-network/ui";
import type { FundingRateModalState } from "./fundingRateModal.script";

export const FundingRateModal: React.FC<FundingRateModalState> = (props) => {
  const { t } = useTranslation();
  const {
    fundingPeriod,
    capFunding,
    floorFunding,
    lastFundingRate,
    estFundingFee,
    lastFundingRateAnnualized,
    estFundingRateByTimeframe,
  } = props;

  const renderRow = (
    label: string,
    value?: string | number,
    annualizedValue?: string,
  ) => {
    if (!value) {
      return null;
    }
    return (
      <Flex
        justify="between"
        itemAlign={"center"}
        width={"100%"}
        height={"var(--oui-control-xl)"}
        gap={4}
      >
        <Text size="sm" intensity={54}>
          {annualizedValue
            ? `${label}/ ${t("trading.fundingRate.annualized")}`
            : label}
        </Text>
        <Flex
          itemAlign="end"
          gap={1}
          className="oui-text-sm oui-font-semibold oui-text-base-contrast"
        >
          <Text size="sm" weight="semibold" intensity={98}>{value}</Text>
          {annualizedValue && " / "}
          {annualizedValue && annualizedValue}
        </Flex>
      </Flex>
    );
  };
  return (
    <Flex width={"100%"} itemAlign={"center"} direction="column" gap={0}>
      {estFundingRateByTimeframe.length === 0 && props.displayedRate != null &&
        renderRow(
          t("trading.fundingRate.predFundingRate"),
          `${props.displayedRate}%`,
        )}
      <Flex
        justify="between"
        itemAlign={"center"}
        width={"100%"}
        height={"var(--oui-control-xl)"}
        gap={4}
      >
        <Text size="sm" intensity={54}>
          {t("trading.fundingRate.predFundingRate.interval")}
        </Text>
        <Text size="sm" weight="semibold" intensity={98}>{fundingPeriod}</Text>
      </Flex>
      <Flex
        justify="between"
        itemAlign={"center"}
        width={"100%"}
        height={"var(--oui-control-xl)"}
        gap={4}
      >
        <Text size="sm" intensity={54}>
          {t("trading.fundingRate.predFundingRate.cap")} /
          {t("trading.fundingRate.predFundingRate.floor")}
        </Text>
        <Text size="sm" weight="semibold" intensity={98}>
          {capFunding} / {floorFunding}
        </Text>
      </Flex>
      {renderRow(
        t("trading.fundingRate.lastFundingRate"),
        lastFundingRate,
        lastFundingRateAnnualized,
      )}
      {estFundingRateByTimeframe.map(({ timeframe, value }) =>
        renderRow(
          t("trading.fundingRate.estFundingRateWithTimeframe", {
            timeframe: timeframe as string,
          }),
          value,
        ),
      )}
      {renderRow(t("trading.fundingRate.estimatedFundingFee"), estFundingFee)}
      <Divider my={4} className="oui-w-full" intensity={8} />
      {t("markets.symbolInfoBar.predFundingRate.tooltip")}
    </Flex>
  );
};
