export const getSharePositionSide = (order: {
  side?: string;
  reduce_only?: boolean;
}): "LONG" | "SHORT" => {
  const isBuy = String(order.side).toUpperCase() === "BUY";
  const isLong = order.reduce_only ? !isBuy : isBuy;
  return isLong ? "LONG" : "SHORT";
};
