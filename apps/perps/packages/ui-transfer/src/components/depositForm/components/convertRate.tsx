import { tokenDisplayName } from "@paxeer-network/utils";
import { FC, useMemo } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { cn, Flex, Text } from "@paxeer-network/ui";
import { Decimal, formatWithPrecision } from "@paxeer-network/utils";

interface ConvertRateProps {
  className?: string;
  sourceSymbol?: string;
  targetSymbol?: string;
  swapPrice: number | string;
  precision?: number;
  swapPriceInUSD?: number | string;
}

export const ConvertRate: FC<ConvertRateProps> = (props) => {
  const {
    sourceSymbol,
    targetSymbol,
    swapPrice,
    precision = 6,
    swapPriceInUSD,
  } = props;

  const { t } = useTranslation();

  const formatSwapPrice = useMemo(() => {
    return formatWithPrecision(swapPrice, precision);
  }, [swapPrice, precision]);

  const suffix = swapPriceInUSD ? (
    <div>
      ($<Text>{swapPriceInUSD}</Text>)
    </div>
  ) : undefined;

  return (
    <Flex width={"100%"} itemAlign="center" justify="between">
      <Text size="xs" intensity={54}>
        {t("transfer.deposit.convertRate")}
      </Text>
      <Flex
        itemAlign="center"
        gap={1}
        className={cn(
          props.className,
          "oui-text-xs oui-font-normal oui-tabular-nums oui-text-base-contrast-54",
        )}
      >
        <Text intensity={80}>1</Text>
        <span>{tokenDisplayName(sourceSymbol)}</span>
        <span>=</span>

        <Text intensity={80}>{formatSwapPrice}</Text>

        <span>{tokenDisplayName(targetSymbol)}</span>
        {suffix}
      </Flex>
    </Flex>
  );
};
