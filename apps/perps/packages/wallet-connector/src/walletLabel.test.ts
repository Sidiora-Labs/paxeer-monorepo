import { describe, expect, it } from "vitest";
import { walletLabel } from "./walletLabel";

describe("walletLabel", () => {
  it("uses Browser wallet for an unnamed injected connector", () => {
    expect(walletLabel("Injected")).toBe("Browser wallet");
    expect(walletLabel(undefined)).toBe("Browser wallet");
  });

  it("keeps a wallet-announced name", () => {
    expect(walletLabel("Injected", { info: { name: "Rabby" } })).toBe("Rabby");
    expect(walletLabel("MetaMask")).toBe("MetaMask");
  });
});
