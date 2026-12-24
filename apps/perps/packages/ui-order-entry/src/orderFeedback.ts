import { OrderType } from "@paxeer-network/types";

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
  order: { reduce_only?: boolean },
  receipt: ReceiptOrderFeedback,
) {
  if (!receipt.filled_quantity_known) return "orders.toast.sent" as const;
  if (!receipt.filled_quantity || Number(receipt.filled_quantity) <= 0)
    return "orders.toast.nothingFilled" as const;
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
