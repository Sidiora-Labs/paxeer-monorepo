import { formatUnits } from "viem";
import { FundingNotice, type Terms } from "../../nativeFunding";
import { useRegionBlock } from "@paxeer-network/paxeer-backend/region";
import { PauseWarning } from "@paxeer-network/ui/marketPause";
import {
  useMarketPause,
  canReduceAtLimit,
} from "@paxeer-network/paxeer-backend/marketPause";
import { tokenDisplayName } from "@paxeer-network/utils";
import { FC, ReactNode, useMemo } from "react";
import { useMarkPriceBySymbol } from "@paxeer-network/hooks";
import { useLocalStorage } from "@paxeer-network/hooks";
import { usePositionStream } from "@paxeer-network/hooks";
import { i18n, useTranslation } from "@paxeer-network/i18n";
import {
  BBOOrderType,
  API,
  MarginMode,
  OrderSide,
  OrderType,
  PositionType,
} from "@paxeer-network/types";
import { PaxeerNetworkOrder } from "@paxeer-network/types";
import {
  Badge,
  Button,
  Checkbox,
  cn,
  cue,
  Divider,
  Flex,
  Grid,
  registerSimpleDialog,
  Text,
  textVariants,
} from "@paxeer-network/ui";
import { Decimal, getBBOType } from "@paxeer-network/utils";
import { isBBOOrder } from "../../utils";
import { SymbolBadge } from "../symbolBadge";
import { getLimitPriceWarning } from "./limitPriceWarningRules";
import { LimitPriceWarningText } from "./limitPriceWarning";

import { PriceGapWarning } from "../PriceGapWarning";
import { MIN_PRESS_INTERVAL, usePriceGap } from "../../hooks/usePriceGap";

type OrderConfirmDialogProps = {
  gapPressedAt?: number;
  gapVisible?: boolean;
  order: PaxeerNetworkOrder & {
    native_quote_review?: {
      terms?: Terms;
      boundPrice: number;
      toleranceBps: number;
      estimated: boolean;
      closeOnly: boolean;
      walletFunding: boolean;
    } | null;
    native_quote_pending?: boolean;
  };
  symbolInfo: API.SymbolExt;
  onConfirm: () => void;
  onCancel: () => void;
};

