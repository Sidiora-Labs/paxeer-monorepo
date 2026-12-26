import type * as stats from '@blockscout/stats-types';

const COUNTER_TITLES: Record<string, string> = {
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
