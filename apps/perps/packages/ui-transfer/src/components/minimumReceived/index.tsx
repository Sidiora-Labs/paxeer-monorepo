import { tokenDisplayName } from "@paxeer-network/utils";
import React from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Flex, Text } from "@paxeer-network/ui";

type MinimumReceivedProps = {
  symbol: string;
  value: number | string;
  precision?: number;
};

export const MinimumReceived: React.FC<MinimumReceivedProps> = (props) => {
  const { t } = useTranslation();
  const { value, symbol, precision = 6 } = props;

  return (
    <Flex
      width="100%"
      height="var(--oui-control-sm, 2rem)"
      itemAlign="center"
      justify="between"
    >
      <Flex itemAlign="center" justify="start">
        <Text size="xs" intensity={54}>
          {t("transfer.swapDeposit.minimumReceived")}
        </Text>
      </Flex>
      <Flex itemAlign="center" justify="end" gap={1}>
        <Text.numeral
          dp={precision}
          size="xs"
          className="oui-select-none oui-font-semibold"
          intensity={80}
        >
          {value}
        </Text.numeral>
        <Text size="xs" className="oui-select-none" intensity={54}>
          {tokenDisplayName(symbol)}
        </Text>
      </Flex>
    </Flex>
  );
};
