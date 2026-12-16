import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Flex, Statistic } from "@paxeer-network/ui";

export interface InfosProps {
  currentMargin: number;
  liquidationPrice: number | null;
  effectiveLeverage: number;
}

export const Infos: FC<InfosProps> = ({
  currentMargin,
  liquidationPrice,
  effectiveLeverage,
}) => {
  const { t } = useTranslation();

  return (
    <Flex
      direction="column"
      gap={1}
      className="oui-w-full oui-rounded oui-bg-base-6 oui-p-4 oui-text-xs oui-font-semibold"
    >
      <Statistic
        label={t("positions.adjustMargin.currentMargin")}
        valueProps={{ dp: 2, unit: " USDL", padding: false }}
        classNames={{
          root: "oui-flex-row oui-justify-between oui-items-center oui-w-full oui-gap-2 oui-text-xs oui-h-6",
          label: "oui-text-xs oui-whitespace-nowrap",
          value: "oui-shrink-0 oui-whitespace-nowrap oui-text-base-contrast-98",
        }}
      >
        {currentMargin}
      </Statistic>
      <Statistic
        label={t("positions.adjustMargin.liqPriceAfter")}
        valueProps={{ dp: 2, unit: " USDL", padding: false }}
        classNames={{
          root: "oui-flex-row oui-justify-between oui-items-center oui-w-full oui-gap-2 oui-text-xs oui-h-6",
          label: "oui-text-xs oui-whitespace-nowrap",
          value: "oui-shrink-0 oui-whitespace-nowrap oui-text-base-contrast-98",
        }}
      >
        {liquidationPrice ?? "--"}
      </Statistic>
      <Statistic
        label={t("positions.adjustMargin.leverageAfter")}
        valueProps={{ dp: 2, unit: " x" }}
        classNames={{
          root: "oui-flex-row oui-justify-between oui-items-center oui-w-full oui-gap-2 oui-text-xs oui-h-6",
          label: "oui-text-xs oui-whitespace-nowrap",
          value: "oui-shrink-0 oui-whitespace-nowrap oui-text-base-contrast-98",
        }}
      >
        {effectiveLeverage ?? "--"}
      </Statistic>
    </Flex>
  );
};
