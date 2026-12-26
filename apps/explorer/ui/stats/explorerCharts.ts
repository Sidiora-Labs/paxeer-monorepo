import type { LineChartSection, LineChartInfo } from '@blockscout/stats-types';
import { Resolution } from '@blockscout/stats-types';
import type { ChartTransactionResponse } from 'types/api/charts';

import type { GeneralApiChartResourceName, GeneralApiMiscResourcePayload } from 'lib/api/services/general/misc';

export type ExplorerChart = LineChartInfo & {
  [R in GeneralApiChartResourceName]: {
    resource: R;
    field: Exclude<keyof GeneralApiMiscResourcePayload<R>['chart_data'][number], 'date' | 'tvl'>;
  }
}[GeneralApiChartResourceName];

export type ExplorerChartItem = GeneralApiMiscResourcePayload<ExplorerChart['resource']>['chart_data'][number];

export const EXPLORER_CHARTS: Array<ExplorerChart> = [
  {
    id: 'newTxns', title: 'Daily transactions', description: 'Transactions recorded each day',
    resource: 'general:stats_charts_txs', field: 'transactions_count', resolutions: [ Resolution.DAY ],
  },
  {
    id: 'newEvmTxns', title: 'Daily EVM transactions', description: 'EVM transactions recorded each day',
    resource: 'general:stats_charts_txs', field: 'evm_transactions_count', resolutions: [ Resolution.DAY ],
  },
  {
    id: 'newPriceSubmissions', title: 'Daily price submissions', description: 'Price submissions recorded each day',
    resource: 'general:stats_charts_txs', field: 'price_submissions_count', resolutions: [ Resolution.DAY ],
  },
  {
    id: 'coinPrice', title: 'PAX price', description: 'Daily PAX closing price', units: 'USD',
    resource: 'general:stats_charts_market', field: 'closing_price', resolutions: [ Resolution.DAY ],
  },
  {
    id: 'marketCap', title: 'PAX market cap', description: 'Daily PAX market capitalization', units: 'USD',
    resource: 'general:stats_charts_market', field: 'market_cap', resolutions: [ Resolution.DAY ],
  },
  {
    id: 'secondaryCoinPrice', title: 'SID price', description: 'Daily SID closing price', units: 'USD',
    resource: 'general:stats_charts_secondary_coin_market', field: 'closing_price', resolutions: [ Resolution.DAY ],
  },
  {
    id: 'secondaryCoinMarketCap', title: 'SID market cap', description: 'Daily SID market capitalization', units: 'USD',
    resource: 'general:stats_charts_secondary_coin_market', field: 'market_cap', resolutions: [ Resolution.DAY ],
  },
];

// The statistics service uses newTxns for its EVM-only series.
export const DAILY_TRANSACTIONS = { ...EXPLORER_CHARTS[0], id: 'dailyTransactions' };

export function hasDailyEvm(history?: ChartTransactionResponse) {
  return history?.chart_data?.some(row => row.evm_transactions_count != null) ?? false;
}

export function findExplorerChart(id: string, hasStatsService: boolean, includeMarkets = false) {
  if (id === DAILY_TRANSACTIONS.id) return DAILY_TRANSACTIONS;
  return EXPLORER_CHARTS.find(chart => chart.id === id && (!hasStatsService ||
    (includeMarkets && chart.resource !== 'general:stats_charts_txs') || chart.field === 'evm_transactions_count' ||
    chart.field === 'price_submissions_count'));
}

export const EXPLORER_CHART_SECTIONS: Array<LineChartSection> = [
  { id: 'transactions', title: 'Transactions', charts: EXPLORER_CHARTS.filter((chart) => chart.resource === 'general:stats_charts_txs') },
  { id: 'market', title: 'Market', charts: EXPLORER_CHARTS.filter((chart) => chart.resource !== 'general:stats_charts_txs') },
];

export function explorerNumber(value: string | number | null | undefined): number | undefined {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) {
    return undefined;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

export function explorerChartValue(item: ExplorerChartItem, field: ExplorerChart['field']): number | undefined {
  if (field === 'closing_price' || field === 'market_cap') {
    return explorerNumber('closing_price' in item ? item[field] : undefined);
  }
  return explorerNumber('transactions_count' in item ? item[field] : undefined);
}