export const OrderConfirmDialog = (props: OrderConfirmDialogProps) => {
  const { symbolInfo, order, onConfirm, onCancel } = props;
  const terms = order.native_quote_review?.terms;
  const fixed = terms?.funding.source === "wallet";
  const { quote, quote_dp, base_dp } = symbolInfo;
  const { side, order_type, order_type_ext, level, symbol } = order;
  const orderMarginMode = (order as { margin_mode?: MarginMode }).margin_mode;
  const { regionBlocked, regionReason } = useRegionBlock(
    order.reduce_only ? "reduce" : "open",
  );
  const { t } = useTranslation();
  const liveMarkPrice = useMarkPriceBySymbol(symbol);
  const limitPriceWarning = getLimitPriceWarning({
    orderType: order_type,
    side,
    orderPrice: order.order_price,
    markPrice: liveMarkPrice || (order as { markPrice?: number }).markPrice,
  });
  const gap = usePriceGap(symbol, side, limitPriceWarning, props.gapVisible);
  const [{ rows: positions }] = usePositionStream(symbol);
  const position = useMemo(
    () =>
      positions?.find(
        (row) =>
          row.symbol === symbol &&
          (row.margin_mode ?? MarginMode.CROSS) ===
            (orderMarginMode ?? MarginMode.CROSS),
      ),
    [positions, symbol, orderMarginMode],
  );
  const positionQty = position?.position_qty;
  const pause = useMarketPause(symbol);
  const blocked =
    !!pause &&
    !canReduceAtLimit(order_type, order.reduce_only, side, positionQty);

  const [_, setNeedConfirm] = useLocalStorage(
    "paxeerNetwork_order_confirm",
    true,
  );

  const renderPositionType = () => {
    if (order.position_type === PositionType.FULL) {
      return <Text>{t("tpsl.positionType.full")}</Text>;
    }
    return <Text>{t("tpsl.positionType.partial")}</Text>;
  };

  const renderPrice = () => {
    if (fixed && terms)
      return <Text intensity={80}>{formatUnits(terms.price, 18)} USDL</Text>;
    if (
      order_type === OrderType.MARKET ||
      order_type === OrderType.STOP_MARKET
    ) {
      return <Text intensity={80}>{t("common.marketPrice")}</Text>;
    }

    if (isBBOOrder({ order_type, order_type_ext })) {
      const bboType = getBBOType({
        type: order_type_ext!,
        side,
        level,
      });
      const label = {
        [BBOOrderType.COUNTERPARTY1]: t("orderEntry.bbo.counterparty1"),
        [BBOOrderType.COUNTERPARTY5]: t("orderEntry.bbo.counterparty5"),
        [BBOOrderType.QUEUE1]: t("orderEntry.bbo.queue1"),
        [BBOOrderType.QUEUE5]: t("orderEntry.bbo.queue5"),
      }[bboType!];

      return <Text intensity={80}>{label}</Text>;
    }

    return (
      <Text.numeral
        unit={tokenDisplayName(quote)}
        rule="price"
        className="oui-text-base-contrast"
        unitClassName="oui-text-base-contrast-36 oui-ms-1"
        dp={quote_dp}
        padding={false}
      >
        {order.order_price}
      </Text.numeral>
    );
  };

  const renderTPSLPrice = ({
    price,
    isOrderPrice,
    isEnable,
    colorType,
  }: {
    price: string;
    isOrderPrice?: boolean;
    isEnable?: boolean;
    colorType: "TP" | "SL";
  }) => {
    if (!isEnable) {
      return <Text className="oui-text-base-contrast-36">-- USDL</Text>;
    }
    if (!price) {
      if (isOrderPrice) {
        return (
          <Text className="oui-text-base-contrast-36">
            {t("common.marketPrice")}
          </Text>
        );
      }
    }
    return (
      <Text.numeral
        unit={"USDL"}
        rule={"price"}
        className={cn(
          "oui-text-base-contrast",
          colorType === "TP" ? "oui-text-trade-profit" : "oui-text-trade-loss",
        )}
        unitClassName={"oui-text-base-contrast-36 oui-ms-1"}
        dp={quote_dp}
        padding={false}
      >
        {price}
      </Text.numeral>
    );
  };

  const renderTPSLQty = () => {
    if (order.position_type === PositionType.FULL)
      return (
        <Flex justify="between">
          <Text>{t("common.orderQty")}</Text>
          <Text>{t("tpsl.entirePosition")}</Text>
        </Flex>
      );
    if (!positionQty || !order.order_quantity) {
      return null;
    }
    const qty = new Decimal(order.order_quantity);

    return (
      <Flex justify={"between"}>
        <Text>{t("common.orderQty")}</Text>
        <Text.numeral
          rule={"price"}
          dp={base_dp}
          padding={false}
          className="oui-text-base-contrast"
        >
          {qty.toNumber()}
        </Text.numeral>
      </Flex>
    );
  };

  const renderPriceAndTotal = () => {
    if (order_type === OrderType.TRAILING_STOP) {
      const { activated_price, callback_value, callback_rate } = order;

      const callbackView = callback_rate ? (
        <Flex justify={"between"}>
          <Text>{t("orderEntry.trailingRate")}</Text>
          <Text className="oui-text-base-contrast">{callback_rate}%</Text>
        </Flex>
      ) : (
        <OrderItem
          title={t("orderEntry.trailingValue")}
          value={callback_value!}
          unit={tokenDisplayName(quote)}
          dp={quote_dp}
        />
      );
      return (
        <>
          {activated_price && (
            <OrderItem
              title={t("common.triggerPrice")}
              value={activated_price!}
              unit={tokenDisplayName(quote)}
              dp={quote_dp}
            />
          )}
          {callbackView}
        </>
      );
    }

    return (
      <>
        <Flex justify={"between"}>
          <Text>{t("common.price")}</Text>
          {renderPrice()}
        </Flex>
        <OrderItem
          title={t("common.estTotal")}
          value={order.total}
          unit={tokenDisplayName(quote)}
          dp={quote_dp}
        />
      </>
    );
  };

  const header = (
    <Flex
      justify={"between"}
      itemAlign={"start"}
      // 420 dialog on desktop; a bottom sheet below the desktop breakpoint.
      className="oui-orderEntry-orderConfirmDialog-header lg:[.oui-dialog-content:has(&)]:oui-max-w-md max-lg:[.oui-dialog-content:has(&)]:oui-max-w-none max-lg:[.oui-dialog-content:has(&)]:oui-top-auto max-lg:[.oui-dialog-content:has(&)]:oui-bottom-0 max-lg:[.oui-dialog-content:has(&)]:oui-translate-y-0 max-lg:[.oui-dialog-content:has(&)]:oui-rounded-b-none max-lg:[.oui-dialog-content:has(&)]:oui-rounded-t-xl"
    >
      <Flex gap={2} direction="column" itemAlign="start">
        <Text.formatted
          rule={"symbol"}
          formatString="base"
          showIcon
          className="oui-orderConfirmDialog-symbol"
        >
          {order.symbol}
        </Text.formatted>
        <SymbolBadge symbol={order.symbol} />
      </Flex>
      <Flex
        justify={"end"}
        gapX={1}
        className="oui-orderConfirmDialog-header-tags"
      >
        <OrderTypeTag type={fixed ? OrderType.LIMIT : order_type} />
        {side === OrderSide.BUY ? (
          <Badge color={"buy"} size={"sm"}>
            {t("common.buy")}
          </Badge>
        ) : (
          <Badge color={"sell"} size={"sm"}>
            {t("common.sell")}
          </Badge>
        )}
      </Flex>
    </Flex>
  );

  const quantityItem = (
    <Flex justify={"between"}>
      <Text>{t("common.orderQty")}</Text>
      <Text.numeral
        rule={"price"}
        dp={base_dp}
        padding={false}
        className="oui-text-base-contrast"
      >
        {order.order_quantity}
      </Text.numeral>
    </Flex>
  );

  const triggerPriceItem = (order_type === OrderType.STOP_LIMIT ||
    (order_type === OrderType.STOP_MARKET && order.trigger_price)) && (
    <OrderItem
      title={t("common.trigger")}
      value={order.trigger_price}
      unit={tokenDisplayName(quote)}
      dp={quote_dp}
    />
  );

  const tpslTriggerPrice = (order.tp_trigger_price ||
    order.sl_trigger_price) && (
    <>
      <Divider className="oui-my-4" />
      <div
        className={textVariants({
          size: "sm",
          intensity: 54,
          className:
            "oui-w-full oui-flex oui-flex-col oui-gap-2 [&>*]:oui-min-h-8 max-lg:[&>*]:oui-min-h-10",
        })}
      >
        <Text className="oui-text-base-contrast">{renderPositionType()}</Text>
        {renderTPSLQty()}

        <Flex
          direction={"column"}
          justify={"between"}
          itemAlign={"start"}
          className="oui-w-full"
        >
          <Flex
            justify={"between"}
            className="oui-w-full oui-min-h-8 max-lg:oui-min-h-10"
          >
            <Text>{t("tpsl.tpTriggerPrice")}</Text>
            {renderTPSLPrice({
              price: order.tp_trigger_price ?? "",
              isOrderPrice: false,
              isEnable: !!order.tp_trigger_price,
              colorType: "TP",
            })}
          </Flex>
          <Flex
            justify={"between"}
            className="oui-w-full oui-min-h-8 max-lg:oui-min-h-10"
          >
            <Text>{t("tpsl.tpOrderPrice")}</Text>
            {renderTPSLPrice({
              price: order.tp_order_price ?? "",
              isOrderPrice: true,
              isEnable: !!order.tp_trigger_price,
              colorType: "TP",
            })}
          </Flex>
        </Flex>

        <Flex
          direction={"column"}
          justify={"between"}
          itemAlign={"start"}
          className="oui-w-full"
        >
          <Flex
            justify={"between"}
            className="oui-w-full oui-min-h-8 max-lg:oui-min-h-10"
          >
            <Text>{t("tpsl.slTriggerPrice")}</Text>
            {renderTPSLPrice({
              price: order.sl_trigger_price ?? "",
              isOrderPrice: false,
              isEnable: !!order.sl_trigger_price,
              colorType: "SL",
            })}
          </Flex>
          <Flex
            justify={"between"}
            className="oui-w-full oui-min-h-8 max-lg:oui-min-h-10"
          >
            <Text>{t("tpsl.slOrderPrice")}</Text>
            {renderTPSLPrice({
              price: order.sl_order_price ?? "",
              isOrderPrice: true,
              isEnable: !!order.sl_trigger_price,
              colorType: "SL",
            })}
          </Flex>
        </Flex>
      </div>
    </>
  );

  const orderConfirmCheckbox = (
    <Flex
      gapX={2}
      pt={4}
      pb={6}
      className="oui-orderEntry-orderConfirmDialog-disableConfirm"
    >
      <Checkbox
        id="orderConfirm"
        color={"white"}
        className="oui-orderConfirmDialog-disableConfirm-checkbox"
        onCheckedChange={(checked) => {
          setNeedConfirm(!!!checked);
        }}
      />
      <label
        htmlFor="orderConfirm"
        className={textVariants({
          size: "xs",
          intensity: 54,
        })}
      >
        {t("orderEntry.disableOrderConfirm")}
      </label>
    </Flex>
  );

  const buttons = (
    <Grid
      cols={2}
      gapX={2}
      className="oui-orderEntry-orderConfirmDialog-actions"
    >
      <Button
        color={"secondary"}
        size={"lg"}
        className="oui-cancel-btn"
        onClick={() => onCancel()}
      >
        {t("common.cancel")}
      </Button>
      <Button
        size={"lg"}
        disabled={blocked || regionBlocked}
        // Submit carries the side of the order: buy on profit, sell on loss.
        className={cn(
          "oui-confirm-btn",
          (regionBlocked || fixed) &&
            "!oui-whitespace-normal oui-leading-tight",
          side === OrderSide.BUY
            ? "!oui-bg-trade-profit !oui-text-trade-profit-contrast hover:!oui-bg-trade-profit/80 active:!oui-bg-trade-profit/70"
            : "!oui-bg-trade-loss !oui-text-trade-loss-contrast hover:!oui-bg-trade-loss/80 active:!oui-bg-trade-loss/70",
        )}
        onClick={() => {
          if (blocked) return;
          if (
            props.gapPressedAt !== undefined &&
            gap?.adverse &&
            Date.now() - props.gapPressedAt < MIN_PRESS_INTERVAL
          )
            return;
          cue("confirm");
          onConfirm();
        }}
      >
        {regionBlocked
          ? regionReason
          : t(fixed ? "orderEntry.nativeFunding.agree" : "common.confirm")}
      </Button>
    </Grid>
  );

  return (
    <>
      {limitPriceWarning && (
        <LimitPriceWarningText
          warning={limitPriceWarning}
          quoteDp={quote_dp}
          className="oui-mb-3"
        />
      )}
      {header}
      <Divider className="oui-my-4 lg:oui-my-5" />

      <div
        className={textVariants({
          size: "sm",
          intensity: 54,
          // Label/value rows: 32 on desktop, 40 below the desktop breakpoint.
          className:
            "oui-orderEntry-orderConfirmDialog-content oui-flex oui-flex-col [&>*]:oui-min-h-8 max-lg:[&>*]:oui-min-h-10",
        })}
      >
        {quantityItem}
        {triggerPriceItem}

        {renderPriceAndTotal()}
      </div>

      {tpslTriggerPrice}

      {terms && <FundingNotice terms={terms} confirm />}
      {order_type === OrderType.MARKET &&
        !order.reduce_only &&
        (order.native_quote_pending ||
          (order.native_quote_review?.estimated &&
            (order.native_quote_review.closeOnly ||
              !order.native_quote_review.walletFunding))) && (
          <div className="oui-min-h-8 max-lg:oui-min-h-10">
            {order.native_quote_review?.estimated &&
              order.native_quote_review.closeOnly && (
                <Text size="xs" color="warning">
                  {t("orderEntry.nativeFunding.closeBound", {
                    tolerance: (
                      order.native_quote_review.toleranceBps / 100
                    ).toString(),
                  })}
                </Text>
              )}
            {order.native_quote_review?.estimated &&
              !order.native_quote_review.closeOnly &&
              !order.native_quote_review.walletFunding && (
                <Text size="xs" color="warning">
                  {t(
                    side === OrderSide.BUY
                      ? "orderEntry.nativeFunding.boundEstimate"
                      : "orderEntry.nativeFunding.boundEstimateSell",
                    {
                      price: Number(
                        order.native_quote_review.boundPrice,
                      ).toFixed(4),
                      tolerance: (
                        order.native_quote_review.toleranceBps / 100
                      ).toString(),
                    },
                  )}
                </Text>
              )}
          </div>
        )}
      {!terms && (order as any).native_funding?.source === "wallet" && (
        <Text size="xs" intensity={54}>
          {t("orderEntry.nativeFunding.walletAmount", {
            amount: (
              Number((order as any).native_funding.requiredAmount) / 1e6
            ).toFixed(6),
          })}
        </Text>
      )}
      {!terms && orderConfirmCheckbox}

      <PauseWarning symbol={symbol} position={!!positionQty} />
      {gap && (
        <PriceGapWarning key={`${symbol}:${side}:${gap.above}`} gap={gap} />
      )}
      {buttons}
    </>
  );
};

