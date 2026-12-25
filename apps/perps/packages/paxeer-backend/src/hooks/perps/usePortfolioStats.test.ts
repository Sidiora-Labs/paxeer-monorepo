import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  address: undefined as string | undefined,
  reads: [] as {
    options: any;
    answer: (ids: string[], blockNumber: bigint, stale?: boolean) => void;
    fail: () => void;
  }[],
}));

// The hook keeps its state in the module, so one plain call starts it and any
// later call reads it.
vi.mock("react", () => ({
  useEffect: (run: () => void) => void run(),
  useMemo: (make: () => unknown) => make(),
  useState: (value: unknown) => [value, () => {}],
}));
vi.mock("./usePerpsWallet", () => ({
  usePerpsWallet: () => ({
    isConnected: state.address !== undefined,
    address: state.address,
  }),
}));
vi.mock("./useSubgraph", async () => {
  const { z } = await import("zod");
  return {
    POSITIONS_QUERY: "",
    rawUint256: z.any(),
    subgraphQuery: async () => [],
  };
});
vi.mock("./useQuoter", () => ({ readMarkPriceAtBlock: vi.fn() }));
vi.mock("@paxeer-network/paxeer-backend/core/perps/calls", () => ({
  buildGetAccount: () => ({}),
  buildGetPositionDetails: () => ({}),
}));
vi.mock("@paxeer-network/paxeer-backend/core/perps/portfolio", () => ({
  portfolioFromAccount: () => ({ freeCollateral: 0 }),
}));
vi.mock("../../core/perps/positionDetails", () => ({
  mergePositionDetails: (positions: unknown) => positions,
  oneWaveAtATime: () => () => {},
  readPositionDetails: vi.fn(),
}));
vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getEndpointClients: () => [],
  getPublicClient: () => ({ readContract: async () => ({}) }),
}));
vi.mock("@paxeer-network/paxeer-backend/core/perps/config", () => ({
  INDEXER_GRAPHQL: { url: "", wsUrl: "" },
}));
vi.mock("@paxeer-network/paxeer-backend/core/graphql/client", () => ({
  subscribeStream: () => () => {},
}));
vi.mock("@paxeer-network/paxeer-backend/core/net/realtime", () => ({
  activePoll: () => () => {},
  isPageActive: () => true,
  onStreamResync: () => () => {},
}));
vi.mock("@paxeer-network/paxeer-backend/core/perps/chainLists", () => ({
  endpointAtBlock: vi.fn(),
  readChainOpenPositions: (_account: string, _client: unknown, options: any) =>
    new Promise((resolve, reject) => {
      state.reads.push({
        options,
        answer: (ids, blockNumber, stale = false) =>
          resolve(
            Object.assign(
              ids.map((positionId) => ({ positionId })),
              { blockNumber, stale },
            ),
          ),
        fail: () => reject(new Error("no answer")),
      });
    }),
}));

import {
  expectOpenedPosition,
  holdPositionsForReplacement,
  markPositionLocallyClosed,
  refreshPositions,
  unmarkPositionLocallyClosed,
  usePortfolioStats,
} from "./usePortfolioStats";

const settle = () => vi.advanceTimersByTimeAsync(0);
const shown = () =>
  usePortfolioStats().positions.map((position) => position.positionId);

beforeEach(async () => {
  vi.useFakeTimers();
  state.reads.length = 0;
  state.address = "0x0000000000000000000000000000000000000001";
  usePortfolioStats();
  state.reads[0].answer([], 100n);
  await settle();
});
afterEach(() => {
  state.address = undefined;
  usePortfolioStats();
  vi.useRealTimers();
});

it("shows a new position although a refresh started before the read ended", async () => {
  refreshPositions(110n);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(state.reads).toHaveLength(3);
  state.reads[1].answer(["7"], 112n);
  await settle();
  expect(shown()).toEqual(["7"]);
  expect(usePortfolioStats().positionsStale).toBe(false);
});

it("does not go back to a read that started earlier and ends later", async () => {
  refreshPositions(110n);
  await vi.advanceTimersByTimeAsync(2_000);
  state.reads[2].answer(["8"], 115n);
  await settle();
  state.reads[1].answer(["7"], 115n);
  await settle();
  expect(shown()).toEqual(["8"]);
});

