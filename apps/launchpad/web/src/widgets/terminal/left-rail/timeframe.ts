import type { ExploreRow } from '@/widgets/explore/use-explore-rows';
import { changeWindows, type ChangeWindow } from '@/core/market/pool-stats-display';

export type RailTimeframe = ChangeWindow;
export const railTimeframes = changeWindows.map(value => ({ value, label: value }));
export const missingRowReason = 'Price changes are not available for this coin yet.';

export interface WindowChange {
  value: number | null;
  reason: string | null;
}

/**
 * Percent change for the selected window from the row's v2 statistics: a
 * value only on a complete baseline, otherwise the baseline's own reason
 * (for example not enough trading history). Never interpolated between windows.
 */
export function windowChange(row: Pick<ExploreRow, 'changes'> | null, timeframe: RailTimeframe): WindowChange {
  const change = row?.changes[timeframe];
  if (!change) return { value: null, reason: missingRowReason };
  return change.value !== null && Number.isFinite(change.value) ? { value: change.value, reason: null } : { value: null, reason: change.reason ?? missingRowReason };
}
