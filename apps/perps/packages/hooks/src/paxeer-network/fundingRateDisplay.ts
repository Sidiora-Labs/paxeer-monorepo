import { Decimal, timeConvertString } from "@paxeer-network/utils";
import { fundingWadDecimal } from "@paxeer-network/paxeer-backend/core/perps/fundingRate";

export interface FundingRateRow {
  est_funding_rate?: number | null;
  last_funding_rate_hourly?: bigint | null;
  next_funding_time?: number | null;
}

function fundingRateValue(
  row: FundingRateRow | null | undefined,
): string | null {
  const predicted = row?.est_funding_rate;
  if (predicted != null && Number.isFinite(predicted)) {
    return String(predicted);
  }

  return fundingWadDecimal(row?.last_funding_rate_hourly ?? null);
}

/** The venue rate converted to the eight-hour period shown by the markets list. */
export function fundingRate8h(
  row: FundingRateRow | null | undefined,
  fundingPeriod: number | null | undefined,
  now = Date.now(),
): number | null {
  const rate = fundingRateValue(row);
  if (rate == null) return null;

  if (
    row?.est_funding_rate != null &&
    Number.isFinite(row.est_funding_rate) &&
    row.next_funding_time != null &&
    now > row.next_funding_time
  )
    return null;

  // The settled ticker value is hourly. Predicted values use their configured
  // settlement period, matching the trade-page funding display rule.
  const multiplier =
    row?.est_funding_rate != null &&
    Number.isFinite(row.est_funding_rate) &&
    (row.next_funding_time == null || now <= row.next_funding_time)
      ? fundingPeriod && fundingPeriod > 0
        ? new Decimal(8).div(fundingPeriod)
        : null
      : new Decimal(8);
  return multiplier == null
    ? null
    : new Decimal(rate).mul(multiplier).toNumber();
}

/** Funding percentage and time remaining for a market row at a clock value. */
export function fundingRateDisplay(
  row: FundingRateRow | null | undefined,
  now: number,
): { est_funding_rate: string | null; countDown: string } {
  const next = row?.next_funding_time;
  const remaining = next == null ? 0 : next - now;
  const countDown =
    Number.isFinite(remaining) && remaining > 0
      ? timeConvertString(remaining)
          .map((part) => part.toString().padStart(2, "0"))
          .join(":")
      : "00:00:00";

  const predicted = row?.est_funding_rate;
  if (predicted != null && Number.isFinite(predicted)) {
    return {
      est_funding_rate:
        next != null && now > next
          ? null
          : new Decimal(Number(predicted) * 100).toFixed(4, Decimal.ROUND_DOWN),
      countDown,
    };
  }

  const hourly = fundingRateValue(row);
  return {
    est_funding_rate:
      hourly === null
        ? null
        : new Decimal(hourly).mul(100).toFixed(4, Decimal.ROUND_DOWN),
    countDown,
  };
}

// Same UTC boundary as perps-data/internal/rest/markets.go. A ticker
// carries the settled hourly rate but no next settlement timestamp.
export function fundingDeadline(row: FundingRateRow | undefined, now: number) {
  if (row?.next_funding_time != null) return row.next_funding_time;
  if (row?.last_funding_rate_hourly == null) return undefined;
  return (Math.floor(now / 3_600_000) + 1) * 3_600_000;
}
