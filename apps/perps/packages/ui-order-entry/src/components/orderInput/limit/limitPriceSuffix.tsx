import { tokenDisplayName } from "@paxeer-network/utils";
import { useTranslation } from "@paxeer-network/i18n";
import { Flex, cn, modal, Text } from "@paxeer-network/ui";
import { OrderEntryScriptReturn } from "../../../orderEntry.script";
import { BBOStatus } from "../../../utils";

type LimitPriceSuffixProps = {
  quote: string;
  bbo: Pick<
    OrderEntryScriptReturn,
    "bboStatus" | "bboType" | "onBBOChange" | "toggleBBO"
  >;
  fillMiddleValue: OrderEntryScriptReturn["fillMiddleValue"];
};

export const LimitPriceSuffix = (props: LimitPriceSuffixProps) => {
  const { quote, bbo, fillMiddleValue } = props;
  const { t } = useTranslation();

  return (
    <Flex
      direction="columnReverse"
      itemAlign="end"
      className={cn(
        "oui-orderEntry-limitPrice-suffix",
        // BBO / Mid on the label line (8 from the top, 16 tall), the unit
        // 14/20 centred on the 24 value line under it.
        "oui-gap-y-0.5 oui-self-start oui-pt-2 oui-text-sm oui-text-base-contrast-54",
      )}
    >
      {tokenDisplayName(quote)}
      <Flex justify={"end"} itemAlign="center" gap={2}>
        <Flex
          px={0}
          height={16}
          justify="center"
          itemAlign="center"
          r="base"
          className={cn(
            "oui-orderEntry-bboToggle",
            "oui-cursor-pointer oui-select-none",
            bbo.bboStatus === BBOStatus.ON
              ? "oui-text-primary"
              : "oui-text-base-contrast-54",
            bbo.bboStatus === BBOStatus.DISABLED && "oui-cursor-not-allowed",
          )}
          onClick={() => {
            if (bbo.bboStatus === BBOStatus.DISABLED) {
              modal.dialog({
                title: t("common.tips"),
                size: "xs",
                content: (
                  <Text intensity={54}>
                    {t("orderEntry.bbo.disabled.tips")}
                  </Text>
                ),
              });
            } else {
              bbo.toggleBBO();
            }
          }}
        >
          <Text
            className={cn(
              "oui-orderEntry-bboToggle-label oui-text-xs oui-font-semibold",
              bbo.bboStatus === BBOStatus.ON && "oui-text-primary",
              bbo.bboStatus === BBOStatus.OFF && "oui-text-base-contrast-54",
              bbo.bboStatus === BBOStatus.DISABLED &&
                "oui-text-base-contrast-20",
            )}
          >
            {t("orderEntry.bbo")}
          </Text>
        </Flex>
        <Text
          className={cn(
            "oui-orderEntry-midPrice-btn",
            "oui-select-none",
            "oui-cursor-pointer oui-text-xs oui-font-semibold oui-text-primary",
          )}
          onClick={fillMiddleValue}
        >
          Mid
        </Text>
      </Flex>
    </Flex>
  );
};
