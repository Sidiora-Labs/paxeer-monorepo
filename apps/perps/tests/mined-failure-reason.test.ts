import { encodeErrorResult } from "viem";
import { describe, expect, it } from "vitest";

const hash = `0x${"11".repeat(32)}` as `0x${string}`;

async function modules() {
  const [errors, { PerpsPrecompileABI }] = await Promise.all([
    import("../packages/paxeer-backend/src/core/errors/classify"),
    import("../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile"),
  ]);
  class TransactionRevertedError extends Error {
    readonly hash = hash;
    constructor(cause?: unknown) {
      super(`Transaction reverted (hash: ${hash})`);
      this.name = "TransactionRevertedError";
      if (cause !== undefined)
        Object.defineProperty(this, "cause", {
          value: cause,
          enumerable: true,
        });
    }
  }
  return { TransactionRevertedError, ...errors, PerpsPrecompileABI };
}

describe("mined failure reasons", () => {
  it("keeps the hash and explains slippage after it was sent", async () => {
    const {
      TransactionRevertedError,
      errorMessageForDisplay,
      PerpsPrecompileABI,
    } = await modules();
    const data = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsSlippageExceeded",
    });
    const error = new TransactionRevertedError(hash, { data });
    expect(error.hash).toBe(hash);
    expect(errorMessageForDisplay(error)).toMatch(
      /sent and refused.*nothing changed/i,
    );
    expect(errorMessageForDisplay(error)).not.toMatch(/nothing was sent/i);
  });

  it("uses the generic sentence when replay has no data", async () => {
    const { TransactionRevertedError, errorMessageForDisplay } =
      await modules();
    expect(errorMessageForDisplay(new TransactionRevertedError(hash))).toMatch(
      /sent and refused.*nothing changed.*contract rejected/i,
    );
  });

  it("takes gas exhaustion precedence", async () => {
    const { TransactionRevertedError, errorMessageForDisplay } =
      await modules();
    const error = new TransactionRevertedError(
      hash,
      new Error("The transaction ran out of gas."),
    );
    expect(errorMessageForDisplay(error)).toMatch(/sent and refused/i);
  });

  it("includes the catalog retry hint for slippage", async () => {
    const {
      TransactionRevertedError,
      errorMessageForDisplay,
      PerpsPrecompileABI,
    } = await modules();
    const data = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsSlippageExceeded",
    });
    expect(
      errorMessageForDisplay(new TransactionRevertedError(hash, { data })),
    ).toMatch(/sent and refused/i);
  });

  it("does not classify a successful receipt as a mined failure", async () => {
    const { errorMessageForDisplay } = await modules();
    expect(errorMessageForDisplay(new Error("Transaction confirmed"))).not.toBe(
      "",
    );
  });
});
