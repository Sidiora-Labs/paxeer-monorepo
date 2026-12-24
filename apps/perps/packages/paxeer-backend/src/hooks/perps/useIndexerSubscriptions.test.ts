import { describe, expect, it } from "vitest";
import {
  decodeIndexerOrder,
  mergeIndexerOrder,
} from "./useIndexerSubscriptions";

describe("orderChanged reduce-only fields", () => {
  it("decodes nullable fields and preserves known values on a null push", () => {
    const known = decodeIndexerOrder({
      orderId: "7",
      status: "active",
      marketId: 2,
      orderType: 4,
      remainingSize: "600",
      reduceOnly: true,
      limitPrice: "2600000000000000000",
      blockTimestamp: null,
    });
    const pushed = decodeIndexerOrder({
      orderId: "7",
      status: "active",
      marketId: 2,
      orderType: 4,
      remainingSize: "500",
      reduceOnly: null,
      limitPrice: null,
      blockTimestamp: null,
    });
    expect(mergeIndexerOrder(known, pushed)).toMatchObject({
      reduceOnly: true,
      limitPrice: "2600000000000000000",
      remainingSize: "500",
    });
  });
});
