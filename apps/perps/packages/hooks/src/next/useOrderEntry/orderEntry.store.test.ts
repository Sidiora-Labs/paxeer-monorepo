import { MarginMode, OrderSide, OrderType } from "@paxeer-network/types";
import { useOrderStore } from "./orderEntry.store";

describe("order entry slippage persistence", () => {
  beforeEach(() => {
    useOrderStore.getState().actions.initOrder("BTC_USDC_PERP", {
      side: OrderSide.BUY,
      order_type: OrderType.MARKET,
      margin_mode: MarginMode.CROSS,
    });
  });

  it.each([0.1, 0.5, 1, 2])(
    "keeps %s through reset and market change",
    (slippage) => {
      const { actions } = useOrderStore.getState();
      actions.updateOrder({ slippage });
      actions.resetOrder();
      expect(useOrderStore.getState().entry.slippage).toBe(slippage);
      actions.initOrder("ETH_USDC_PERP", {
        side: OrderSide.SELL,
        order_type: OrderType.MARKET,
        margin_mode: MarginMode.CROSS,
      });
      expect(useOrderStore.getState().entry.slippage).toBe(slippage);
    },
  );
});
