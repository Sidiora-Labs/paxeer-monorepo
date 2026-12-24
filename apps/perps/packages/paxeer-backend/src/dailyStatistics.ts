import { parse18 } from "./ui/utils/format";

export type DailyPnlInput = { date: string; pnl: string; volume: string };

export function fillDailyStatistics(
  source: readonly DailyPnlInput[],
  startDate: string,
  endDate: string,
  now = new Date(),
) {
  const parseDate = (value: string) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const start = parseDate(startDate);
  const requestedEnd = parseDate(endDate);
  if (!start || !requestedEnd)
    throw new Error("Invalid daily statistics dates");
  const today = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const end = requestedEnd < today ? requestedEnd : today;
  const rowsByDate = new Map(source.map((row) => [row.date, row]));
  const rows = [];
  for (
    const date = new Date(end);
    date >= start;
    date.setUTCDate(date.getUTCDate() - 1)
  ) {
    const dateString = date.toISOString().slice(0, 10);
    const row = rowsByDate.get(dateString);
    rows.push({
      date: dateString,
      pnl: row ? parse18(row.pnl) : 0,
      perp_volume: row ? parse18(row.volume) : 0,
    });
  }
  return rows;
}
