import { describe, expect, it } from "vitest";
import { encodeErrorResult } from "viem";
import { classifyError, errorMessageForDisplay } from "../errors/classify";
import { PerpsPrecompileABI } from "../network/abi/PerpsPrecompile";
import {
  traderFacingError,
  minimumOrderValueText,
  minimumQuantityText,
  isConfirmationDismissal,
} from "./traderFacingError";
import { planCloseSize } from "./closeSize";
import { planOrderReplacement } from "./orderReplacement";

describe("trader-facing refusals", () => {
  it("keeps the real copy when the real classifier runs", () => {
    const errors = [
      traderFacingError("Switch to Paxeer Mainnet before trading."),
      traderFacingError("Wait for a fresh quote before submitting this order."),
      traderFacingError(
        "Choose the position you want to close from the Positions table.",
      ),
    ];
    for (const error of errors) {
      expect(classifyError(error).message).toBe(error.message);
      expect(errorMessageForDisplay(error)).toBe(error.message);
    }
  });

  it("names the market minimum for a new order and an edit", () => {
    const minimum = minimumOrderValueText();
    expect(minimum).toBe(
      "This order is too small for this market. Enter a larger amount.",
    );
    expect(minimumQuantityText(10n * 10n ** 18n, "PAX")).toBe(
      "The smallest quantity is 10 PAX.",
    );
    expect(() =>
      planOrderReplacement({
        existing: {
          active: true,
          isLong: true,
          orderType: 0,
          timeInForce: 3,
          reduceOnly: false,
          marketId: 1n,
          limitPrice: 1n,
          triggerPrice: 0n,
          sizeBase: 10n ** 18n,
          filledBase: 0n,
          leverage: 5n * 10n ** 18n,
          collateralToken: "0x0000000000000000000000000000000000000001",
        },
        request: { quantity: "0.01", price: "1" },
        market: { tickSize: 1n, lotSize: 10n * 10n ** 18n, symbol: "PAX" },
        availableCollateral: 100n,
        oldCollateralAmount: 0n,
        takerBps: 5,
      }),
    ).toThrow("The smallest quantity is 10 PAX.");

    expect(minimum).not.toContain("10");
  });

  it("uses plain close validation copy", () => {
    expect(() =>
      planCloseSize({
        sizeBase: 10n ** 18n,
        sizeUsdAtMark: 10n ** 18n,
        lotSize: 10n ** 17n,
        quantity: 1n,
      }),
    ).toThrow("Close quantity is below the smallest size of this market.");
  });

  it("gives lot-size and tick-size reverts their trading meaning", () => {
    const lot = {
      data: encodeErrorResult({
        abi: PerpsPrecompileABI,
        errorName: "PerpsLotSize",
      }),
    };
    const tick = {
      data: encodeErrorResult({
        abi: PerpsPrecompileABI,
        errorName: "PerpsTickSize",
      }),
    };
    expect(classifyError(lot).code).toBe("VALIDATION_BELOW_MIN");
    expect(errorMessageForDisplay(lot)).toBe(
      "This order is too small for this market. Enter a larger amount.",
    );
    expect(classifyError(tick).code).toBe("VALIDATION_PRECISION");
    expect(errorMessageForDisplay(tick)).toBe(
      "The price must follow this market's price step.",
    );
  });

  it("shows a small-order message when a market quote returns lot size", () => {
    const quoteFailure = {
      data: encodeErrorResult({
        abi: PerpsPrecompileABI,
        errorName: "PerpsLotSize",
      }),
    };
    expect(errorMessageForDisplay(quoteFailure)).toBe(
      "This order is too small for this market. Enter a larger amount.",
    );
  });

  it("treats a dismissed confirmation as a no-op", () => {
    expect(isConfirmationDismissal(undefined)).toBe(true);
    expect(isConfirmationDismissal("cancel")).toBe(true);
    expect(isConfirmationDismissal(new Error("wallet rejected"))).toBe(false);
  });
});
