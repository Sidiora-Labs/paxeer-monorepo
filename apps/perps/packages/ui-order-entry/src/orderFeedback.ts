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

export const successfulOrderFormReset = {
  order_quantity: "",
  total: "",
} as const;

export const canStartOrderSubmit = (inFlight: boolean, isMutating: boolean) =>
  !inFlight && !isMutating;
