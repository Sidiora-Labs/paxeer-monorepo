import { FC, memo, useMemo } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { cn, Select } from "@paxeer-network/ui";

export enum OrderTotalType {
  OrderSize = "orderSize",
  InitialMargin = "initialMargin",
}

type TotalTypeSelectProps = {
  value: OrderTotalType;
  onChange: (value: OrderTotalType) => void;
};

export const TotalTypeSelect: FC<TotalTypeSelectProps> = memo((props) => {
  const { t } = useTranslation();

  const options = useMemo(() => {
    return [
      {
        label: t("orderEntry.orderSize"),
        value: OrderTotalType.OrderSize,
      },
      {
        label: t("orderEntry.initialMargin"),
        value: OrderTotalType.InitialMargin,
      },
    ];
  }, [t]);

  return (
    <Select.options
      size={"xs"}
      variant={"text"}
      value={props.value}
      valueFormatter={(value, option) => {
        const item = options.find((o) => o.value === value);
        return item?.label + " ≈";
      }}
      classNames={{
        trigger: cn(
          "oui-orderEntry-totalTypeSelect-btn",
          "oui-w-auto oui-px-0 oui-font-normal",
          // Sits where the stacked field's label sits: 8 from the top, 12 from the start.
          "oui-absolute oui-start-3 oui-top-0 oui-h-8 oui-text-xs oui-text-base-contrast-54",
        ),
      }}
      onValueChange={props.onChange}
      options={options}
    />
  );
});

TotalTypeSelect.displayName = "TotalTypeSelect";
