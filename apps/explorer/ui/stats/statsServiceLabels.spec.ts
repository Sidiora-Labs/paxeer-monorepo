import { expect, it } from 'vitest';

import { getStatsChartTitle, getStatsCounterTitle, showServiceLine } from './statsServiceLabels';

it.each([ 'completedTxns', 'totalTxns', 'newTxns24h', 'pendingTxns30m', 'txnsFee24h', 'averageTxnFee24h', 'tps' ])(
  'identifies the EVM counter %s',
  id => expect(getStatsCounterTitle({ id, value: '0', description: '', title: 'Transactions' })).toContain('EVM transaction'),
);

it.each([ 'averageTxnFee', 'newTxns', 'txnsFee', 'txnsGrowth', 'txnsSuccessRate' ])(
  'identifies the EVM line %s',
  id => expect(getStatsChartTitle({ id, description: '', resolutions: [], title: 'Transactions' })).toContain('EVM transaction'),
);

it('accepts only the selected service lines and the conditional EVM series', () => {
  const included = [
    'accountsGrowth', 'activeAccounts', 'newAccounts', 'averageTxnFee', 'txnsFee', 'newBlocks', 'averageBlockSize',
    'newNativeCoinTransfers', 'averageGasLimit', 'averageGasPrice', 'averageGasUsed', 'networkUtilization', 'newVerifiedContracts',
  ];
  const excluded = [
    'averageBlockRewards', 'contractsGrowth', 'gasUsedGrowth', 'newContracts', 'txnsGrowth', 'txnsSuccessRate',
    'verifiedContractsGrowth', 'other', 'toString',
  ];
  expect([ ...included, ...excluded, 'newTxns' ].filter(id => showServiceLine(id, true))).toEqual(included);
  expect(showServiceLine('newTxns', false)).toBe(true);
  expect(showServiceLine('newTxns', undefined)).toBe(false);
});

it('names the accounts that sent transactions consistently', () => {
  const counter = getStatsCounterTitle({ id: 'totalAccounts', value: '0', description: '', title: 'Total accounts' });
  expect(counter).toBe('Accounts that sent transactions');
  expect(getStatsChartTitle({ id: 'accountsGrowth', description: '', resolutions: [], title: 'Accounts' })).toBe(counter);
});
