import { act, renderHook } from "@testing-library/react-hooks";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDailyPnl } from "./useDailyPnl";

const pending = new Map<string, { resolve: (value: any) => void }>();
vi.mock("@paxeer-network/paxeer-backend/core/perfdb/client", () => ({
  perfdbQuery: vi.fn(
    (_query: string, variables: { address: string }) =>
      new Promise((resolve) => pending.set(variables.address, { resolve })),
  ),
  perfdbRest: vi.fn(),
}));
vi.mock("@paxeer-network/paxeer-backend/ui/utils/format", () => ({
  parseWei: (value: string) => BigInt(value),
}));

describe("useDailyPnl account isolation", () => {
  beforeEach(() => pending.clear());

  it("does not apply account A's late response to account B", async () => {
    const { result, rerender } = renderHook(
      ({ address }: { address?: string }) => useDailyPnl(address),
      { initialProps: { address: "0xA" } },
    );
    rerender({ address: "0xB" });
    await act(async () => {
      pending.get("0xA")?.resolve({
        userDailyPnl: [
          { date: "2026-01-01", pnl: "1", volume: "1", trades: 1 },
        ],
      });
      pending.get("0xB")?.resolve({ userDailyPnl: [] });
      await Promise.resolve();
    });
    expect(result.current.dailyPnl).toEqual([]);
    expect(result.current.error).toBeNull();
  });
});
