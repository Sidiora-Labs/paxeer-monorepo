import type * as stats from '@blockscout/stats-types';

const SENDING_ACCOUNTS = 'Accounts that sent transactions';

const COUNTER_TITLES: Record<string, string> = {
  totalAccounts: SENDING_ACCOUNTS,
  lastNewVerifiedContracts: 'Verified contracts today',
  tps: 'EVM transactions per second',
  yesterdayTxns: 'EVM transactions yesterday',
  completedTxns: 'Completed EVM transactions',
  totalTxns: 'Total EVM transactions',
  newTxns24h: 'EVM transactions (24h)',
  pendingTxns30m: 'Pending EVM transactions (30m)',
  txnsFee24h: 'EVM transaction fees (24h)',
  averageTxnFee24h: 'Average EVM transaction fee (24h)',
};

const CHART_TITLES: Record<string, string> = {
  accountsGrowth: SENDING_ACCOUNTS,
  averageTxnFee: 'Average EVM transaction fee',
  newTxns: 'New EVM transactions',
  txnsFee: 'EVM transaction fees',
  txnsGrowth: 'Number of EVM transactions',
  txnsSuccessRate: 'EVM transaction success rate',
};

export function getStatsCounterTitle(counter: stats.Counter): string {
  return COUNTER_TITLES[counter.id] || counter.title;
}

export function getStatsChartTitle(chart: stats.LineChartInfo): string {
  return CHART_TITLES[chart.id] || chart.title;
}

const HISTORY_COUNTERS = new Set([
  'totalAccounts', 'totalTokens', 'totalNativeCoinTransfers', 'completedTxns', 'totalTxns', 'totalAddresses', 'totalBlocks',
  'totalContracts', 'totalVerifiedContracts',
]);

export function isHistoryCounter(id: string) {
  return HISTORY_COUNTERS.has(id);
}

const COUNTERS = new Set([ 'totalAccounts', 'totalTokens', 'totalNativeCoinTransfers', 'completedTxns', 'lastNewVerifiedContracts' ]);
const LINES = new Set([
  'accountsGrowth', 'activeAccounts', 'newAccounts', 'averageTxnFee', 'txnsFee', 'newBlocks', 'averageBlockSize',
  'newNativeCoinTransfers', 'averageGasLimit', 'averageGasPrice', 'averageGasUsed', 'networkUtilization', 'newVerifiedContracts',
]);

export function selectServiceCounters(counters: Array<stats.Counter> = []) {
  return counters.filter(({ id, value }, index) => COUNTERS.has(id) && value?.trim() && Number.isFinite(Number(value)) &&
    counters.findIndex(counter => counter.id === id) === index);
}

// An unresolved explorer request is not evidence that the EVM series is missing.
export function showServiceLine(id: string, hasDailyEvm?: boolean) {
  return LINES.has(id) || (id === 'newTxns' && hasDailyEvm === false);
}
