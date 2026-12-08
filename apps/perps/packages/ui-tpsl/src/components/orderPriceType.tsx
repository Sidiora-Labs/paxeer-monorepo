import { useTranslation } from "@paxeer-network/i18n";
import { OrderType } from "@paxeer-network/types";
import { Select, Text } from "@paxeer-network/ui";

type Props = {
  type: OrderType;
  onChange: (type: OrderType) => void;
  disabled?: boolean;
};

export const OrderPriceType = (props: Props) => {
  const { t } = useTranslation();
  const options = [
    { label: t("orderEntry.orderType.limitOrder"), value: OrderType.LIMIT },
    { label: t("orderEntry.orderType.marketOrder"), value: OrderType.MARKET },
  ];
  return (
    <Select.options
      value={props.type}
      options={options}
      disabled={props.disabled}
      onValueChange={props.onChange}
      size={"md"}
      classNames={{
        trigger: "oui-input-root oui-w-full oui-px-3 oui-font-normal",
      }}
      valueFormatter={(value, option) => {
        const displayLabel = {
          [OrderType.LIMIT]: t("orderEntry.orderType.limit"),
          [OrderType.MARKET]: t("common.marketPrice"),
        }[value];
        return <Text size={"sm"}>{displayLabel}</Text>;
      }}
    />
  );
};
