import { useMarkPriceBySymbol } from "@paxeer-network/hooks";
import { i18n, useTranslation } from "@paxeer-network/i18n";
import { OrderSide, OrderType } from "@paxeer-network/types";
import { Button, Grid, registerSimpleDialog, Text } from "@paxeer-network/ui";
import { memo, type FC } from "react";

export {
  formatWarningPrice,
  getLimitPriceWarning,
  getLimitPriceWarningMessage,
} from "./limitPriceWarningRules";
import {
  getLimitPriceWarning,
  getLimitPriceWarningMessage,
} from "./limitPriceWarningRules";

export const LimitPriceWarningText: FC<{
  warning: ReturnType<typeof getLimitPriceWarning>;
  quoteDp?: number;
  className?: string;
}> = ({ warning, quoteDp, className }) => {
  const { t } = useTranslation();
  const message = getLimitPriceWarningMessage(warning, quoteDp);
  if (!message) return null;
  if (message.key === "unavailable") {
    return (
      <Text size="xs" color="warning" className={className}>
        {t("orderEntry.limitPriceWarning.unavailable")}
      </Text>
    );
  }
  const values = message.values!;
  const key = `orderEntry.limitPriceWarning.${message.key}` as
    | "orderEntry.limitPriceWarning.crossing"
    | "orderEntry.limitPriceWarning.far"
    | "orderEntry.limitPriceWarning.farCrossing";
  return (
    <Text size="xs" color="warning" className={className}>
      {t(key, values)}
    </Text>
  );
};

type LimitPriceWarningDialogProps = {
  order: {
    symbol: string;
    side?: OrderSide | string;
    order_type?: OrderType | string;
    order_price?: string | number | null;
    markPrice?: number | null;
  };
  quoteDp?: number;
  close: () => void;
  resolve: (value?: unknown) => void;
  reject: (reason?: unknown) => void;
};

const LimitPriceWarningDialog = memo((props: LimitPriceWarningDialogProps) => {
  const { t } = useTranslation();
  const liveMarkPrice = useMarkPriceBySymbol(props.order.symbol);
  const warning = getLimitPriceWarning({
    orderType: props.order.order_type,
    side: props.order.side,
    orderPrice: props.order.order_price,
    markPrice: liveMarkPrice || props.order.markPrice,
  });
  return (
    <>
      <div className="oui-flex oui-flex-col oui-gap-3 oui-text-sm oui-text-base-contrast-80">
        <LimitPriceWarningText warning={warning} quoteDp={props.quoteDp} />
      </div>
      <Grid cols={2} gapX={2} className="oui-mt-5">
        <Button
          color="secondary"
          size="lg"
          onClick={() => {
            props.reject();
            props.close();
          }}
        >
          {t("common.cancel")}
        </Button>
        <Button
          size="lg"
          onClick={() => {
            props.resolve();
            props.close();
          }}
        >
          {t("orderEntry.placeOrderNow")}
        </Button>
      </Grid>
    </>
  );
});

LimitPriceWarningDialog.displayName = "LimitPriceWarningDialog";

export const limitPriceWarningDialogId = "limitPriceWarning";

registerSimpleDialog(limitPriceWarningDialogId, LimitPriceWarningDialog, {
  size: "sm",
  title: () => i18n.t("orderEntry.orderConfirm"),
});
