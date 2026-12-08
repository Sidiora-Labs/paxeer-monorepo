import { tokenDisplayName } from "@paxeer-network/utils";
import React, { useContext } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { cn, Flex, Text } from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";

import { DepositContext } from "../provider/DepositProvider";

export const CollateralContribution: React.FC<{
  value: number;
  precision?: number;
}> = (props) => {
  const { t } = useTranslation();
  const { collateralUnit } = useContext(DepositContext);
  const { value } = props;
  const precision =
    collateralUnit?.precision ??
    collateralUnit?.decimals ??
    props.precision ??
    6;
  return (
    <Flex
      width="100%"
      height="var(--oui-control-sm, 2rem)"
      itemAlign="center"
      justify="between"
    >
      <Flex itemAlign="center" justify="start">
        <Text size="xs" intensity={54}>
          {t("transfer.deposit.collateralContribution")}
        </Text>
      </Flex>
      <Flex itemAlign="center" justify="end" gap={1}>
        <Text.numeral
          dp={precision}
          size="xs"
          rm={Decimal.ROUND_DOWN}
          className={cn("oui-font-semibold")}
          padding={false}
        >
          {value}
        </Text.numeral>
        <Text size="xs" intensity={54} className="oui-select-none">
          {tokenDisplayName(collateralUnit?.symbol ?? "USDC")}
        </Text>
      </Flex>
    </Flex>
  );
};
