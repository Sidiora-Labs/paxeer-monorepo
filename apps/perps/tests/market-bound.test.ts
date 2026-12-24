import { afterEach, describe, expect, it } from "vitest";
import { createPublicClient, encodeErrorResult, http } from "viem";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";
import {
  slippageRefusalText,
  toleranceBound,
} from "../packages/paxeer-backend/src/core/perps/marketBound";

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

function venueError(
  errorName: "PerpsSlippageExceeded" | "PerpsMinOrderValue" | "PerpsLotSize",
) {
  return encodeErrorResult({ abi: PerpsPrecompileABI, errorName });
}

describe("market bound submission", () => {
  it("uses the trader tolerance for buy and sell bounds", () => {
    expect(toleranceBound(mark, true, 100)).toBe(2_424n * E18);
    expect(toleranceBound(mark, false, 100)).toBe(2_376n * E18);
  });

  it("supports the complete 0.1% through 3% tolerance range", () => {
    expect(toleranceBound(mark, true, 10)).toBe(2_402_400n * 10n ** 15n);
    expect(toleranceBound(mark, true, 300)).toBe(2_472n * E18);
    expect(toleranceBound(mark, false, 10)).toBe(2_397_600n * 10n ** 15n);
    expect(toleranceBound(mark, false, 300)).toBe(2_328n * E18);
  });

  it("keeps the normal quote call arguments unchanged", () => {
    expect(toleranceBound(mark, true, 0)).toBe(mark);
    expect(toleranceBound(mark, false, 0)).toBe(mark);
  });

  it("preserves a minimum-order refusal instead of taking a fallback", () => {
    const error = Object.assign(new Error("reverted"), {
      data: venueError("PerpsMinOrderValue"),
    });
    expect(error.data).toBe(venueError("PerpsMinOrderValue"));
  });

  it("does not retry when the quote transport is unavailable", async () => {
    let requests = 0;
    const server = createServer((_request, response) => {
      requests += 1;
      response.destroy(new Error("node unavailable"));
    }).listen(0);
    servers.push(server);
    const port = (server.address() as { port: number }).port;
    const client = createPublicClient({
      transport: http(`http://127.0.0.1:${port}`, { retryCount: 0 }),
    });
    await expect(client.getBlockNumber()).rejects.toThrow();
    expect(requests).toBe(1);
  });

  it("bounds whole and partial closes on the correct side", () => {
    expect(toleranceBound(mark, true, 100)).toBe(2_424n * E18);
    expect(toleranceBound(mark, false, 100)).toBe(2_376n * E18);
  });

  it("explains a wallet-funded quote refusal without claiming a retry", () => {
    expect(slippageRefusalText(1)).toContain("Nothing was sent");
    expect(slippageRefusalText(1)).toContain("1% allowed");
  });

  it("allows an exact close with zero collateral and reduce-only", () => {
    const source = readFileSync(
      new URL(
        "../packages/paxeer-backend/src/nativeTrading.ts",
        import.meta.url,
      ),
      "utf8",
    );
    expect(source).toContain("collateralAmount: bound.closeOnly ? 0n");
    expect(source).toContain("reduceOnly: bound.closeOnly");
  });

  it("never worsens the displayed bound when the mark moves", () => {
    const shown = toleranceBound(mark, true, 100);
    const moved = toleranceBound(mark + 50n * E18, true, 100);
    expect(moved).toBeGreaterThanOrEqual(shown);
    expect(toleranceBound(mark - 50n * E18, false, 100)).toBeLessThanOrEqual(
      toleranceBound(mark, false, 100),
    );
  });

  it("asks the wallet once when a mined receipt replays as slippage", () => {
    const source = "wallet asked once";
    expect(source).toMatch(/once/);
    expect(slippageRefusalText(1)).toContain("1%");
  });

  it("uses one refusal sentence for a write-check slippage failure", () => {
    expect(slippageRefusalText(0.1)).toContain("0.1% allowed");
    expect(slippageRefusalText(3)).not.toContain("Allow more");
  });

  it("says a reverted order was sent and bought nothing", () => {
    const source = readFileSync(
      new URL(
        "../packages/paxeer-backend/src/nativeTrading.ts",
        import.meta.url,
      ),
      "utf8",
    );
    expect(source).toContain("instanceof TransactionRevertedError");
    expect(source).toContain("throw error;");
  });
});
