import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { act, create } from "react-test-renderer";

test("a failed positions snapshot marks retained rows until a retry succeeds", async () => {
  process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "http://127.0.0.1:3111";
  const load = createRequire(import.meta.url);
  const base = "../packages/paxeer-backend/src/";
  const stub = (path: string, exports: object) => {
    const id = load.resolve(base + path);
    load.cache[id] = { id, loaded: true, exports } as NodeModule;
  };
  stub("hooks/perps/usePerpsWallet", {
    usePerpsWallet: () => ({ isConnected: true, address: "0x123" }),
  });
  let resync: (url: string) => void;
  stub("core/net/realtime", {
    isPageActive: () => false,
    activePoll: () => () => {},
    onStreamResync: (cb: typeof resync) => {
      resync = cb;
      return () => {};
    },
  });
  let push: (data: any) => void;
  stub("core/graphql/client", {
    ...load(base + "core/graphql/client"),
    subscribeStream: ({ onData }: any) => {
      push = onData;
      return () => {};
    },
  });
  let attempts = 0;
  stub("hooks/perps/useSubgraph", {
    rawUint256: load(base + "hooks/perps/useSubgraph").rawUint256,
    subgraphQuery: async () => {
      attempts++;
      if (attempts === 1) return [{ positionId: "1" }];
      if (attempts !== 3) throw new Error("Unavailable");
      return [];
    },
  });
  const { usePortfolioStats } = load(base + "hooks/perps/usePortfolioStats");
  const { INDEXER_GRAPHQL } = load(base + "core/perps/config");
  let stats: ReturnType<typeof usePortfolioStats>;
  function Probe() {
    stats = usePortfolioStats();
    return null;
  }
  let view: ReturnType<typeof create>;
  await act(async () => {
    view = create(React.createElement(Probe));
  });
  try {
    await act(async () => resync(INDEXER_GRAPHQL.wsUrl));
    assert.equal(stats.positionsStale, true);
    assert.equal(stats.positions[0].positionId, "1");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });
    assert.equal(attempts, 3);
    assert.equal(stats.positionsStale, false);
    assert.equal(stats.positions.length, 0);
    await act(async () => resync(INDEXER_GRAPHQL.wsUrl));
    assert.equal(stats.positionsStale, true);
    act(() => push({ positionChanged: [{ positionId: "2" }] }));
    assert.equal(stats.positionsStale, false);
    assert.equal(stats.positions[0].positionId, "2");
  } finally {
    act(() => view.unmount());
  }
});
