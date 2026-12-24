import { act, renderHook } from "@testing-library/react";
import {
  AlgoOrderRootType,
  OrderEntity,
  OrderSide,
  OrderStatus,
  OrderType,
} from "@paxeer-network/types";
import { createMockSymbolConfig } from "../../services/orderCreator/__test__/testHelpers";
import { useOrderStream } from "./useOrderStream";

const mockUpdateAlgoOrder = jest.fn().mockResolvedValue({ success: true });
const mockSymbolInfo = createMockSymbolConfig();
let mockOrders: any[];
let mockPlainOrders: any[] = [];
let mockMarkPrice: number;
const mockMutate = jest.fn().mockResolvedValue(undefined);

jest.mock("../../provider/dataCenter/dataCenterContext", () => ({
  useDataCenterContext: () => ({}),
}));
jest.mock("../../useMutation", () => ({
  useMutation: () => [mockUpdateAlgoOrder, {}],
}));
// each list is paged by the key's size and page, as the native client does
jest.mock("../../usePrivateInfiniteQuery", () => ({
  usePrivateInfiniteQuery: (key: any) => {
    const [size, setSize] = require("react").useState(1);
    const data: any[] = [];
    let previous: any = null;
    for (let index = 0; key && index < size; index++) {
      const url: string | null = key(index, previous);
      if (!url) break;
      const list = url.includes("/algo/orders") ? mockOrders : mockPlainOrders;
      const search = new URL(url, "http://localhost").searchParams;
      const [perPage, page] = [
        Number(search.get("size")),
        Number(search.get("page")),
      ];
      previous = {
        rows: list.slice((page - 1) * perPage, page * perPage),
        meta: {
          total: list.length,
          current_page: page,
          records_per_page: perPage,
        },
      };
      data.push(previous);
    }
    return { data, size, setSize, mutate: mockMutate };
  },
}));
jest.mock("../useMarkPricesStream", () => ({
  useMarkPricesStream: () => ({ data: { PERP_ETH_USDC: mockMarkPrice } }),
}));
jest.mock("../useSymbolsInfo", () => ({
  useSymbolsInfo: () => ({ PERP_ETH_USDC: () => mockSymbolInfo }),
}));

const createOrder = (fullPosition = false) => ({
  algo_order_id: 10,
  algo_type: fullPosition
    ? AlgoOrderRootType.POSITIONAL_TP_SL
    : AlgoOrderRootType.TP_SL,
  symbol: "PERP_ETH_USDC",
  is_triggered: false,
  child_orders: [
    {
      algo_order_id: 11,
      parent_algo_order_id: 10,
      root_algo_order_id: 10,
      algo_type: "TAKE_PROFIT",
      type: OrderType.LIMIT,
      side: OrderSide.SELL,
      quantity: 1,
      trigger_price: 4100,
      price: 4130,
      is_activated: true,
      is_triggered: false,
    },
  ],
});

