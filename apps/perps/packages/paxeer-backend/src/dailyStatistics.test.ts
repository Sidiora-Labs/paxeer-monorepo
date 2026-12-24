import { describe, expect, it } from "vitest";
import { fillDailyStatistics } from "./dailyStatistics";

describe("fillDailyStatistics", () => {
  it("fills a newest-first UTC range without account values", () => {
    const rows = fillDailyStatistics(
      [
        {
          date: "2026-12-23",
          pnl: "-229782491147781414",
          volume: "146352730000000000000",
        },
        {
          date: "2026-12-24",
          pnl: "-3711990117640372454",
          volume: "2119484590000000000000",
        },
      ],
      "2026-12-15",
      "2026-12-24",
      new Date("2026-12-24T12:00:00Z"),
    );
    expect(rows).toHaveLength(10);
    expect(rows[0].date).toBe("2026-12-24");
    expect(rows[0].pnl).toBeCloseTo(-3.7119901176403725, 12);
    expect(rows[0].perp_volume).toBeCloseTo(2119.48459, 12);
    expect(rows.at(-1)).toEqual({ date: "2026-12-15", pnl: 0, perp_volume: 0 });
    expect(rows.every((row) => !Object.hasOwn(row, "account_value"))).toBe(
      true,
    );
  });

  it("uses UTC days at the boundary", () => {
    const rows = fillDailyStatistics(
      [{ date: "2026-12-24", pnl: "1e18", volume: "2e18" }],
      "2026-12-23",
      "2026-12-25",
      new Date("2026-12-24T00:30:00Z"),
    );
    expect(rows.map((row) => row.date)).toEqual(["2026-12-24", "2026-12-23"]);
  });
});
