import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Flex, Text } from "@paxeer-network/ui";
import { BalanceState } from "./balance.script";

/** Available-balance line: one 16px micro line under the pinned Buy / Sell. */
export const Balance: FC<BalanceState> = (props) => {
  const { t } = useTranslation();

  return (
    <Flex
      itemAlign="center"
      justify="center"
      gapX={2}
      className="oui-trading-mobile-balance oui-h-4"
    >
      <Text className="oui-micro">{t("common.available")}</Text>
      <Text.numeral
        dp={2}
        padding={false}
        visible={!props.hideAssets}
        unit={props.available != null ? "USDL" : undefined}
        unitClassName="oui-ms-1"
        className="oui-micro oui-num oui-min-w-0 oui-truncate"
        title={
          props.walletAvailable > 0
            ? t("orderEntry.available.accountAndWallet", {
                account: props.accountAvailable.toFixed(2),
                wallet: props.walletAvailable.toFixed(2),
              })
            : undefined
        }
      >
        {props.available ?? "--"}
      </Text.numeral>
    </Flex>
  );
};
