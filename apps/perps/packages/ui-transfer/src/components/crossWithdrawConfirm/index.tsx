import { Box, ChainIcon, Flex, Text } from "@paxeer-network/ui";
import { useMemo } from "react";
import { useTranslation } from "@paxeer-network/i18n";
interface IProps {
  currentChain: any;
  amount: number;
  address: string;
}

export const CrossWithdrawConfirm = ({
  address,
  amount,
  currentChain,
}: IProps) => {
  const { t } = useTranslation();

  const networkName = useMemo(() => {
    if (currentChain && currentChain.info && currentChain.info.network_infos) {
      return currentChain.info.network_infos.name;
    }
    return undefined;
  }, [currentChain]);

  return (
    <Flex
      direction="column"
      itemAlign="start"
      justify="start"
      className="oui-w-full oui-gap-3"
    >
      <Flex
        direction="column"
        itemAlign="start"
        mb={5}
        className="oui-w-full oui-gap-4"
      >
        <Flex direction="column" justify="start" itemAlign="start">
          <Text size="xs" weight="regular" intensity={54}>
            {t("transfer.withdraw.crossChain.recipientAddress")}
          </Text>
          <Text size="sm" intensity={98} className="oui-break-all">
            {address}
          </Text>
        </Flex>
        <Flex direction="column" justify="start" itemAlign="start">
          <Text size="xs" weight="regular" intensity={54}>
            {t("transfer.withdraw.crossChain.recipientNetwork")}
          </Text>
          <Flex gap={1}>
            <ChainIcon
              className="oui-size-5"
              size={"sm"}
              chainId={currentChain.id}
            />

            <Text size="sm" intensity={98}>
              {networkName}
            </Text>
          </Flex>
        </Flex>
        <Flex direction="column" justify="start" itemAlign="start">
          <Text size="xs" weight="regular" intensity={54}>
            {`${t("transfer.withdraw.crossChain.withdrawAmount")} (USDL)`}
          </Text>
          <Text.numeral size="sm" intensity={98} dp={2}>
            {amount}
          </Text.numeral>
        </Flex>
      </Flex>
      <Flex
        justify="start"
        className="oui-flex oui-items-start oui-gap-2 oui-rounded oui-bg-warning-darken/10 oui-px-3 oui-py-2 oui-text-start oui-text-xs oui-font-normal oui-text-warning-darken before:oui-flex before:oui-size-4 before:oui-shrink-0 before:oui-items-center before:oui-justify-center before:oui-rounded-full before:oui-bg-warning-darken before:oui-text-3xs before:oui-font-semibold before:oui-text-warning-contrast before:oui-content-['!'] oui-w-full"
        mb={4}
      >
        {t("transfer.withdraw.crossChain.warning")}
      </Flex>
    </Flex>
  );
};
