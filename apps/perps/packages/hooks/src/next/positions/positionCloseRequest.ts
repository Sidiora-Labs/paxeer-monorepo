import { API } from "@paxeer-network/types";

export function buildPositionCloseRequest(
  body: any,
  position: API.PositionExt,
  slippage?: number,
) {
  return {
    ...body,
    native_position_id: (
      position as API.PositionExt & { position_id?: string | number }
    ).position_id,
    native_close_all:
      Number(body.order_quantity) === Math.abs(position.position_qty),
    ...(slippage === undefined ? {} : { slippage }),
  };
}
