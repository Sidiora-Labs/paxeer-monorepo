type DailyFigures = {
  date?: string;
  pnl?: number;
  perp_volume?: number;
  account_value?: number;
  base_account_value?: number;
  __isCalculated?: boolean;
};

/**
 * Today's figures come from the last row when it is today's: either estimated
 * from the balance, or read from the data service, which has no balance and
 * therefore no ROI.
 */
export function getTodayPerformance(
  rows: ReadonlyArray<DailyFigures>,
  todayDate: string,
) {
  const row = rows[rows.length - 1];
  if (!row || (!row.__isCalculated && row.date !== todayDate)) {
    return null;
  }

  const base = row.__isCalculated
    ? (row.base_account_value ?? row.account_value ?? 0)
    : 0;

  return {
    pnl: row.pnl,
    roi: base ? (row.pnl ?? 0) / base : null,
    vol: row.perp_volume ?? 0,
  };
}
