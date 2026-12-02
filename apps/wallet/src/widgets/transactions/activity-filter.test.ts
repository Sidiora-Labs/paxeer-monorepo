import { describe, expect, it } from 'vitest';
import { filterRows } from './TransactionsWidget';

const wallet = `0x${'aa'.repeat(20)}`;
const other = `0x${'bb'.repeat(20)}`;
const row = (hash: string, fromAddress: string, toAddress: string, symbol = 'PAX') => ({
  hash,
  fromAddress,
  toAddress,
  amountRaw: '1',
  decimals: 18,
  symbol,
  timestamp: null,
});
const rows = [row('0x01', wallet, other), row('0x02', other, wallet.toUpperCase().replace('0X', '0x'), 'USID')];

describe('desktop activity filter', () => {
  it('keeps every row for all, the outgoing rows for sent and the incoming rows for received', () => {
    expect(filterRows(rows, wallet, 'all', '').map((r) => r.hash)).toEqual(['0x01', '0x02']);
    expect(filterRows(rows, wallet, 'sent', '').map((r) => r.hash)).toEqual(['0x01']);
    expect(filterRows(rows, wallet, 'received', '').map((r) => r.hash)).toEqual(['0x02']);
  });

  it('searches hash, addresses and symbol without regard to case', () => {
    expect(filterRows(rows, wallet, 'all', 'usid').map((r) => r.hash)).toEqual(['0x02']);
    expect(filterRows(rows, wallet, 'all', ' 0x01 ').map((r) => r.hash)).toEqual(['0x01']);
    expect(filterRows(rows, wallet, 'sent', 'usid')).toEqual([]);
  });
});
