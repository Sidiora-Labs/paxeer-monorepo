import { useRouter } from 'next/router';
import React, { useCallback, useMemo, useState } from 'react';

import type * as stats from '@blockscout/stats-types';
import type { StatsIntervalIds } from 'types/client/stats';
import type { ExternalChainExtended } from 'types/externalChains';

import useApiQuery from 'lib/api/useApiQuery';
import getQueryParamString from 'lib/router/getQueryParamString';
import { STATS_CHARTS } from 'stubs/stats';

import { DAILY_TRANSACTIONS, EXPLORER_CHART_SECTIONS } from './explorerCharts';
import { getStatsChartTitle } from './statsServiceLabels';
import useStatsService from './useStatsService';

function isSectionMatches(section: stats.LineChartSection, currentSection: string): boolean {
  return currentSection === 'all' || section.id === currentSection;
}

function isChartNameMatches(q: string, chart: stats.LineChartInfo) {
  return chart.title.toLowerCase().includes(q.toLowerCase());
}

interface Props {
  chain?: ExternalChainExtended;
}

export default function useStats({ chain }: Props = {}) {
  const router = useRouter();
  const hasStatsService = useStatsService(chain);

  const serviceQuery = useApiQuery('stats:lines', {
    queryOptions: {
      enabled: hasStatsService,
      placeholderData: STATS_CHARTS,
    },
    chain,
  });
  const history = useApiQuery('general:stats_charts_txs', { chain, queryOptions: { refetchOnMount: false } });
  const data = useMemo(() => {
    const sections = hasStatsService ? serviceQuery.data?.sections : EXPLORER_CHART_SECTIONS;
    const daily = EXPLORER_CHART_SECTIONS[0].charts.filter(({ id }) => {
      if (id === 'newEvmTxns') return history.data?.chart_data?.some(row => row.evm_transactions_count != null);
      if (id === 'newPriceSubmissions') return history.data?.chart_data?.some(row => row.price_submissions_count != null);
      return true;
    });
    return {
      sections: (sections || []).map((section) => {
        const charts = section.charts.map(chart => ({ ...chart, title: getStatsChartTitle(chart) }));
        if (section.id !== 'transactions') return hasStatsService ? { ...section, charts } : section;
        return { ...section, charts: hasStatsService ? [ DAILY_TRANSACTIONS, ...daily.slice(1), ...charts ] : daily };
      }),
    };
  }, [ hasStatsService, serviceQuery.data, history.data ]);
  const isPlaceholderData = hasStatsService && serviceQuery.isPlaceholderData;
  const isError = hasStatsService && serviceQuery.isError;

  const [ currentSection, setCurrentSection ] = useState('all');
  const [ filterQuery, setFilterQuery ] = useState('');
  const [ initialFilterQuery, setInitialFilterQuery ] = React.useState('');
  const [ interval, setInterval ] = useState<StatsIntervalIds>('oneMonth');
  const sectionIds = useMemo(() => data?.sections?.map(({ id }) => id), [ data ]);

  React.useEffect(() => {
    if (!isPlaceholderData && !isError) {
      const chartId = getQueryParamString(router.query.chartId);
      const chartName = data?.sections.map((section) => section.charts.find((chart) => chart.id === chartId)).filter(Boolean)[0]?.title;
      if (chartName) {
        setInitialFilterQuery(chartName);
        setFilterQuery(chartName);
        router.replace({ pathname: '/stats' }, undefined, { scroll: false });
      }
    }
  // run only when data is loaded
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ isPlaceholderData ]);

  const displayedCharts = React.useMemo(() => {
    return data?.sections
      ?.map((section) => {
        const charts = section.charts.filter((chart) => isSectionMatches(section, currentSection) && isChartNameMatches(filterQuery, chart));

        return {
          ...section,
          charts,
        };
      }).filter((section) => section.charts.length > 0);
  }, [ currentSection, data?.sections, filterQuery ]);

  const handleSectionChange = useCallback((newSection: string) => {
    setCurrentSection(newSection);
  }, []);

  const handleIntervalChange = useCallback((newInterval: StatsIntervalIds) => {
    setInterval(newInterval);
  }, []);

  const handleFilterChange = useCallback((q: string) => {
    setFilterQuery(q);
  }, []);

  return React.useMemo(() => ({
    sections: data?.sections,
    sectionIds,
    isPlaceholderData,
    isError,
    initialFilterQuery,
    filterQuery,
    currentSection,
    handleSectionChange,
    interval,
    handleIntervalChange,
    handleFilterChange,
    displayedCharts,
  }), [
    data,
    sectionIds,
    isPlaceholderData,
    isError,
    initialFilterQuery,
    filterQuery,
    currentSection,
    handleSectionChange,
    interval,
    handleIntervalChange,
    handleFilterChange,
    displayedCharts,
  ]);
}