it("leaves out rows from before the last transaction", async () => {
  refreshPositions(110n);
  refreshPositions(120n);
  state.reads[1].answer(["7"], 112n);
  await settle();
  expect(shown()).toEqual([]);
  state.reads[2].answer(["8"], 120n);
  await settle();
  expect(shown()).toEqual(["8"]);
});

it("keeps the shown rows when the newest read answers with older ones", async () => {
  refreshPositions(110n);
  await vi.advanceTimersByTimeAsync(2_000);
  state.reads[1].answer(["7"], 112n);
  await settle();
  state.reads[2].answer([], 105n, true);
  await settle();
  expect(shown()).toEqual(["7"]);
  expect(usePortfolioStats().positionsStale).toBe(true);
  await vi.advanceTimersByTimeAsync(750);
  expect(state.reads).toHaveLength(4);
  state.reads[3].answer(["7"], 113n);
  await settle();
  expect(usePortfolioStats().positionsStale).toBe(false);
});

it("drops the newest read when an earlier one has shown a later block", async () => {
  refreshPositions(110n);
  await vi.advanceTimersByTimeAsync(2_000);
  state.reads[1].answer(["7"], 118n);
  await settle();
  state.reads[2].answer([], 111n);
  await settle();
  expect(shown()).toEqual(["7"]);
});

it("asks again after a failure of the newest read only", async () => {
  refreshPositions(110n);
  await vi.advanceTimersByTimeAsync(2_000);
  state.reads[1].fail();
  await settle();
  expect(usePortfolioStats().positionsStale).toBe(false);
  state.reads[2].fail();
  await settle();
  expect(usePortfolioStats().positionsStale).toBe(true);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(state.reads).toHaveLength(4);
});

const awaited = () => usePortfolioStats().positionsAwaited;

it("waits for the position of a filled order instead of showing an empty list", async () => {
  expect(awaited()).toBe(false);
  expectOpenedPosition(110n);
  refreshPositions(110n);
  expect(awaited()).toBe(true);
  state.reads[1].answer([], 105n, true);
  await settle();
  expect(awaited()).toBe(true);
  await vi.advanceTimersByTimeAsync(750);
  state.reads[2].answer(["7"], 110n);
  await settle();
  expect(shown()).toEqual(["7"]);
  expect(awaited()).toBe(false);
});

it("says the list is empty once a read from the order's block has no position", async () => {
  expectOpenedPosition(110n);
  refreshPositions(110n);
  state.reads[1].answer([], 111n);
  await settle();
  expect(awaited()).toBe(false);
  // A receipt that arrives after its block was read has nothing to wait for.
  expectOpenedPosition(111n);
  expect(awaited()).toBe(false);
});

it("waits only while no other position is shown", async () => {
  refreshPositions(110n);
  state.reads[1].answer(["7"], 110n);
  await settle();
  expectOpenedPosition(120n);
  expect(awaited()).toBe(false);
  // A reverse hides the closed row before the new one is read.
  markPositionLocallyClosed("7");
  expect(shown()).toEqual([]);
  expect(awaited()).toBe(true);
  unmarkPositionLocallyClosed("7");
});

it("does not carry the wait to another account", async () => {
  expectOpenedPosition(110n);
  state.address = "0x0000000000000000000000000000000000000002";
  usePortfolioStats();
  expect(awaited()).toBe(false);
});

it("does not call the list empty between the close and the opening of a reverse", async () => {
  refreshPositions(110n);
  state.reads[1].answer(["7"], 110n);
  await settle();
  const release = holdPositionsForReplacement();
  expect(awaited()).toBe(false);
  markPositionLocallyClosed("7");
  expect(awaited()).toBe(true);
  refreshPositions(120n);
  state.reads[2].answer([], 120n);
  await settle();
  expect(shown()).toEqual([]);
  expect(awaited()).toBe(true);
  // Nothing was opened: the account is flat, and the list may say so.
  release();
  release();
  expect(awaited()).toBe(false);
  const next = holdPositionsForReplacement();
  expect(awaited()).toBe(true);
  // The opening has filled: the wait goes on until a read has it.
  expectOpenedPosition(130n);
  next();
  expect(awaited()).toBe(true);
  refreshPositions(130n);
  state.reads[3].answer(["8"], 130n);
  await settle();
  expect(shown()).toEqual(["8"]);
  expect(awaited()).toBe(false);
  unmarkPositionLocallyClosed("7");
});
