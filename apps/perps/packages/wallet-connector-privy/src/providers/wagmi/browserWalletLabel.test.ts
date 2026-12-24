import { describe, expect, it } from "vitest";
import { browserWalletLabel } from "./browserWalletLabel";

describe("browserWalletLabel", () => {
  it("uses Browser wallet when the injected wallet has no name", () => {
    expect(browserWalletLabel("Injected")).toBe("Browser wallet");
    expect(browserWalletLabel()).toBe("Browser wallet");
  });

  it("prefers a provider-announced name and preserves named connectors", () => {
    expect(browserWalletLabel("Injected", { info: { name: "Rabby" } })).toBe(
      "Rabby",
    );
    expect(browserWalletLabel("Injected", { name: "Frame" })).toBe("Frame");
    expect(browserWalletLabel("MetaMask")).toBe("MetaMask");
  });
});