describe("useOrderStream TP/SL updates", () => {
  beforeEach(() => {
    mockMutate.mockClear();
    jest.clearAllMocks();
    mockOrders = [createOrder()];
    mockMarkPrice = 4000;
  });

  it.each([undefined, "4120"])(
    "preserves partial-position quantity when the new price is %s",
    async (price) => {
      const { result } = renderHook(() => useOrderStream({}));
      await act(async () => {
        await result.current[1].updateAlgoOrder("11", {
          order_quantity: "2",
          order_price: price,
        } as OrderEntity);
      });
      expect(mockUpdateAlgoOrder).toHaveBeenCalledWith({
        order_id: 10,
        child_orders: [
          { order_id: 11, quantity: 2, ...(price && { price: 4120 }) },
        ],
      });
    },
  );

  it("omits quantities when editing an entire-position leg", async () => {
    mockOrders = [createOrder(true)];
    const { result } = renderHook(() => useOrderStream({}));
    await act(async () => {
      await result.current[1].updateAlgoOrder("11", {
        order_quantity: "2",
        order_price: "4120",
      } as OrderEntity);
    });
    expect(mockUpdateAlgoOrder).toHaveBeenCalledWith({
      order_id: 10,
      child_orders: [{ order_id: 11, price: 4120 }],
    });
  });

  it.each([
    { fullPosition: false, parentTriggered: true, childTriggered: false },
    { fullPosition: true, parentTriggered: true, childTriggered: false },
    { fullPosition: false, parentTriggered: false, childTriggered: true },
  ])("allows triggered Limit price edits with %j", async (state) => {
    mockOrders = [createOrder(state.fullPosition)];
    mockOrders[0].is_triggered = state.parentTriggered;
    mockOrders[0].child_orders[0].is_triggered = state.childTriggered;
    mockMarkPrice = 4110;
    const { result } = renderHook(() => useOrderStream({}));
    await act(async () => {
      await result.current[1].updateAlgoOrder("11", {
        order_type: OrderType.LIMIT,
        order_price: "4120",
        trigger_price: "4100.00",
      } as OrderEntity);
    });
    expect(mockUpdateAlgoOrder).toHaveBeenCalledWith({
      order_id: 10,
      child_orders: [{ order_id: 11, price: 4120 }],
    });
  });

  it("uses the TP/SL parent stage for nested Bracket updates", async () => {
    const parent = createOrder();
    parent.is_triggered = true;
    parent.child_orders[0].root_algo_order_id = 20;
    mockOrders = [
      {
        algo_order_id: 20,
        algo_type: AlgoOrderRootType.BRACKET,
        symbol: parent.symbol,
        child_orders: [parent],
      },
    ];
    mockMarkPrice = 4110;
    const { result } = renderHook(() => useOrderStream({}));
    await act(async () => {
      await result.current[1].updateTPSLOrder(20, [
        { order_id: 10, child_orders: [{ order_id: 11, price: 4120 }] },
      ]);
    });
    expect(mockUpdateAlgoOrder).toHaveBeenCalledWith({
      order_id: 20,
      child_orders: [
        { order_id: 10, child_orders: [{ order_id: 11, price: 4120 }] },
      ],
    });
  });

  it.each([
    { triggered: false, price: "4120", trigger: "4100" },
    { triggered: true, price: "4120", trigger: "4090" },
    { triggered: true, price: "0", trigger: "4100" },
    { triggered: true, price: "100", trigger: "4100" },
  ])(
    "retains price validation for %j",
    async ({ triggered, price, trigger }) => {
      mockOrders[0].is_triggered = triggered;
      mockMarkPrice = 4110;
      const { result } = renderHook(() => useOrderStream({}));
      await act(async () => {
        await expect(
          result.current[1].updateAlgoOrder("11", {
            order_price: price,
            trigger_price: trigger,
          } as OrderEntity),
        ).rejects.toThrow();
      });
      expect(mockUpdateAlgoOrder).not.toHaveBeenCalled();
    },
  );
});

// the same stop-limit order as each list returns it
const plainStopLimit = (order_id: any, algo_order_id: any) => ({
  order_id,
  algo_order_id,
  symbol: "PERP_ETH_USDC",
  side: OrderSide.BUY,
  type: OrderType.LIMIT,
  algo_type: AlgoOrderRootType.STOP,
  quantity: 1,
  price: 3900,
  trigger_price: 3950,
  status: "NEW",
});
const triggerStopLimit = (order_id: any, algo_order_id: any) => {
  const { status, ...row } = plainStopLimit(order_id, algo_order_id);
  return { ...row, algo_status: status };
};
const ids = (orders: any[] | null) =>
  orders?.map((order) => [order.order_id ?? null, order.algo_order_id ?? null]);

describe("useOrderStream joins the plain and trigger order lists", () => {
  beforeEach(() => {
    mockMarkPrice = 4000;
  });
  afterEach(() => {
    mockPlainOrders = [];
  });

  it("lists a stop-limit order returned by both lists once, as the plain list's row", () => {
    mockPlainOrders = [plainStopLimit(101, 201)];
    mockOrders = [triggerStopLimit(101, 201)];
    const { result } = renderHook(() => useOrderStream({}));
    const [orders, { total }] = result.current;
    expect(ids(orders)).toEqual([[101, 201]]);
    expect(total).toBe(1);
    expect(orders?.[0]).toMatchObject({ status: "NEW" });
    expect(orders?.[0]).not.toHaveProperty("algo_status");
  });

  it.each([
    { shared: "order_id", other: [101, 202] },
    { shared: "algo_order_id", other: [102, 201] },
  ])(
    "keeps two orders that share only the $shared beside a listed-once duplicate",
    ({ other: [orderId, algoOrderId] }) => {
      mockPlainOrders = [plainStopLimit(101, 201), plainStopLimit(103, 203)];
      mockOrders = [
        triggerStopLimit(103, 203),
        triggerStopLimit(orderId, algoOrderId),
      ];
      const { result } = renderHook(() => useOrderStream({}));
      expect(ids(result.current[0])).toEqual([
        [101, 201],
        [103, 203],
        [orderId, algoOrderId],
      ]);
    },
  );

  it("keeps a TP/SL trigger row without an order id beside a plain row", () => {
    mockPlainOrders = [plainStopLimit(7, 10), plainStopLimit(103, 203)];
    mockOrders = [createOrder(), triggerStopLimit(103, 203)];
    const { result } = renderHook(() => useOrderStream({}));
    const [orders] = result.current;
    expect(ids(orders)).toEqual([
      [7, 10],
      [103, 203],
      [null, 10],
    ]);
    expect(orders?.[2]).toMatchObject({ algo_type: AlgoOrderRootType.TP_SL });
  });

  it.each([202, null])(
    "keeps a plain row without an algo order id and a trigger row with the same order id (trigger algo order id %s)",
    (algoOrderId) => {
      mockPlainOrders = [plainStopLimit(102, null), plainStopLimit(103, 203)];
      mockOrders = [
        triggerStopLimit(102, algoOrderId),
        triggerStopLimit(103, 203),
      ];
      const { result } = renderHook(() => useOrderStream({}));
      expect(ids(result.current[0])).toEqual([
        [102, null],
        [103, 203],
        [102, algoOrderId],
      ]);
    },
  );
});

