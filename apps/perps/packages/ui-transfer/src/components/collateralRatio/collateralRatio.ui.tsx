import React from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Box, Flex, Text, Tooltip } from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { TooltipIcon } from "../icons/tooltipIcon";

const TooltipContent: React.FC = () => {
  const { t } = useTranslation();
  return (
    <Box className="oui-w-72 oui-max-w-72">
      <Text size="xs" intensity={80}>
        {t("portfolio.overview.column.collateralRatio.explain")}
      </Text>{" "}
      <a
        href="https://paxeer-network.network/docs/introduction/trade-on-paxeer-network/multi-collateral"
        target="_blank"
        rel="noreferrer"
        className={
          "oui-text-xs oui-text-primary oui-underline oui-decoration-dashed oui-decoration-primary/40 oui-underline-offset-4"
        }
      >
        {t("tradingLeaderboard.learnMore")}
      </a>
    </Box>
  );
};

export const CollateralRatioUI: React.FC<{ value: number }> = (props) => {
  const { t } = useTranslation();
  const { value } = props;
  return (
    <Flex
      width="100%"
      height="var(--oui-control-sm, 2rem)"
      itemAlign="center"
      justify="between"
    >
      <Flex justify="start" itemAlign="center">
        <Text size="xs" intensity={54}>
          {t("portfolio.overview.column.collateralRatio")}
        </Text>
        <Tooltip className="oui-p-2" content={<TooltipContent />}>
          <TooltipIcon className="oui-ms-1 oui-cursor-pointer oui-text-base-contrast-36" />
        </Tooltip>
      </Flex>
      <Text.numeral
        dp={2}
        rm={Decimal.ROUND_DOWN}
        coloring
        size="xs"
        className="oui-font-semibold"
        rule="percentages"
      >
        {value}
      </Text.numeral>
    </Flex>
  );
};
