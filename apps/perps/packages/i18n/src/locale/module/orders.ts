export const orders = {
  "orders.orderHistory": "Order history",
  "orders.olderNotListed":
    "Older orders are not listed here. This list shows your most recent orders.",

  "orders.status.pending": "Pending",
  "orders.status.filled": "Filled",
  "orders.status.partialFilled": "Partial filled",
  "orders.status.canceled": "Canceled",
  "orders.status.rejected": "Rejected",
  "orders.status.incomplete": "Incomplete",
  "orders.status.completed": "Completed",

  "orders.status.opened.toast.title": "Order opened",
  "orders.status.filled.toast.title": "Order filled",
  "orders.status.canceled.toast.title": "Order canceled",
  "orders.toast.placed": "{{side}} {{quantity}} {{market}} order placed.",
  "orders.toast.filled": "{{side}} {{quantity}} {{market}} filled.",
  "orders.toast.reduceOnlyFilled":
    "{{side}} {{quantity}} {{market}} reduce order filled.",
  "orders.toast.sent": "{{side}} {{market}} order sent.",
  "orders.toast.nothingFilled": "{{side}} {{market}} nothing filled.",
  "orders.toast.filledQuantity":
    "{{side}} {{filledQuantity}} of {{quantity}} {{market}} filled.",
  "orders.toast.reduceOnlyFilledQuantity":
    "{{side}} {{filledQuantity}} of {{quantity}} {{market}} reduce order filled.",
  "orders.toast.canceled": "{{side}} {{quantity}} {{market}} order canceled.",
  "orders.status.rejected.toast.title": "Order rejected",
  "orders.status.replaced.toast.title": "Order edited",

  "orders.status.scaledSubOrderOpened.toast.title":
    "Scale order: sub-order opened",
  "orders.trailingStop.activated": "Trailing order activated",

  "orders.column.fill&Quantity": "Filled / Quantity",
  "orders.column.orderTime": "Order time",
  "orders.column.hidden": "Hidden",

  "orders.editOrder": "Edit order",
  "orders.editOrder.replaces":
    "Changing this order cancels it and places a replacement. Your wallet asks twice, and the replacement goes to the back of the queue.",
  "orders.editOrder.filled":
    "{{quantity}} was filled before the replacement was placed.",
  "orders.editOrder.cancelledDuring":
    "The old order was cancelled. {{quantity}} filled while it was cancelling, so no replacement was placed. Confirm again to place the values you entered.",
  "orders.editOrder.partFilled":
    "{{quantity}} is already filled. Quantity starts with the amount still open.",
  "orders.editOrder.updated":
    "Order updated: {{side}} {{quantity}} {{market}} at {{price}}.",
  "orders.editOrder.updatedStop":
    "Order updated: {{side}} {{quantity}} {{market}} at {{price}}, trigger {{trigger}}.",
  "order.edit.confirm.quantity":
    "You agree changing the quantity of {{base}}-PERP order to <0>{{value}}</0>.",
  "order.edit.confirm.price":
    "You agree changing the price of {{base}}-PERP order to <0>{{value}}</0>.",
  "order.edit.confirm.triggerPrice":
    "You agree changing the trigger price of {{base}}-PERP order to <0>{{value}}</0>.",
  "order.edit.confirm.callbackValue":
    "You agree changing the callback value of {{base}}-PERP order to <0>{{value}}</0>.",
  "order.edit.confirm.callbackRate":
    "You agree changing the callback rate of {{base}}-PERP order to <0>{{value}}</0>.",

  "orders.cancelOrder": "Cancel order",
  "orders.cancelOrder.description":
    "Are you sure you want to cancel your pending order.",

  "orders.cancelAll": "Cancel all",
  "orders.pending.cancelAll": "Cancel all pending orders",
  "orders.pending.cancelAll.description":
    "Are you sure you want to cancel all of your pending orders?",
  "orders.tpsl.cancelAll": "Cancel all TP/SL orders",
  "orders.tpsl.cancelAll.description":
    "Are you sure you want to cancel all of your TP/SL orders?",

  "orders.cancelAll.ofSymbol": "Cancel all of {{symbol}}",
  "orders.pending.cancelAll.forSymbol":
    "Cancel all pending orders for {{symbol}}",
  "orders.pending.cancelAll.forSymbol.description":
    "Are you sure you want to cancel all pending orders for {{symbol}}?",
  "orders.tpsl.cancelAll.forSymbol": "Cancel all TP/SL orders for {{symbol}}",
  "orders.tpsl.cancelAll.forSymbol.description":
    "Are you sure you want to cancel all TP/SL orders for {{symbol}}?",
  "orders.cancelAll.confirmation_one":
    "{{count}} order will be cancelled. Each order requires a wallet confirmation.",
  "orders.cancelAll.confirmation_other":
    "{{count}} orders will be cancelled. Each order requires a wallet confirmation.",
  "orders.cancelAll.success_one": "{{count}} order cancelled.",
  "orders.cancelAll.success_other": "{{count}} orders cancelled.",

  "orders.price.greaterThan": "Price can not be greater than {{max}} USDL.",
  "orders.price.lessThan": "Price can not be less than {{min}} USDL.",

  "orders.quantity.lessThan": "Quantity should be less than {{quantity}}",
  "orders.quantity.lessThanPosition":
    "Quantity should be less than position quantity : {{quantity}}",

  "orders.history.renew": "Renew",
  "orders.history.renew.confirm.title": "Renew order",
  "orders.history.renew.confirm.description":
    "You are renewing a {{side}} order for {{quantity}} {{market}} at {{price}} with {{leverage}}x leverage. It will use {{collateral}} USDL as collateral. {{wallet}}",
  "orders.history.renew.confirm.wallet":
    "Up to {{amount}} USDL will leave your wallet.",
  "orders.history.renew.confirm.margin": "No funds will leave your wallet.",

  "orders.download.tooltip":
    "The downloaded data will reflect only the applied filters (e.g., status, time, side, and pagination) and may not include all records.",
};

export type Orders = typeof orders;