describe("useOrderStream paged lists", () => {
  const order = (id: number, type: string) => ({
    order_id: id,
    ...(type !== "LIMIT" && { algo_order_id: id }),
    type,
    symbol: "PERP_ETH_USDC",
    created_time: id * 1000,
  });
  // one list walked page by page, as the paged tabs do
  const walk = (size: number, pages: number[]) => {
    const { result, rerender } = renderHook(
      ({ page }) => useOrderStream({ page, size }),
      { initialProps: { page: 1 } },
    );
    return pages.map((page) => {
      rerender({ page });
      return {
        ids: result.current[0]?.map((item: any) => item.order_id),
        meta: result.current[1].meta,
      };
    });
  };

  beforeEach(() => {
    mockMutate.mockClear();
    // newest first on both lists; 4 is a stop-limit both lists return
    mockPlainOrders = [6, 5, 4, 3, 1].map((id) =>
      order(id, id === 4 ? "STOP_LIMIT" : "LIMIT"),
    );
    mockOrders = [
      order(7, "TAKE_PROFIT"),
      order(4, "STOP_LIMIT"),
      order(2, "STOP_LOSS"),
    ];
  });
  afterEach(() => {
    mockPlainOrders = [];
  });

  it("lists every order on exactly one page, newest first", () => {
    const pages = walk(3, [1, 2, 3]).map(({ ids }) => ids);
    expect(pages).toEqual([[7, 6, 5], [4, 3, 2], [1]]);
  });

  it("counts the joined list in the paging meta", () => {
    expect(walk(3, [2])[0].meta).toMatchObject({
      total: 7,
      current_page: 2,
      records_per_page: 3,
    });
  });

  it("reads every page of a list longer than one request", () => {
    mockPlainOrders = Array.from({ length: 520 }, (_, index) =>
      order(1000 - index, "LIMIT"),
    );
    mockOrders = Array.from({ length: 101 }, (_, index) =>
      order(101 - index, "TAKE_PROFIT"),
    );
    const [{ ids, meta }] = walk(50, [13]);
    expect(meta?.total).toBe(621);
    expect(ids).toHaveLength(21);
    expect(ids?.[20]).toBe(1);
  });

  it("shows unpaged lists newest first too", () => {
    const { result } = renderHook(() => useOrderStream({ size: 3 }));
    expect(result.current[0]?.map((item: any) => item.order_id)).toEqual([
      7, 6, 5, 4, 2,
    ]);
    expect(result.current[1].meta).toMatchObject({ total: 5 });
  });

  it("removes a confirmed native cancellation from pending immediately", async () => {
    mockPlainOrders = [order(42, "LIMIT")];
    mockOrders = [];
    const { result } = renderHook(() =>
      useOrderStream({ status: OrderStatus.INCOMPLETE }),
    );
    expect(result.current[0]?.map((item) => item.order_id)).toContain(42);
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("paxeer-network:transaction", {
          detail: { kind: "order-cancelled", orderId: "42" },
        }),
      );
    });
    expect(result.current[0]?.map((item) => item.order_id)).not.toContain(42);
  });

  it("puts an order the index has not dated yet first", () => {
    mockPlainOrders = [
      order(6, "LIMIT"),
      { ...order(9, "LIMIT"), created_time: undefined },
      { ...order(8, "LIMIT"), created_time: undefined },
    ];
    const { result } = renderHook(() => useOrderStream({ size: 3 }));
    expect(result.current[0]?.map((item: any) => item.order_id)).toEqual([
      9, 8, 7, 6, 4, 2,
    ]);
  });

  it("shares one active poll across components using the same list", async () => {
    jest.useFakeTimers();
    const first = renderHook(() =>
      useOrderStream({ status: OrderStatus.INCOMPLETE }),
    );
    const second = renderHook(() =>
      useOrderStream({ status: OrderStatus.INCOMPLETE }),
    );
    await act(async () => {
      jest.advanceTimersByTime(10_250);
      await Promise.resolve();
    });
    expect(mockMutate).toHaveBeenCalledTimes(2);
    first.unmount();
    second.unmount();
    jest.useRealTimers();
  });
});
