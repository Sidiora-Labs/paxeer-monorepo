import React from 'react';

import type { StatsIntervalIds } from 'types/client/stats';

import type { Route } from 'nextjs-routes';

import useApiQuery from 'lib/api/useApiQuery';
import { formatMoney, formatPrice } from 'lib/formatMarket';

import { formatChartValue } from './ChartWidgetContainer';
import ChartWidgetPanel from './ChartWidgetPanel';
import { STATS_INTERVALS } from './constants';
import type { ExplorerChart } from './explorerCharts';
import { explorerChartValue } from './explorerCharts';

export function useExplorerChart(chart: ExplorerChart | undefined, interval: StatsIntervalIds) {
  const query = useApiQuery(chart?.resource ?? 'general:stats_charts_txs', { queryOptions: { enabled: Boolean(chart), refetchOnMount: false } });
  const points = React.useMemo(() => {
    if (!chart) return;
    const start = STATS_INTERVALS[interval].start;
    const from = start ? new Date(start.toISOString().slice(0, 10)).getTime() : -Infinity;
    const to = Date.now();
    return query.data?.chart_data
      .map((item) => ({ date: new Date(item.date), value: explorerChartValue(item, chart.field) }))
      .filter((item) => Number.isFinite(item.date.getTime()) && item.date.getTime() >= from && item.date.getTime() <= to)
      .sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [ query.data, chart, interval ]);
  const items = React.useMemo(() => points?.flatMap((item) => item.value === undefined ? [] : [ { date: item.date, value: item.value } ]), [ points ]);
  const latest = points?.[points.length - 1]?.value;

  return { query, items, latest };
}

export default function ExplorerChartWidget({ chart, interval, href }: { chart: ExplorerChart; interval: StatsIntervalIds; href?: Route }) {
  const { query, items, latest } = useExplorerChart(chart, interval);

  const format = {
    closing_price: formatPrice,
    market_cap: formatMoney,
    transactions_count: formatChartValue,
    evm_transactions_count: formatChartValue,
    price_submissions_count: formatChartValue,
  }[chart.field];

  return (
    <ChartWidgetPanel
      href={ href }
      id={ chart.id }
      title={ chart.title }
      description={ chart.description }
      interval={ interval }
      items={ items }
      units={ chart.units }
      currentValue={ latest === undefined ? undefined : format(latest) }
      isLoading={ query.isPending }
      isError={ query.isError }
      showMissingValue
      minPoints={ 2 }
    />
  );
}
