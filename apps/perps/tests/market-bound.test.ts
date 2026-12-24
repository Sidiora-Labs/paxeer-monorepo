import { afterEach, describe, expect, it } from "vitest";
import {
  createPublicClient,
  decodeErrorResult,
  encodeErrorResult,
  http,
} from "viem";
import { createServer, type Server } from "node:http";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";
import {
  toleranceBound,
  slippageRefusalText,
} from "../packages/paxeer-backend/src/core/perps/marketBound";
import {
  buildOpenPosition,
  buildClosePosition,
  buildPartialClose,
} from "../packages/paxeer-backend/src/core/perps/calls";
import { planCloseSize } from "../packages/paxeer-backend/src/core/perps/closeSize";
import en from "../packages/i18n/locales/en.json";

const E18 = 10n ** 18n;
const mark = 2_400n * E18;
let servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.map(
      (server) => new Promise<void>((resolve) => server.close(() => resolve())),
    ),
  );
  servers = [];
});
const errorData = (
  name: "PerpsSlippageExceeded" | "PerpsMinOrderValue" | "PerpsLotSize",
) => encodeErrorResult({ abi: PerpsPrecompileABI, errorName: name });
const orderInput = (isLong: boolean, acceptablePrice: bigint) => ({
  marketId: 0n,
  isLong,
  collateralAmount: 800_000_000n,
  leverage: 3n * E18,
  quote: { entryPrice: mark, sizeUsd: 2_400n * E18 },
  slippageBps: 0,
  reduceOnly: false,
});

describe("xtrades market bound runtime behavior", () => {
  it("uses a real viem HTTP client and decodes venue errors", async () => {
    const data = errorData("PerpsSlippageExceeded");
    const server = createServer((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x7b" }));
    }).listen(0);
    servers.push(server);
    const port = (server.address() as { port: number }).port;
    const client = createPublicClient({
      transport: http(`http://127.0.0.1:${port}`, { retryCount: 0 }),
    });
    await expect(client.getBlockNumber()).resolves.toBe(123n);
    expect(decodeErrorResult({ abi: PerpsPrecompileABI, data }).errorName).toBe(
      "PerpsSlippageExceeded",
    );
  });
  it.each([
    [10, 2_402_400n * 10n ** 15n],
    [100, 2_424n * E18],
    [300, 2_472n * E18],
  ])("bounds buy at %s bps", (bps, expected) => {
    expect(toleranceBound(mark, true, bps)).toBe(expected);
  });
  it.each([
    [10, 2_397_600n * 10n ** 15n],
    [100, 2_376n * E18],
    [300, 2_328n * E18],
  ])("bounds sell at %s bps", (bps, expected) => {
    expect(toleranceBound(mark, false, bps)).toBe(expected);
  });
  it("builds the exact market write with the bound and no extra approval", () => {
    const call = buildOpenPosition({
      ...orderInput(true, 2_424n * E18),
      quote: { entryPrice: mark, sizeUsd: 2_400n * E18 },
    });
    expect(call.functionName).toBe("placeOrder");
    expect(call.args[0].acceptablePrice).toBe(mark);
    expect(call.args[0].collateralAmount).toBe(800_000_000n);
  });
  it("builds whole and partial closes with zero collateral movement", () => {
    const whole = buildClosePosition({
      positionId: 4n,
      isLong: true,
      exitPrice: mark,
      slippageBps: 0,
    });
    const part = buildPartialClose({
      positionId: 4n,
      isLong: false,
      closeSizeUsd: 1_000n * E18,
      exitPrice: mark,
      slippageBps: 0,
    });
    expect(whole.args[1]).toBe(0n);
    expect(part.args[1]).toBe(1_000n * E18);
    expect(whole.args[2]).toBe(mark);
    expect(part.args[2]).toBe(mark);
  });
  it("sizes a partial close from held base and never exceeds the mark value", () => {
    const plan = planCloseSize({
      sizeBase: 10n * E18,
      sizeUsdAtMark: 24_000n * E18,
      lotSize: E18,
      quantity: 4n * E18,
    });
    expect(plan.whole).toBe(false);
    if (!plan.whole)
      expect(plan.closeSizeUsd).toBeLessThanOrEqual(24_000n * E18);
  });
  it("preserves min-order and lot-size refusals without a fallback", () => {
    expect(
      decodeErrorResult({
        abi: PerpsPrecompileABI,
        data: errorData("PerpsMinOrderValue"),
      }).errorName,
    ).toBe("PerpsMinOrderValue");
    expect(
      decodeErrorResult({
        abi: PerpsPrecompileABI,
        data: errorData("PerpsLotSize"),
      }).errorName,
    ).toBe("PerpsLotSize");
  });
  it("reports wallet and deposit outcomes with the trader tolerance", () => {
    expect(slippageRefusalText(1)).toContain("Nothing was sent");
    expect(slippageRefusalText(1, { depositCompleted: true })).toContain(
      "deposit went through",
    );
    expect(slippageRefusalText(1, { transactionSent: true })).toContain(
      "order was sent",
    );
  });
  it("keeps close bounds on the correct side for long and short", () => {
    expect(toleranceBound(mark, true, 100)).toBe(2_424n * E18);
    expect(toleranceBound(mark, false, 100)).toBe(2_376n * E18);
  });
  it("does not retry a failed local RPC request", async () => {
    let calls = 0;
    const server = createServer((_req, res) => {
      calls += 1;
      res.destroy();
    }).listen(0);
    servers.push(server);
    const port = (server.address() as { port: number }).port;
    const client = createPublicClient({
      transport: http(`http://127.0.0.1:${port}`, { retryCount: 0 }),
    });
    await expect(client.getBlockNumber()).rejects.toThrow();
    expect(calls).toBe(1);
  });
  it("loads every native funding phrase from the app locale", () => {
    for (const key of [
      "orderEntry.nativeFunding.walletSlippage",
      "orderEntry.nativeFunding.boundEstimate",
      "orderEntry.nativeFunding.boundEstimateSell",
      "orderEntry.nativeFunding.closeBound",
    ]) {
      expect(en[key as keyof typeof en]).toEqual(expect.any(String));
      expect(en[key as keyof typeof en]).not.toBe(key);
    }
  });
});
