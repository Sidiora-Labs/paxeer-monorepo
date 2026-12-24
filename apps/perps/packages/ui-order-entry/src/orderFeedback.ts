import { OrderType } from "@paxeer-network/types";
import { Decimal } from "@paxeer-network/utils";

export const getOrderSuccessToastKey = (order: {
  order_type?: OrderType;
  reduce_only?: boolean;
}) => {
  if (order.order_type !== OrderType.MARKET)
    return "orders.toast.placed" as const;
  return order.reduce_only
    ? ("orders.toast.reduceOnlyFilled" as const)
    : ("orders.toast.filled" as const);
};

export type ReceiptOrderFeedback = {
  filled_quantity_known?: boolean;
  filled_quantity?: string | null;
};

export function getReceiptOrderToastKey(
  order: { reduce_only?: boolean; order_quantity?: string | number },
  receipt: ReceiptOrderFeedback,
) {
  if (!receipt.filled_quantity_known) return "orders.toast.sent" as const;
  if (
    receipt.filled_quantity !== null &&
    receipt.filled_quantity !== undefined &&
    order.order_quantity !== undefined &&
    new Decimal(receipt.filled_quantity).eq(new Decimal(order.order_quantity))
  )
    return order.reduce_only
      ? ("orders.toast.reduceOnlyFilled" as const)
      : ("orders.toast.filled" as const);
  return order.reduce_only
    ? ("orders.toast.reduceOnlyFilledQuantity" as const)
    : ("orders.toast.filledQuantity" as const);
}

export const successfulOrderFormReset = {
  order_quantity: "",
  total: "",
} as const;

export const canStartOrderSubmit = (inFlight: boolean, isMutating: boolean) =>
  !inFlight && !isMutating;
