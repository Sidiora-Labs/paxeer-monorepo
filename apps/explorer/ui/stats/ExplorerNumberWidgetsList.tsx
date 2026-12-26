import { Box, chakra, Grid, GridItem } from '@chakra-ui/react';
import BigNumber from 'bignumber.js';
import React from 'react';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import { useMultichainContext } from 'lib/contexts/multichain';
import { formatCount, formatMoney, formatPrice } from 'lib/formatMarket';
import gasPriceGwei from 'lib/gasPriceGwei';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import { ScanStatCard } from 'ui/shared/scan';

import { formatCounterUnits, formatCounterValue } from './counterFormatting';
import { explorerNumber } from './explorerCharts';
import { isPaxscanStats } from './useStatsService';

interface Counter {
  label: string;
  value: string | number | null | undefined;
  units?: string;
  format?: typeof formatCount;
  historical?: boolean;
  uncounted?: boolean;
}

function CounterGroup({ source, counters, isError, isPending }: {
  source: string;
  counters: Array<Counter>;
  isError?: boolean;
  isPending: boolean;
}) {
  return (
    <Box display="contents" data-stats-counter-source={ source }>
      { isError ? <GridItem role="alert" colSpan={{ base: 2, lg: 4 }}><DataFetchAlert/></GridItem> : counters.map((counter) => {
        const value = explorerNumber(counter.value);
        const formatted = value === undefined ? undefined : (counter.format || formatCounterValue)(String(counter.value));
        return (
          <ScanStatCard
            key={ counter.label }
            label={ counter.label }
            value={ counter.uncounted || formatted === undefined ?
              <chakra.span color="text.muted">{ counter.uncounted ? 'Not counted yet' : '—' }</chakra.span> :
              `${ formatted }${ formatCounterUnits(counter.units) }` }
            historical={ counter.historical && !counter.uncounted && formatted !== undefined }
            isLoading={ isPending }
          />
        );
      }) }
    </Box>
  );
}

export default function ExplorerNumberWidgetsList({ children }: React.PropsWithChildren) {
  const context = useMultichainContext();
  const currency = (context?.chain.app_config || config).chain.currency;
  const stats = useApiQuery('general:stats');
  const transactions = useApiQuery('general:txs_stats', { queryOptions: { retry: false } });
  const markets = useApiQuery('general:paxeer_x_feed_markets');
  const data = stats.data;
  const txs = transactions.isError ? undefined : transactions.data;
  const [ timedOut, setTimedOut ] = React.useState(false);

  React.useEffect(() => {
    if (!transactions.isPending) {
      setTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => setTimedOut(true), 30_000);
    return () => window.clearTimeout(timer);
  }, [ transactions.isPending ]);

  function fee(value: string | undefined): string | undefined {
    return explorerNumber(value) === undefined ? undefined : BigNumber(value!).shiftedBy(-currency.decimals).toFixed();
  }

  const networkCounters: Array<Counter> = [
    {
      label: 'Total gas used',
      historical: true,
      value: data?.total_gas_used,
      uncounted: BigNumber(data?.total_gas_used ?? '').lt(data?.gas_used_today ?? ''),
    },
    { label: 'Gas used today', value: data?.gas_used_today },
    { label: 'Network utilization', value: data?.network_utilization_percentage?.toFixed(2), format: String, units: '%' },
    { label: 'Gas price (slow)', value: gasPriceGwei(data?.gas_prices?.slow), units: 'Gwei' },
    { label: 'Gas price (normal)', value: gasPriceGwei(data?.gas_prices?.average), units: 'Gwei' },
    { label: 'Gas price (fast)', value: gasPriceGwei(data?.gas_prices?.fast), units: 'Gwei' },
    { label: 'PAX price', value: data?.coin_price, format: formatPrice },
    { label: 'PAX market cap', value: data?.market_cap, format: formatMoney },
    { label: 'SID price', value: data?.secondary_coin_price, format: formatPrice },
    { label: 'SID market cap', value: data?.secondary_coin_market_cap, format: formatMoney },
  ];
  const waiting = transactions.isPending && !timedOut;
  const transactionCounters: Array<Counter> = [
    { label: 'Transactions (24h)', value: txs?.transactions_count_24h, format: formatCount },
    { label: 'Pending transactions', value: txs?.pending_transactions_count, format: formatCount },
    {
      label: isPaxscanStats ? 'Total EVM transaction fees (24h)' : 'Total transaction fees (24h)',
      value: fee(txs?.transaction_fees_sum_24h), units: currency.symbol,
    },
    {
      label: isPaxscanStats ? 'Average EVM transaction fee (24h)' : 'Average transaction fee (24h)',
      value: fee(txs?.transaction_fees_avg_24h), units: currency.symbol,
    },
    { label: 'Price updates (24h)', value: txs?.price_updates_count_24h, format: formatCount },
    { label: 'Total price updates', historical: true, value: txs?.total_price_updates_count, format: formatCount },
  ];

  // Reserve the fallback total only when the hero cannot supply it.
  if (!stats.isPending && !formatCount(data?.total_transactions)) {
    transactionCounters.unshift({ label: 'Total transactions', historical: true, value: txs?.total_transactions_count, format: formatCount });
  }

  return (
    <Grid
      data-stats-number-widgets
      gridAutoRows={ children ? '1fr' : undefined }
      gridTemplateColumns={{ base: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }}
      gap={{ base: 2, lg: 3 }}
    >
      <CounterGroup source="stats" counters={ networkCounters } isError={ stats.isError } isPending={ stats.isPending }/>
      <CounterGroup source="transactions" counters={ transactionCounters } isPending={ waiting }/>
      <CounterGroup source="markets" counters={ [ { label: 'Price feed markets', value: markets.data?.items?.length } ] }
        isError={ markets.isError } isPending={ markets.isPending }/>
      { children }
    </Grid>
  );
}
