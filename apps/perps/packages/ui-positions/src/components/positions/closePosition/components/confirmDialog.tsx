import { PauseWarning } from "@paxeer-network/ui/marketPause";
import { useMarketPause } from "@paxeer-network/paxeer-backend/marketPause";
import { FC, useMemo } from "react";
import { useMarkPriceBySymbol } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import {
  getLimitPriceWarning,
  getLimitPriceWarningMessage,
} from "@paxeer-network/hooks";
import { OrderEntity, OrderSide } from "@paxeer-network/types";
import {
  Button,
  Text,
  CloseIcon,
  Flex,
  Divider,
  Badge,
  ThrottledButton,
  Box,
  useSubmissionWaiting,
} from "@paxeer-network/ui";
import { commify, commifyOptional, Decimal } from "@paxeer-network/utils";
import { SymbolBadge } from "../../desktop/symbolBadge";

export const ConfirmHeader: FC<{
  onClose?: () => void;
  title: string;
  hideCloseIcon?: boolean;
}> = (props) => {
  const { hideCloseIcon = false } = props;
  return (
    <div className="oui-relative oui-flex oui-min-h-control-sm oui-w-full oui-items-center oui-font-semibold oui-text-base-contrast oui-border-b oui-border-line-4 oui-pb-4 oui-pe-10">
      <Text size={"lg"}>{props.title}</Text>
      {!hideCloseIcon && (
        <button
          onClick={props.onClose}
          className="oui-absolute oui-end-0 oui-top-0 oui-flex oui-size-8 oui-items-center oui-justify-center oui-rounded-full oui-bg-base-6 oui-text-base-contrast-54 hover:oui-bg-base-5 hover:oui-text-base-contrast"
        >
          <CloseIcon size={16} color="inherit" opacity={1} />
        </button>
      )}
    </div>
  );
};

export const ConfirmFooter: FC<{
  onConfirm?: () => Promise<any>;
  onCancel?: () => void;
  submitting?: boolean;
  disabled?: boolean;
}> = (props) => {
  const { t } = useTranslation();
  const { slow, walletRequested } = useSubmissionWaiting(!!props.submitting);

  return (
    <Flex
      direction="column"
      id="oui-positions-confirm-footer"
      gap={2}
      width={"100%"}
      className="oui-mt-4 max-lg:[&>button]:!oui-h-control-lg max-lg:[&>button]:!oui-text-base"
    >
      {props.submitting && !walletRequested && (
        <Text className="oui-text-xs oui-text-base-contrast-54">
          {t(slow ? "orderEntry.networkSlow" : "orderEntry.networkWaiting")}
        </Text>
      )}
      <Flex
        gap={2}
        width="100%"
        className="max-lg:[&>button]:!oui-h-control-lg max-lg:[&>button]:!oui-text-base"
      >
        <Button
          id="oui-positions-confirm-footer-cancel-button"
          color={"secondary"}
          fullWidth
          onClick={props.onCancel}
          size="md"
        >
          {t("common.cancel")}
        </Button>
        <ThrottledButton
          id="oui-positions-confirm-footer-confirm-button"
          onClick={props.onConfirm}
          fullWidth
          loading={props.submitting}
          disabled={props.disabled}
          size="md"
          color="danger"
        >
          {t("common.confirm")}
        </ThrottledButton>
      </Flex>
    </Flex>
  );
};

export const OrderDetail = (props: {
  quantity: any;
  price: any;
  side: OrderSide;
  quoteDp: number;
  className?: string;
}) => {
  const { quantity, price, quoteDp, side } = props;
  const { t } = useTranslation();

  const total = useMemo(() => {
    if (price && quantity) {
      return new Decimal(price)
        .mul(quantity)
        .toFixed(quoteDp, Decimal.ROUND_DOWN);
    }
    return "--";
  }, [price, quantity]);

  return (
    <Flex
      direction={"column"}
      gap={1}
      width={"100%"}
      className="oui-text-sm oui-text-base-contrast-54"
      py={4}
    >
      <Flex justify={"between"} width={"100%"} gap={1}>
        <Text>{t("common.qty")}</Text>
        <Text color={side === OrderSide.BUY ? "success" : "danger"}>
          {quantity}
        </Text>
      </Flex>
      <Flex justify={"between"} width={"100%"} gap={1}>
        <Text>{t("common.price")}</Text>
        <Text.formatted
          intensity={98}
          suffix={<Text intensity={54}>USDL</Text>}
        >
          {price}
        </Text.formatted>
      </Flex>
      <Flex justify={"between"} width={"100%"} gap={1}>
        <Text>{t("common.notional")}</Text>
        <Text.formatted
          intensity={98}
          suffix={<Text intensity={54}>USDL</Text>}
        >
          {total}
        </Text.formatted>
      </Flex>
    </Flex>
  );
};

