import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import { Decimal } from "@paxeer-network/utils";

type RenewOrder = {
  order_type?: string;
  type?: string;
  order_quantity?: string | number;
  quantity?: string | number;
};

type RenewResult = {
  success?: boolean;
  message?: unknown;
  data?: {
    filled_quantity_known?: boolean;
    filled_quantity?: string | number | null;
  };
};

export function getRenewOrderToast(
  result: RenewResult,
  order: RenewOrder,
):
  | { error: string }
  | { key: string; quantity: string; filledQuantity?: string | number | null } {
  if (!result.success) return { error: errorMessageForDisplay(result) };

  const quantity = String(order.order_quantity ?? order.quantity ?? "");
  const receipt = result.data ?? {};
  const isMarket =
    String(order.order_type ?? order.type ?? "").toUpperCase() === "MARKET";
  const filled = receipt.filled_quantity;
  const hasObservedFill =
    receipt.filled_quantity_known === true &&
    filled !== null &&
    filled !== undefined &&
    Number(filled) > 0;

  if (!isMarket && !hasObservedFill && receipt.filled_quantity_known !== false)
    return { key: "orders.toast.placed", quantity };
  if (receipt.filled_quantity_known === false)
    return { key: "orders.toast.sent", quantity, filledQuantity: filled };
  if (
    filled !== null &&
    filled !== undefined &&
    new Decimal(filled).eq(new Decimal(quantity))
  )
    return { key: "orders.toast.filled", quantity, filledQuantity: filled };
  return {
    key: "orders.toast.filledQuantity",
    quantity,
    filledQuantity: filled,
  };
}
