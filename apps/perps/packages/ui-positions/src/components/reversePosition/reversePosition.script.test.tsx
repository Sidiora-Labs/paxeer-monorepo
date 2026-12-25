// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  snapshot: {
    address: "0x0000000000000000000000000000000000000001",
    chainId: 125,
    markets: [{ symbol: "PAX", mark_price: 10 }],
    positions: [{ positionId: "7", position_qty: 5 }],
    freeCollateral: 100,
    walletBalances: { USDC: "0" },
    feeTier: { takerBps: 4.5 },
  },
  calls: [] as any[],
  positionRead: { positions: [] as any[], stale: false } as any,
  accountReads: [100] as any[],
  closeBlock: "123" as string | bigint | undefined,
  closeFill: { filled_quantity: "5", filled_quantity_known: true } as any,
  openResults: [] as any[],
  batchErrors: [] as any[],
  quoteErrors: [] as any[],
  quoteNames: [] as any[],
  freshMark: 10,
  active: true,
  fundingReads: [] as any[],
  closeGate: null as (() => void) | null,
  openGate: null as (() => void) | null,
  held: 0,
  heldAtOrders: [] as number[],
}));

vi.mock("@paxeer-network/hooks", () => ({
  getStoredSlippage: () => 1,
  applyOpeningSlippage: (orders: any[]) => orders,
  useLocalStorage: (_key: string, fallback: any) => [fallback, vi.fn()],
  useMarkPrice: () => ({ data: 10 }),
  usePositionStream: () => [{ rows: [] }],
  useSymbolsInfo: () => ({
    PERP_PAX_USDC: (key: string) =>
      ({
        base_min: 0.1,
        base_max: 100,
        base_dp: 2,
        base: "PAX",
        quote: "USDC",
        quote_dp: 2,
      })[key],
  }),
  useSubAccountMutation: () => [
    async (body: any) => {
      state.calls.push(body);
      state.heldAtOrders.push(state.held);
      const batchError = state.batchErrors[state.calls.length - 1];
      if (batchError) throw batchError;
      if (state.calls.length === 1) {
        if (state.closeGate)
          await new Promise<void>((resolve) => {
            state.closeGate = resolve;
          });
        return {
          data: {
            rows: [
              {
                data: {
                  block_number: state.closeBlock,
                  ...state.closeFill,
                },
              },
            ],
          },
        };
      }
      if (state.openGate)
        await new Promise<void>((resolve) => {
          state.openGate = resolve;
        });
      return (
        state.openResults[state.calls.length - 2] ?? {
          data: {
            rows: [
              { data: { filled_quantity: "5", filled_quantity_known: true } },
            ],
          },
        }
      );
    },
  ],
}));
vi.mock("@paxeer-network/react-app", () => ({
  useDataTap: (value: any) => value ?? [],
}));
vi.mock("@paxeer-network/types", () => ({
  API: {},
  MarginMode: { CROSS: "CROSS" },
  OrderSide: { BUY: "BUY", SELL: "SELL" },
  OrderType: { MARKET: "MARKET" },
}));
vi.mock("@paxeer-network/ui", () => ({
  useScreen: () => ({ isMobile: false, isDesktop: true }),
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: any) =>
      values ? `${key}:${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("@paxeer-network/paxeer-backend/core/net/realtime", () => ({
  isPageActive: () => state.active,
}));
vi.mock("@paxeer-network/paxeer-backend/core/errors/classify", () => ({
  classifyError: (error: any) => ({
    code: error?.code ?? "UNKNOWN",
    message: error?.message ?? "error",
  }),
  errorMessageForDisplay: (error: any) => error?.message ?? String(error),
  precompileErrorName: () => state.quoteNames.shift() ?? null,
}));
vi.mock("@paxeer-network/paxeer-backend/nativeTrading", () => ({
  nativeMarketId: () => 0n,
  planNativeOrder: () => ({ sizeUsd: 50n }),
  nativeOrderFunding: (plan: any, freeMargin: any, wallet: any) => {
    state.fundingReads.push({ plan, freeMargin, wallet });
    return { source: "margin", requiredAmount: 1n };
  },
  prepareNativeQuote: vi.fn(async () => {
    const error = state.quoteErrors.shift();
    if (error) throw error;
    return { id: "quote-1", plan: { sizeUsd: 50n }, closeOnly: false };
  }),
  refreshNativeMarkPrice: vi.fn(async () => state.freshMark),
}));
vi.mock("@paxeer-network/paxeer-backend/nativeMetadata", () => ({
  nativeLotSize: () => 1n,
}));
vi.mock("@paxeer-network/paxeer-backend/runtime", () => ({
  getNativeSnapshot: () => state.snapshot,
}));
vi.mock("@paxeer-network/paxeer-backend/hooks/perps/usePortfolioStats", () => ({
  holdPositionsForReplacement: () => {
    state.held += 1;
    return () => {
      state.held -= 1;
    };
  },
  readClosedStateAt: vi.fn(async () => ({
    positions: state.positionRead.positions,
    freeCollateral: state.accountReads.shift() ?? 100,
    markPrice: 10,
  })),
  readPositionsAt: vi.fn(async () => state.positionRead),
  readFreeCollateralAt: vi.fn(async () => state.accountReads.shift() ?? 100),
}));

const { toast } = await import("@paxeer-network/ui");
const { useReversePositionScript } = await import("./reversePosition.script");

function renderReverse(position: any = {}) {
  return renderHook(() =>
    useReversePositionScript({
      position: {
        symbol: "PERP_PAX_USDC",
        position_qty: 5,
        leverage: 2,
        position_id: "7",
        margin_mode: "CROSS",
        account_id: "a",
        ...position,
      } as any,
    }),
  );
}

beforeEach(() => {
  state.calls.length = 0;
  state.held = 0;
  state.heldAtOrders.length = 0;
  state.positionRead = { positions: [], stale: false };
  state.accountReads = [100];
  state.closeBlock = "123";
  state.closeFill = { filled_quantity: "5", filled_quantity_known: true };
  state.openResults = [];
  state.batchErrors = [];
  state.quoteErrors = [];
  state.quoteNames = [];
  state.freshMark = 10;
  state.active = true;
  state.fundingReads.length = 0;
  state.closeGate = null;
  state.openGate = null;
  state.snapshot.address =
    "0x0000000000000000000000000000000000000001" as `0x${string}`;
  state.snapshot.positions = [{ positionId: "7", position_qty: 5 }];
  state.snapshot.freeCollateral = 100;
  vi.clearAllMocks();
});

describe("native reverse sequence", () => {
  it("reverses both directions with one close and the position leverage", async () => {
    for (const position_qty of [5, -5]) {
      state.calls.length = 0;
      const { result, unmount } = renderReverse({ position_qty });
      await act(async () => {
        await result.current.reversePosition();
      });
      expect(state.calls).toHaveLength(2);
      expect(state.calls[0].orders).toHaveLength(1);
      expect(state.calls[0].orders[0]).toMatchObject({
        native_close_all: true,
        native_position_id: "7",
      });
      expect(state.calls[1].orders[0]).toMatchObject({
        native_quote_id: "quote-1",
        leverage: 2,
        order_quantity: "5",
      });
      expect(vi.mocked(toast.success)).toHaveBeenLastCalledWith(
        'positions.reverse.success:{"side":"positions.positionSide.' +
          (position_qty > 0 ? "short" : "long") +
          '","quantity":"5","market":"PAX"}',
      );
      unmount();
    }
  });

  it.each([
    ["zero", "0", true, 5],
    ["partial", "2.5", true, 2.5],
    ["unknown", "0", false, 2.5],
  ])(
    "does not open when the close is %s and the position remains",
    async (_name, filled, known, remaining) => {
      state.closeFill = {
        filled_quantity: filled,
        filled_quantity_known: known,
      };
      state.positionRead = {
        positions: [{ positionId: "7", sizeBase: BigInt(remaining * 1e18) }],
        stale: false,
      };
      const { result } = renderReverse();
      await act(async () => {
        await result.current.reversePosition();
      });
      expect(state.calls).toHaveLength(1);
      expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
        known
          ? `positions.reverse.closeStillOpen:{"closed":"${filled}","remaining":"${remaining}","market":"PAX"}`
          : "positions.reverse.closeStillOpenUnknown",
      );
    },
  );

  it("holds the positions list from the close to the end of the opening", async () => {
    const good = renderReverse();
    await act(async () => {
      await good.result.current.reversePosition();
    });
    expect(state.heldAtOrders).toEqual([1, 1]);
    expect(state.held).toBe(0);
    good.unmount();
    state.calls.length = 0;
    state.quoteErrors = [new Error("no quote")];
    const refused = renderReverse();
    await act(async () => {
      await refused.result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(1);
    expect(state.held).toBe(0);
  });

  it("uses the account value read at the close block even after a stale update", async () => {
    state.accountReads = [42];
    state.snapshot.freeCollateral = 1;
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(2);
    expect(state.fundingReads.at(-1)).toMatchObject({
      freeMargin: 42,
      wallet: "0",
    });
    expect(state.calls[1].orders[0].native_free_collateral).toBe(42);
  });

  it("waits through two unknown-position quote errors before opening", async () => {
    state.quoteErrors = [new Error("unknown"), new Error("unknown")];
    state.quoteNames = ["PerpsUnknownPosition", "PerpsUnknownPosition"];
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(2);
  });

  it("does not send a close when the account cannot fund the opening", async () => {
    state.snapshot.freeCollateral = 0;
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(0);
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      expect.stringContaining("positions.reverse.nothingChanged"),
    );
  });

  it("reports an opening sent without confirmation as pending", async () => {
    state.openResults = [{ error: new Error("receipt timeout") }];
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(2);
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      expect.stringContaining("positions.reverse.openingPending"),
    );
  });

  it("reports a preflight refusal as unchanged when the close was never sent", async () => {
    state.batchErrors = [
      Object.assign(new Error("The mark price is older than the block."), {
        submissionPhase: "preflight",
      }),
    ];
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(1);
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      'positions.reverse.nothingChanged:{"reason":"The mark price is older than the block."}',
    );
  });

  it("reports a preflight refusal for the opening as nothing opened", async () => {
    state.batchErrors = [
      undefined,
      Object.assign(new Error("The slippage bound was exceeded."), {
        submissionPhase: "preflight",
      }),
    ];
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(2);
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      'positions.reverse.closedNothing:{"reason":"The slippage bound was exceeded."}',
    );
  });

  it("keeps a declined wallet in the not-sent branch", async () => {
    state.batchErrors = [
      undefined,
      Object.assign(new Error("reject"), { code: "WALLET_USER_REJECTED" }),
    ];
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      expect.stringContaining("positions.reverse.closedNothing"),
    );
  });

  it("keeps a wallet timeout unknown after the wallet was asked", async () => {
    state.batchErrors = [undefined, new Error("wallet request timed out")];
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      expect.stringContaining("positions.reverse.openingPending"),
    );
  });

  it("reports a mined revert of the opening as nothing opened", async () => {
    state.batchErrors = [
      undefined,
      Object.assign(new Error("execution reverted"), {
        name: "TransactionRevertedError",
      }),
    ];
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      expect.stringContaining("positions.reverse.closedNothing"),
    );
  });

  it("retries once after a conclusive preflight slippage refusal", async () => {
    state.openResults = [
      {
        error: Object.assign(new Error("slippage"), {
          submissionPhase: "preflight",
        }),
      },
    ];
    state.quoteNames = ["PerpsSlippageExceeded"];
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(3);
  });

  it("does not retry a second slippage refusal", async () => {
    state.openResults = [
      {
        error: Object.assign(new Error("slippage"), {
          submissionPhase: "preflight",
        }),
      },
      {
        error: Object.assign(new Error("slippage"), {
          submissionPhase: "preflight",
        }),
      },
    ];
    state.quoteNames = ["PerpsSlippageExceeded", "PerpsSlippageExceeded"];
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(3);
  });

  it.each([
    [
      "unknown outcome",
      { code: "RPC_SUBMISSION_TIMEOUT" },
      "PerpsSlippageExceeded",
    ],
    ["wallet decline", { code: "WALLET_USER_REJECTED" }, undefined],
  ])("does not retry after %s", async (_label, error, name) => {
    state.openResults = [{ error }];
    if (name) state.quoteNames = [name];
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(2);
  });

  it("does not retry when the fresh price moved beyond twice the slippage", async () => {
    state.openResults = [
      {
        error: Object.assign(new Error("slippage"), {
          submissionPhase: "preflight",
        }),
      },
    ];
    state.quoteNames = ["PerpsSlippageExceeded"];
    state.freshMark = 10.3;
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(2);
  });

  it("counts a confirmed split opening before retrying the remaining part", async () => {
    state.openResults = [
      {
        data: {
          rows: [
            { data: { filled_quantity: "100", filled_quantity_known: true } },
          ],
        },
      },
      {
        error: Object.assign(new Error("slippage"), {
          submissionPhase: "preflight",
        }),
      },
      {
        data: {
          rows: [
            { data: { filled_quantity: "50", filled_quantity_known: true } },
          ],
        },
      },
    ];
    state.quoteNames = ["PerpsSlippageExceeded"];
    const { result } = renderReverse({ position_qty: 150 });
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(4);
    expect(state.calls[2].orders[0].native_free_collateral).toBe(
      state.calls[3].orders[0].native_free_collateral,
    );
  });

  it("keeps the BASE batch path for a non-native account", async () => {
    state.snapshot.address = null;
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0].orders).toHaveLength(2);
    expect(state.calls[0].orders[0]).not.toHaveProperty("native_close_all");
  });

  it("does not open when the close response has no block number", async () => {
    state.closeBlock = undefined;
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(1);
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      expect.stringContaining("positions.reverse.closedStateTimeout"),
    );
  });

  it("keeps confirmed opening size when another opening size is unknown", async () => {
    state.openResults = [
      {
        data: {
          rows: [
            { data: { filled_quantity: "0.3", filled_quantity_known: true } },
          ],
        },
      },
      {
        data: {
          rows: [
            { data: { filled_quantity: null, filled_quantity_known: false } },
          ],
        },
      },
    ];
    const { result } = renderReverse({ position_qty: 150 });
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls.length).toBeGreaterThan(2);
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      expect.stringContaining('"quantity":"0.3"'),
    );
  });

  it("says what was opened when a later opening order cannot be quoted", async () => {
    const { prepareNativeQuote } =
      await import("@paxeer-network/paxeer-backend/nativeTrading");
    vi.mocked(prepareNativeQuote)
      .mockResolvedValueOnce({
        id: "quote-1",
        plan: { sizeUsd: 50n },
        closeOnly: false,
      } as any)
      .mockRejectedValueOnce(new Error("no book"));
    const { result } = renderReverse({ position_qty: 150 });
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(2);
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      'positions.reverse.partialOpening:{"quantity":"5","market":"PAX","reason":"no book"}',
    );
  });

  it("opens nothing for another wallet", async () => {
    const { readClosedStateAt, readPositionsAt } =
      await import("@paxeer-network/paxeer-backend/hooks/perps/usePortfolioStats");
    vi.mocked(readClosedStateAt).mockImplementationOnce(async () => {
      state.snapshot = {
        ...state.snapshot,
        address: "0x0000000000000000000000000000000000000002",
      };
      return { positions: [], freeCollateral: 100, markPrice: 10 };
    });
    vi.mocked(readPositionsAt).mockImplementationOnce(async () => {
      state.snapshot = {
        ...state.snapshot,
        address: "0x0000000000000000000000000000000000000002",
      };
      return { positions: [], stale: false };
    });
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(1);
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      expect.stringContaining("positions.reverse.walletChanged"),
    );
  });

  it("goes on when a page hidden by the wallet comes back", async () => {
    state.active = false;
    setTimeout(() => {
      state.active = true;
    }, 600);
    const { result } = renderReverse();
    await act(async () => {
      await result.current.reversePosition();
    });
    expect(state.calls).toHaveLength(2);
  });

  it("opens nothing when the page stays hidden for a minute", async () => {
    vi.useFakeTimers();
    try {
      state.active = false;
      const { result } = renderReverse();
      await act(async () => {
        const run = result.current.reversePosition();
        await vi.advanceTimersByTimeAsync(61_000);
        await run;
      });
      expect(state.calls).toHaveLength(1);
      expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
        "positions.reverse.pageInactive",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows closing then opening status and clears it after success", async () => {
    state.closeGate = vi.fn();
    state.openGate = vi.fn();
    const { result } = renderReverse();
    let run!: Promise<boolean>;
    await act(async () => {
      run = result.current.reversePosition();
      await Promise.resolve();
    });
    expect(result.current.statusMessage).toBe(
      'positions.reverse.closing:{"side":"positions.positionSide.long","quantity":"5","market":"PAX"}',
    );
    state.closeGate?.();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.statusMessage).toBe(
      'positions.reverse.opening:{"side":"positions.positionSide.short","quantity":"5","market":"PAX"}',
    );
    state.openGate?.();
    await act(async () => {
      await run;
    });
    expect(result.current.statusMessage).toBeNull();
  });
});