export const MarketCloseConfirm: FC<{
  base?: string;
  quantity?: string;
  onClose?: () => void;
  close?: () => void;
  onConfirm?: () => Promise<any>;
  submitting?: boolean;
  hideCloseIcon?: boolean;
  classNames?: {
    root?: string;
  };
}> = (props) => {
  const { t } = useTranslation();

  const pause = useMarketPause(props.base ?? "");
  const onCancel = () => {
    const func = props?.onClose ?? props.close;
    func?.();
  };
  return (
    <Flex direction={"column"} className={props.classNames?.root}>
      <ConfirmHeader
        onClose={onCancel}
        title={t("positions.marketClose")}
        hideCloseIcon={props.hideCloseIcon}
      />
      <Text intensity={54} size="sm" className="oui-my-6">
        {t("positions.marketClose.description", {
          quantity: commifyOptional(props.quantity),
          base: props.base,
        })}
      </Text>
      <PauseWarning symbol={props.base ?? ""} position />
      <ConfirmFooter
        disabled={!!pause}
        onCancel={onCancel}
        onConfirm={async () => {
          if (pause) return;
          await props.onConfirm?.();
          onCancel();
        }}
        submitting={props.submitting}
      />
    </Flex>
  );
};

export const LimitConfirmDialog: FC<{
  base: string;
  quantity: string;
  price: string;
  onClose?: () => void;
  onConfirm: () => Promise<any>;
  order: OrderEntity;
  submitting: boolean;
  quoteDp?: number;
  hideCloseIcon?: boolean;
}> = (props) => {
  const { order, quoteDp, quantity, price } = props;
  const { side } = order;
  const { t } = useTranslation();
  const liveMarkPrice = useMarkPriceBySymbol(order.symbol);
  const warning = getLimitPriceWarning({
    orderType: "LIMIT",
    side,
    orderPrice: price,
    markPrice: liveMarkPrice || (order as any).mark_price,
  });

  const onCancel = () => {
    props.onClose?.();
  };

  return (
    <>
      <ConfirmHeader
        onClose={onCancel}
        title={t("positions.limitClose")}
        hideCloseIcon={props.hideCloseIcon}
      />
      <Box mt={6}>
        <Text intensity={54} size="sm">
          {t("positions.limitClose.description", {
            quantity: commify(props.quantity),
            base: props.base,
          })}
        </Text>
      </Box>

      <Flex gap={2} mb={4} mt={6} justify={"between"} itemAlign={"center"}>
        <Text.formatted
          rule="symbol"
          formatString="base"
          size="base"
          showIcon
          suffix={<SymbolBadge symbol={order.symbol} />}
        >
          {order.symbol}
        </Text.formatted>
        <Flex gap={1}>
          <Badge color="neutral" size="xs">
            {t("orderEntry.orderType.limit")}
          </Badge>
          <Badge
            color={side === OrderSide.BUY ? "success" : "danger"}
            size="xs"
          >
            {side === OrderSide.BUY ? t("common.buy") : t("common.sell")}
          </Badge>
        </Flex>
      </Flex>

      <Divider className="oui-w-full" />

      <OrderDetail
        className="oui-text-sm"
        price={price}
        quantity={quantity}
        side={order.side}
        quoteDp={quoteDp ?? 2}
      />
      {warning &&
        (() => {
          const message = getLimitPriceWarningMessage(warning, quoteDp);
          if (!message) return null;
          return (
            <Text size="xs" color="warning">
              {message.key === "unavailable"
                ? t("orderEntry.limitPriceWarning.unavailable")
                : t(
                    `orderEntry.limitPriceWarning.${message.key}` as any,
                    message.values,
                  )}
            </Text>
          );
        })()}
      <ConfirmFooter
        onCancel={onCancel}
        onConfirm={props.onConfirm}
        submitting={props.submitting}
      />
    </>
  );
};
