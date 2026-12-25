import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import { useCallback, useMemo, useState } from "react";
import { useLocalStorage } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { API, OrderEntity, OrderType } from "@paxeer-network/types";
import { AlgoOrderRootType } from "@paxeer-network/types";
import { toast } from "@paxeer-network/ui";
import {
  convertApiOrderTypeToOrderEntryType,
  isStopLimitOrder,
  replacementNotice,
} from "../../../../utils/util";
import { OrderCellState } from "../orderCell.script";
import { useEditOrderEntry } from "./hooks/useEditOrderEntry";
import { useEditOrderMaxQty } from "./hooks/useEditOrderMaxQty";
import { discardNativeOrderReplacement } from "@paxeer-network/paxeer-backend/nativeTrading";

export const useEditSheetScript = (props: {
  state: OrderCellState;
  position?: API.PositionTPSLExt;
  editAlgoOrder: (id: string, order: OrderEntity) => Promise<any>;
  editOrder: (id: string, order: OrderEntity) => Promise<any>;
  onClose: () => void;
}) => {
  const { state, editAlgoOrder, editOrder, position, onClose } = props;
  const { t } = useTranslation();
  const { item: order } = state;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const isAlgoOrder =
    order.algo_order_id !== undefined &&
    order.algo_type !== AlgoOrderRootType.BRACKET;

  const isStopMarket = order?.type === "MARKET" && isAlgoOrder;
  const isTrailingStop = order.algo_type === OrderType.TRAILING_STOP;
  const isStopLimit = isStopLimitOrder(order);

  const showTriggerPrice = (isAlgoOrder || isStopLimit) && !isTrailingStop;

  const orderType = useMemo(
    () => convertApiOrderTypeToOrderEntryType(order),
    [order],
  );

  const [orderConfirm, setOrderConfirm] = useLocalStorage(
    "paxeerNetwork_order_confirm",
    true,
  );

  const maxQty = useEditOrderMaxQty(order, position?.position_qty);

  const {
    formattedOrder,
    setOrderValue,
    markPrice,
    errors,
    validate,
    isChanged,
  } = useEditOrderEntry({
    order,
    orderType,
    maxQty,
  });

  const onCloseDialog = useCallback(() => {
    discardNativeOrderReplacement(
      (order.algo_order_id ?? (order as any).order_id)?.toString(),
    );
    setDialogOpen(false);
  }, [order]);

  const closeSheet = useCallback(() => {
    discardNativeOrderReplacement(
      (order.algo_order_id ?? (order as any).order_id)?.toString(),
    );
    onClose();
  }, [onClose, order]);

  const onSubmit = useCallback(
    async (values: OrderEntity) => {
      let future;
      const isHidden =
        order.visible_quantity !== undefined
          ? order.visible_quantity === 0
          : (order as any).visible !== undefined
            ? (order as any).visible === 0
            : false;

      if (order.order_tag) {
        values.order_tag = order.order_tag;
      }

      if (order.client_order_id) {
        values.client_order_id = order.client_order_id;
      }

      if (order.algo_order_id !== undefined) {
        if (isTrailingStop) {
          if (values.callback_rate) {
            values = {
              ...values,
              callback_rate: (Number(values.callback_rate) / 100).toString(),
            };
          } else if (isStopMarket && "order_price" in values) {
            const { order_price, ...rest } = values;
            values = rest;
          }
        }

        future = editAlgoOrder(order.algo_order_id.toString(), {
          ...values,
        });
      } else {
        future = editOrder((order as any).order_id.toString(), {
          ...values,
          ...(isHidden ? { visible_quantity: 0 } : {}),
        });
      }
      try {
        setSubmitting(true);

        const result = await future;
        const filled = result?.data?.filled_quantity;
        if (result?.data?.replacement_pending) {
          toast.error(
            t("orders.editOrder.cancelledDuring", { quantity: filled }),
          );
          if (result.data.replacement_quantity) {
            setOrderValue("order_quantity", result.data.replacement_quantity);
          }
        } else if (filled && Number(filled) > 0) {
          toast.success(t("orders.editOrder.filled", { quantity: filled }));
        } else {
          const notice = replacementNotice(order, {
            quantity: values.order_quantity ?? order.quantity ?? "",
            price:
              order.type === "MARKET"
                ? t("common.marketPrice")
                : (values.order_price ?? order.price ?? ""),
            triggerPrice: values.trigger_price,
            baseDp: state.base_dp,
            quoteDp: state.quote_dp,
          });
          toast.success(t(notice.key, notice.values));
        }
        if (!result?.data?.replacement_pending) closeSheet();
      } catch (err: any) {
        toast.error(errorMessageForDisplay(err));
      } finally {
        setSubmitting(false);
      }
    },
    [
      editAlgoOrder,
      editOrder,
      isStopMarket,
      isTrailingStop,
      closeSheet,
      order,
      setOrderValue,
    ],
  );

  const onDialogConfirm = () => {
    if (formattedOrder) {
      return onSubmit(formattedOrder as any);
    }
    return Promise.reject();
  };

  const onSheetConfirm = () => {
    void validate()
      .then(() => {
        if (orderConfirm) {
          setDialogOpen(true);
        } else {
          // @ts-ignore
          return onSubmit(formattedOrder);
        }
      })
      .catch((error) => {
        const messages =
          error && typeof error === "object"
            ? Object.values(error as Record<string, unknown>)
                .map((item) =>
                  item && typeof item === "object" && "message" in item
                    ? String((item as { message: unknown }).message)
                    : undefined,
                )
                .filter((message): message is string => Boolean(message))
            : [];
        const message = messages.length
          ? messages.join(" ")
          : error instanceof Error
            ? error.message
            : errorMessageForDisplay(error);
        toast.error(message);
      });
  };

  return {
    ...state,
    markPrice,
    isStopMarket,
    isStopLimit,
    isTrailingStop,
    showTriggerPrice,
    formattedOrder,
    setOrderValue,
    maxQty,
    onClose: closeSheet,
    onSheetConfirm,
    errors,
    isChanged,
    dialogOpen,
    setDialogOpen,
    onDialogConfirm,
    onCloseDialog,
    submitting,

    orderConfirm,
    setOrderConfirm,
  };
};

export type EditSheetState = ReturnType<typeof useEditSheetScript>;
