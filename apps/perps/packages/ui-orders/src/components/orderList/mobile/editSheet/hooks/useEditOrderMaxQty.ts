import { useMemo, useSyncExternalStore } from "react";
import { useMaxQty } from "@paxeer-network/hooks";
import { API, MarginMode, OrderSide } from "@paxeer-network/types";
import {
  getNativeSnapshot,
  subscribeNativeSnapshot,
} from "@paxeer-network/paxeer-backend/runtime";
import {
  nativeFormLeverage,
  toNativeSymbol,
} from "@paxeer-network/paxeer-backend/nativeMetadata";
import { nativeOrderCapacity } from "@paxeer-network/paxeer-backend/nativeOrderPlan";
import { highestPerpsFeeTier } from "@paxeer-network/paxeer-backend/core/perps/feeTier";
import { openOrderQuantity } from "../../../editOrderQuantity";

export function useEditOrderMaxQty(
  order: API.AlgoOrderExt,
  positionQty?: number,
) {
  const { reduce_only } = order;

  const maxQty = useMaxQty(order.symbol, order.side as OrderSide, {
    reduceOnly: reduce_only,
    marginMode: order.margin_mode ?? MarginMode.CROSS,
  });
  const native = useSyncExternalStore(
    subscribeNativeSnapshot,
    getNativeSnapshot,
    getNativeSnapshot,
  );
  const nativeMarket = native.markets.find(
    (row) => row.symbol === toNativeSymbol(order.symbol),
  );
  const nativeMaxQty = nativeMarket
    ? nativeOrderCapacity(
        native.freeCollateral,
        native.walletBalances.USDC,
        nativeFormLeverage(native, order.symbol),
        native.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
        Number(order.price) || nativeMarket.mark_price,
      ).maxQty
    : undefined;

  return useMemo(() => {
    if (reduce_only) {
      return Math.abs(positionQty ?? 0);
    }
    return openOrderQuantity(order) + Math.abs(nativeMaxQty ?? maxQty);
  }, [order, maxQty, nativeMaxQty, reduce_only, positionQty]);
}
