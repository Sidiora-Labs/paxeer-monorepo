import { OrderType } from "@paxeer-network/types";

export const getPositionCloseToastKey = ({
  type,
  quantity,
  positionQuantity,
}: {
  type: OrderType;
  quantity: number;
  positionQuantity: number;
}) => {
  if (type === OrderType.LIMIT) return "positions.toast.closePlaced" as const;
  return Math.abs(quantity) === Math.abs(positionQuantity)
    ? ("positions.toast.closed" as const)
    : ("positions.toast.reduced" as const);
};
