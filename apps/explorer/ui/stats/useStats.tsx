import { useRouter } from 'next/router';
import React, { useCallback, useMemo, useState } from 'react';

import type * as stats from '@blockscout/stats-types';
import type { StatsIntervalIds } from 'types/client/stats';
import type { ExternalChainExtended } from 'types/externalChains';

import useApiQuery from 'lib/api/useApiQuery';
import getQueryParamString from 'lib/router/getQueryParamString';
import { STATS_CHARTS } from 'stubs/stats';

import { DAILY_TRANSACTIONS, EXPLORER_CHART_SECTIONS, hasDailyEvm } from './explorerCharts';
import { getStatsChartTitle, showServiceLine } from './statsServiceLabels';
import useStatsService, { isPaxscanStats } from './useStatsService';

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

  const [ failedLines, setFailedLines ] = useState<Array<string>>([]);
  const onLineError = useCallback((id: string) => {
    setFailedLines(previous => previous.includes(id) ? previous : [ ...previous, id ]);
  }, []);

  const serviceQuery = useApiQuery('stats:lines', {
    queryOptions: {
      enabled: hasStatsService,
      placeholderData: isPaxscanStats ? undefined : STATS_CHARTS,
      ...(isPaxscanStats && { throwOnError: false }),
    },
    chain,
  });
  const history = useApiQuery('general:stats_charts_txs', { chain, queryOptions: { refetchOnMount: false } });
  const data = useMemo(() => {
    const sections = hasStatsService ? serviceQuery.data?.sections : EXPLORER_CHART_SECTIONS;
    const daily = EXPLORER_CHART_SECTIONS[0].charts.filter(({ id }) => {
      if (id === 'newEvmTxns') return hasDailyEvm(history.data);
      if (id === 'newPriceSubmissions') return history.data?.chart_data?.some(row => row.price_submissions_count != null);
      return true;
    });
    if (isPaxscanStats) {
      const hasEvm = history.isPending ? undefined : hasDailyEvm(history.data);
      const merged = EXPLORER_CHART_SECTIONS.map(section => ({
        ...section,
        charts: section.id === 'transactions' ? [ DAILY_TRANSACTIONS, ...daily.slice(1) ] : [ ...section.charts ],
      }));
      const seen = new Set<string>(failedLines);
      for (const section of sections || []) {
        const charts = section.charts.filter(({ id }) => {
          if (!showServiceLine(id, hasEvm) || seen.has(id)) return false;
          seen.add(id);
          return true;
        }).map(chart => ({ ...chart, title: getStatsChartTitle(chart) }));
        if (!charts.length) continue;
        const group = merged.find(item => item.id === section.id);
        if (group) group.charts.push(...charts);
        else merged.push({ ...section, charts });
      }
      return { sections: merged };
    }
    return {
      sections: (sections || []).map((section) => {
        const charts = section.charts.map(chart => ({ ...chart, title: getStatsChartTitle(chart) }));
        if (section.id !== 'transactions') return hasStatsService ? { ...section, charts } : section;
        return { ...section, charts: hasStatsService ? [ DAILY_TRANSACTIONS, ...daily.slice(1), ...charts ] : daily };
      }),
    };
  }, [ hasStatsService, serviceQuery.data, history.data, history.isPending, failedLines ]);
  const isPlaceholderData = hasStatsService && serviceQuery.isPlaceholderData;
  const isError = !isPaxscanStats && hasStatsService && serviceQuery.isError;
  const serviceError = serviceQuery.isError || failedLines.length > 0;

  const [ selectedSection, setCurrentSection ] = useState('all');
  const [ filterQuery, setFilterQuery ] = useState('');
  const [ initialFilterQuery, setInitialFilterQuery ] = React.useState('');
  const [ interval, setInterval ] = useState<StatsIntervalIds>('oneMonth');
  const sectionIds = useMemo(() => data?.sections?.map(({ id }) => id), [ data ]);

  const currentSection = sectionIds.includes(selectedSection) ? selectedSection : 'all';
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
  }, [ data, isPlaceholderData, isError, router ]);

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
    setFailedLines([]);
    setInterval(newInterval);
  }, []);

  const handleFilterChange = useCallback((q: string) => {
    setFilterQuery(q);
  }, []);

  return React.useMemo(() => ({
    sections: data?.sections,
    sectionIds,
    serviceError,
    onLineError,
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
    serviceError,
    onLineError,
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
