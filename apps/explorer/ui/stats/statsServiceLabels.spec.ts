import { expect, it } from 'vitest';

import { getStatsChartTitle, getStatsCounterTitle } from './statsServiceLabels';

it.each([ 'completedTxns', 'totalTxns', 'newTxns24h', 'pendingTxns30m', 'txnsFee24h', 'averageTxnFee24h', 'tps' ])(
  'identifies the EVM counter %s',
  id => expect(getStatsCounterTitle({ id, value: '0', description: '', title: 'Transactions' })).toContain('EVM transaction'),
);

it.each([ 'averageTxnFee', 'newTxns', 'txnsFee', 'txnsGrowth', 'txnsSuccessRate' ])(
  'identifies the EVM line %s',
  id => expect(getStatsChartTitle({ id, description: '', resolutions: [], title: 'Transactions' })).toContain('EVM transaction'),
);
