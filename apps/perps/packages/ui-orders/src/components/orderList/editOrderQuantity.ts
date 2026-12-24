type OrderWithFills = {
  quantity: number;
  total_executed_quantity?: number;
  native_remaining_quantity?: boolean;
};

/** Edit quantities represent the amount still open on a partially filled order. */
export function openOrderQuantity(order: OrderWithFills): number {
  if (order.native_remaining_quantity) return order.quantity;
  const executed = Number(order.total_executed_quantity ?? 0);
  if (!Number.isFinite(executed) || executed <= 0) return order.quantity;
  return Math.max(0, order.quantity - executed);
}
