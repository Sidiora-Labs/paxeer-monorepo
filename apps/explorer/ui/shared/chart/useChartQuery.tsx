import React from 'react';

import type { Resolution } from '@blockscout/stats-types';
import type { StatsIntervalIds } from 'types/client/stats';

import useApiQuery from 'lib/api/useApiQuery';
import { useAppContext } from 'lib/contexts/app';
import { STATS_INTERVALS } from 'ui/stats/constants';
import { getStatsChartTitle } from 'ui/stats/statsServiceLabels';
import { isPaxscanStats } from 'ui/stats/useStatsService';

import { formatDate } from './utils';

export default function useChartQuery(id: string, resolution: Resolution, interval: StatsIntervalIds, enabled = true) {
  const { apiData } = useAppContext<'/stats/[id]'>();

  const selectedInterval = STATS_INTERVALS[interval];

  const endDate = selectedInterval.start ? formatDate(new Date()) : undefined;
  const startDate = selectedInterval.start ? formatDate(selectedInterval.start) : undefined;

  const lineQuery = useApiQuery('stats:line', {
    pathParams: { id },
    queryParams: {
      from: startDate,
      to: endDate,
      resolution,
    },
    queryOptions: {
      enabled,
      ...(isPaxscanStats && { throwOnError: false }),
      refetchOnMount: false,
      placeholderData: {
        info: {
          title: 'Chart title placeholder',
          description: 'Chart placeholder description chart placeholder description',
          resolutions: [ 'DAY', 'WEEK', 'MONTH', 'YEAR' ],
          id: 'placeholder',
          units: undefined,
        },
        chart: [],
      },
    },
  });

  const details = lineQuery.isPlaceholderData ? apiData : lineQuery.data?.info ?? apiData;
  const utilization = isPaxscanStats && id === 'networkUtilization';
  const info = React.useMemo(() => details && details.id === id ? {
    ...details,
    title: getStatsChartTitle(details),
    ...(utilization && { units: '%' }),
  } : undefined, [ details, id, utilization ]);

  const items = React.useMemo(() => {
    const points = lineQuery.data?.chart?.filter(item => item.value != null && item.value !== '').map(item => ({
      date: new Date(item.date),
      date_to: new Date(item.date_to),
      value: Number(item.value) * (utilization ? 100 : 1),
      isApproximate: item.is_approximate,
    }));
    if (!isPaxscanStats) return points;

    // Some responses include history outside the requested range.
    const from = startDate ? Date.parse(startDate) : -Infinity;
    const to = endDate ? Date.parse(endDate) : Infinity;
    return points?.filter(item => item.date.getTime() >= from && item.date.getTime() <= to && Number.isFinite(item.value))
      .sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [ lineQuery.data?.chart, startDate, endDate, utilization ]);

  return {
    items,
    info,
    lineQuery,
  };
}
