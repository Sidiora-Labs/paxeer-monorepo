import { describe, expect, it } from "vitest";
import { encodeErrorResult } from "viem";
import { classifyError } from "./core/errors/classify";
import { PerpsPrecompileABI } from "./core/network/abi/PerpsPrecompile";
import { planNativeOrder } from "./nativeOrderPlan";

const wad = 10n ** 18n;

function order(symbol: string, quantity: string, price: string) {
  return planNativeOrder(
    {
      symbol,
      side: "BUY",
      order_type: "LIMIT",
      order_quantity: quantity,
      order_price: price,
    },
    Number(price),
    1,
    symbol === "BTC" ? 10_000n * 10n ** 9n : wad,
  );
}

describe("xtrades order refusal reasons", () => {
  it("does not turn lot size into a USD minimum", () => {
    expect(() => order("PAX", "1", "2.5")).not.toThrow();
    expect(() => order("PAX", "1", "0.5")).not.toThrow();
    expect(() => order("BTC", "0.00001", "100")).not.toThrow();
  });

  it("names a lot step only when the quantity violates it", () => {
    expect(() => order("PAX", "0.5", "2.5")).toThrow(
      "The smallest quantity is 1 PAX.",
    );
  });

  it("uses the decoded chain minimum error without inventing an amount", () => {
    const data = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsMinOrderValue",
      args: [],
    });
    const failure = classifyError({
      name: "ContractFunctionExecutionError",
      message: "execution reverted",
      data,
    });
    expect(failure.code).toBe("VALIDATION_BELOW_MIN");
    expect(failure.message).toBe(
      "This order is too small for this market. Enter a larger amount.",
    );
    expect(failure.message).not.toMatch(/(?:1|0\.00001) USDL/);
  });

  it("does not call an opaque simulation failure a contract refusal", () => {
    const failure = classifyError({
      name: "ContractFunctionExecutionError",
      message: "execution reverted",
    });
    expect(failure.code).not.toBe("RPC_REVERT");
    expect(failure.message).not.toBe("The contract rejected this transaction.");
  });
});
