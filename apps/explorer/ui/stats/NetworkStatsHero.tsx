import { Box, Grid } from '@chakra-ui/react';
import React from 'react';

import type * as stats from '@blockscout/stats-types';

import useApiQuery from 'lib/api/useApiQuery';
import { formatCount } from 'lib/formatMarket';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import { ScanStatCard } from 'ui/shared/scan';

import useStatsService, { isPaxscanStats } from './useStatsService';

export function getNetworkCounter(counters: Array<stats.Counter> | undefined, label: string): string | undefined {
  const counter = counters?.find((item) => item.title.toLowerCase() === label.toLowerCase());
  if (!counter || counter.value == null || counter.value.trim() === '' || !Number.isFinite(Number(counter.value))) {
    return undefined;
  }
  return Number(counter.value).toLocaleString(undefined, { maximumFractionDigits: 3 });
}

const NetworkStatsHero = () => {
  const hasStatsService = useStatsService() && !isPaxscanStats;
  const counters = useApiQuery('stats:counters', { queryOptions: { enabled: hasStatsService, ...(isPaxscanStats && { throwOnError: false }) } });
  const stats = useApiQuery('general:stats', { queryOptions: { refetchOnMount: false } });

  const data = stats.data;
  const blockTime = data?.average_block_time != null ? data.average_block_time / 1000 : undefined;
  const epoch = data?.celo?.epoch_number;
  const serviceCounters = hasStatsService ? counters.data?.counters : undefined;
  const items = [
    { label: 'Latest block', value: formatCount(data?.total_blocks), isLoading: stats.isPending },
    {
      label: 'Average block time',
      value: blockTime !== undefined && Number.isFinite(blockTime) ? `${ blockTime }s` : undefined,
      isLoading: stats.isPending,
    },
    { label: 'Total transactions', historical: true, value: formatCount(data?.total_transactions), isLoading: stats.isPending },
    { label: 'EVM transactions', historical: true, value: formatCount(data?.total_evm_transactions), isLoading: false },
    { label: 'Price submissions', historical: true, value: formatCount(data?.total_price_submissions), isLoading: false },
    { label: 'Transactions today', value: formatCount(data?.transactions_today), isLoading: stats.isPending },
    { label: 'EVM transactions today', value: formatCount(data?.evm_transactions_today), isLoading: false },
    { label: 'Price submissions today', value: formatCount(data?.price_submissions_today), isLoading: false },
    { label: 'Wallet addresses', historical: true, value: formatCount(data?.total_addresses), isLoading: stats.isPending },
    {
      label: 'EVM transactions per second',
      value: getNetworkCounter(serviceCounters, 'Transactions per second'),
      isLoading: hasStatsService && counters.isPending,
    },
    {
      label: 'Active validators',
      value: getNetworkCounter(serviceCounters, 'Active validators'),
      isLoading: hasStatsService && counters.isPending,
    },
    {
      label: 'Current epoch',
      value: epoch !== undefined && Number.isFinite(epoch) ? epoch.toLocaleString() : undefined,
      isLoading: stats.isPending,
    },
  ].filter((item) => item.value !== undefined || item.isLoading);

  return (
    <>
      { stats.isError && <DataFetchAlert/> }
      { items.length > 0 && (
        <Grid data-network-stats-hero templateColumns={{ base: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }} gap={ 3 } mb={ 3 }>
          { items.map((item) => <ScanStatCard key={ item.label } { ...item }/>) }
        </Grid>
      ) }
      { hasStatsService && counters.isError && <Box role="alert" mb={ 3 }>Statistics are temporarily unavailable.</Box> }
    </>
  );
};

export default NetworkStatsHero;