type OrderItemProps = {
  title: ReactNode;
  value: string;
  unit: string;
  dp: number;
};

const OrderItem: FC<OrderItemProps> = (props) => {
  const { title, value, unit, dp } = props;
  return (
    <Flex justify="between">
      <Text>{title}</Text>
      <Text.numeral
        unit={unit}
        rule="price"
        dp={dp}
        padding={false}
        className="oui-text-base-contrast"
        unitClassName="oui-text-base-contrast-36 oui-ms-1"
      >
        {value}
      </Text.numeral>
    </Flex>
  );
};

OrderConfirmDialog.displayName = "OrderConfirmDialog";

const OrderTypeTag = (props: { type: OrderType }) => {
  const { t } = useTranslation();
  const typeStr = useMemo(() => {
    switch (props.type) {
      case OrderType.LIMIT:
        return t("orderEntry.orderType.limit");
      case OrderType.MARKET:
        return t("common.marketPrice");
      case OrderType.STOP_LIMIT:
        return t("orderEntry.orderType.stopLimit");
      case OrderType.STOP_MARKET:
        return t("orderEntry.orderType.stopMarket");
      case OrderType.TRAILING_STOP:
        return t("orderEntry.orderType.trailingStop");
      default:
        return "";
    }
  }, [props.type, t]);

  return (
    <Badge color={"neutral"} size={"sm"}>
      {typeStr}
    </Badge>
  );
};

const Dialog = (
  props: Omit<OrderConfirmDialogProps, "onCancel" | "onConfirm"> & {
    close: () => void;
    resolve: (value?: any) => void;
    reject: (reason?: any) => void;
  },
) => {
  const { close, resolve, reject, ...rest } = props;

  return (
    <OrderConfirmDialog
      {...rest}
      onCancel={() => {
        reject();
        close();
      }}
      onConfirm={() => {
        resolve(true);
        close();
      }}
    />
  );
};

export const orderConfirmDialogId = "orderConfirm";

registerSimpleDialog(orderConfirmDialogId, Dialog, {
  size: "sm",
  title: () => i18n.t("orderEntry.orderConfirm"),
});
