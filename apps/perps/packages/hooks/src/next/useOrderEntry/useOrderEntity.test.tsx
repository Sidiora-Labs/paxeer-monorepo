import { renderHook } from "@testing-library/react-hooks";
import { OrderSide, OrderType } from "@paxeer-network/types";
import { useOrderEntity } from "./useOrderEntity";

jest.mock("../../paxeer-network/useMarkPrice/useMarkPriceStore", () => ({
  useMarkPriceBySymbol: () => 2.95,
}));
jest.mock("../../paxeer-network/useSymbolsInfo", () => ({
  useSymbolsInfo: () => ({
    PERP_ETH_USDC: () => ({
      quote_min: 0,
      quote_max: 100000,
      quote_dp: 2,
      base_min: 0.0001,
      base_dp: 4,
      min_notional: 10,
      base_tick: 0.0001,
      quote_tick: 0.01,
    }),
  }),
}));
jest.mock("./helper", () => ({
  getOrderCreator: () => ({
    validate: async () => {
      throw new Error("validation failed");
    },
    create: jest.fn(),
  }),
}));

test("validation rejects when a validator throws", async () => {
  const { result } = renderHook(() =>
    useOrderEntity({
      symbol: "PERP_ETH_USDC",
      order_type: OrderType.LIMIT,
      side: OrderSide.BUY,
      order_price: "2.5",
      order_quantity: "10",
    }),
  );

  await expect(result.current.validate()).rejects.toThrow("validation failed");
});
