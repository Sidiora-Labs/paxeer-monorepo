import { expect, it } from 'vitest';
import { dailyPreview } from './price-preview';

const pool = '0x' + 'ab'.repeat(20);
const history = {
  s: 'ok', mode: 'price', algorithmVersion: 'qualified-mark-v3', snapshotId: 'snapshot',
  watermark: { chainId: '125', integrity: 'healthy' },
  t: [0, 86400], o: [1, 2], h: [2, 3], l: [1, 2], c: [2, 3], v: [1, 1],
};

it('takes occupied daily closes without requiring the first trade', () => {
  expect(dailyPreview(pool, history, 0, 90000)).toEqual({ pool, closes: [2, 3], label: '$3.00' });
});

it.each([
  { quality: 'stale' }, { quality: 'partial' }, { quality: 'quarantined' }, { watermark: null },
  { s: 'no_data' }, { nextCursor: 'more' }, { c: [1] }, { c: [1, NaN] }, { c: [1, 0] },
  { t: [86400, 0] }, { t: [0, 172800] }, { mode: 'total_supply_valuation' },
])('refuses an unsafe or empty answer %o', change => {
  expect(dailyPreview(pool, { ...history, ...change }, 0, 90000)).toBeNull();
});
