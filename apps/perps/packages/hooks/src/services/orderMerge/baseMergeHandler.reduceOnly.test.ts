import { describe, expect, it } from "vitest";
import { RegularOrderMergeHandler } from "./regularOrderMergeHandler";

describe("order merge reduce-only preservation", () => {
  it("keeps true when a pushed update omits reduce_only", () => {
    const previous = [
      {
        meta: { total: 1 },
        rows: [{ order_id: 1, type: "LIMIT", reduce_only: true }],
      },
    ];
    const merged = new RegularOrderMergeHandler({
      order_id: 1,
      status: "REPLACED",
      price: 4,
    } as any).merge("orders:INCOMPLETE", {} as any, previous as any);

    expect(merged[0].rows[0].reduce_only).toBe(true);
  });
});
