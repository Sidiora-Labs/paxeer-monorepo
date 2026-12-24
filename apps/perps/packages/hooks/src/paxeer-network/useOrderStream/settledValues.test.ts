import { SDKError } from "@paxeer-network/types";
import { settledValues } from "./settledValues";

describe("settledValues", () => {
  it("rejects when one cancellation fails", () => {
    expect(() =>
      settledValues([
        { status: "fulfilled", value: "ok" },
        { status: "rejected", reason: new Error("one cancel failed") },
      ]),
    ).toThrow("one cancel failed");
  });

  it("combines multiple cancellation failures", () => {
    expect(() =>
      settledValues([
        { status: "rejected", reason: new Error("first failed") },
        { status: "rejected", reason: new Error("second failed") },
      ]),
    ).toThrow(new SDKError("first failed second failed"));
  });
});
