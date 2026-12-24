import { useMarkPriceBySymbol } from "@paxeer-network/hooks";
import { i18n, useTranslation } from "@paxeer-network/i18n";
import { OrderSide, OrderType } from "@paxeer-network/types";
import { Button, Grid, registerSimpleDialog, Text } from "@paxeer-network/ui";
import { memo } from "react";

export {
  formatWarningPrice,
  getLimitPriceWarning,
} from "./limitPriceWarningRules";
import {
  formatWarningPrice,
  getLimitPriceWarning,
} from "./limitPriceWarningRules";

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
  if (!warning) return null;

  const figures = {
    price: formatWarningPrice(warning.price, props.quoteDp),
    markPrice: formatWarningPrice(warning.markPrice, props.quoteDp),
    distance: warning.distancePercent.toFixed(2),
  };

  return (
    <>
      <div className="oui-flex oui-flex-col oui-gap-3 oui-text-sm oui-text-base-contrast-80">
        {warning.unavailable && t("orderEntry.limitPriceWarning.unavailable")}
        {warning.crossing &&
          t("orderEntry.limitPriceWarning.crossing", {
            price: figures.price,
            markPrice: figures.markPrice,
            distance: figures.distance,
          })}
        {warning.far &&
          t("orderEntry.limitPriceWarning.far", {
            price: figures.price,
            markPrice: figures.markPrice,
            distance: figures.distance,
          })}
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
