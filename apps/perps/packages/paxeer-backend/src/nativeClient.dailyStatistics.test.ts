import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./core/viem/clients", () => ({
  getPublicClient: vi.fn(),
  getEndpointClients: vi.fn(() => []),
}));
vi.mock("./core/wagmi", () => ({ wagmiConfig: {} }));
vi.mock("./core/wallet/embedded", () => ({
  paxeerEmbeddedConnector: vi.fn(),
  PAXEER_CONNECTOR_ID: "paxeer",
}));
vi.mock("./nativeTrading", () => ({
  executeNativeOrder: vi.fn(),
  cancelNativeOrder: vi.fn(),
  cancelNativeTpSlRows: vi.fn(),
  replaceNativeLimitOrder: vi.fn(),
}));
vi.mock("./hooks/perps/useVault", () => ({
  getVaultAddress: vi.fn(),
  getBalance: vi.fn(),
  getLockedBalance: vi.fn(),
  getWalletBalance: vi.fn(),
  createVault: vi.fn(),
  deposit: vi.fn(),
  withdraw: vi.fn(),
}));
vi.mock("./hooks/perps/useSubgraph", () => ({
  subgraphQuery: vi.fn(),
  CLOSED_POSITIONS_QUERY: "",
  LIQUIDATIONS_QUERY: "",
  ORDERS_QUERY: "",
  TRADES_QUERY: "",
  VAULT_EVENTS_QUERY: "",
  FUNDING_PAYMENTS_QUERY: "",
}));

const address = "0x0000000000000000000000000000000000000001" as const;

describe("native daily statistics", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("fetches the service response through the native request path", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/graphql"))
          return new Response("down", { status: 503 });
        return new Response(
          JSON.stringify({
            dailyPnl: [
              {
                date: "2026-12-23",
                pnl: "-229782491147781414",
                volume: "146352730000000000000",
                trades: 9,
              },
              {
                date: "2026-12-24",
                pnl: "-3711990117640372454",
                volume: "2119484590000000000000",
                trades: 134,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    updateNativeSnapshot({ address, connected: true });
    const response = await nativeRequest(
      "/v1/client/statistics/daily?start_date=2026-12-15&end_date=2026-12-24",
    );
    expect(response.data.rows).toHaveLength(10);
    expect(response.data.rows[0].date).toBe("2026-12-24");
    expect(response.data.rows[0].pnl).toBeCloseTo(-3.7119901176403725, 12);
    expect(response.data.rows[0].perp_volume).toBeCloseTo(2119.48459, 12);
    expect(
      response.data.rows.every((row: any) => !("account_value" in row)),
    ).toBe(true);
  });

  it("keeps the base no-wallet response before the service read", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    updateNativeSnapshot({ address: null, connected: false });
    await expect(
      nativeRequest(
        "/v1/client/statistics/daily?start_date=2026-12-15&end_date=2026-12-24",
      ),
    ).rejects.toThrow("Connect your wallet");
    expect(fetch).not.toHaveBeenCalled();
  });
});
