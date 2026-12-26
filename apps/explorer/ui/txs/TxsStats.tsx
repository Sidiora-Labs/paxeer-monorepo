import type { BoxProps } from '@chakra-ui/react';
import { Box, Flex } from '@chakra-ui/react';
import BigNumber from 'bignumber.js';
import React from 'react';

import type { Route } from 'nextjs-routes';
import { route } from 'nextjs-routes';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import { useMultichainContext } from 'lib/contexts/multichain';
import getStatsLabelFromTitle from 'lib/stats/getStatsLabelFromTitle';
import { HOMEPAGE_STATS } from 'stubs/stats';
import { TXS_STATS, TXS_STATS_MICROSERVICE } from 'stubs/tx';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { thinsp } from 'toolkit/utils/htmlEntities';
import HistoryStart from 'ui/shared/HistoryStart';
import type { ScanStatDelta } from 'ui/shared/scan';
import { ScanStatCard } from 'ui/shared/scan';
import calculateUsdValue from 'ui/shared/value/calculateUsdValue';
import { DAILY_TRANSACTIONS } from 'ui/stats/explorerCharts';
import { isPaxscanStats } from 'ui/stats/useStatsService';

interface Props extends BoxProps {}

const DELTA_ACCURACY = 2;

export function getTransactionStatsColumns(cardCount: number): number {
  const rowCount = Math.ceil(cardCount / 4);

  return Math.ceil(cardCount / rowCount);
}

function formatTransactionCount(value: string | undefined): string {
  return value === undefined ? '-' : BigNumber(value).toFormat();
}

function formatTransactionFee(value: number, currency: typeof config.chain.currency): string {
  const maximumFractionDigits = value > 0 && value < 0.01 ?
    Math.min(currency.decimals, 1 - Math.floor(Math.log10(value))) :
    2;

  return `${ value.toLocaleString(undefined, { maximumFractionDigits }) }${ thinsp }${ currency.symbol }`;
}

function toShareDelta(
  part: number | string | null | undefined,
  whole: number | string | null | undefined,
  direction: ScanStatDelta['direction'],
): ScanStatDelta | undefined {
  if (part === null || part === undefined || whole === null || whole === undefined) {
    return undefined;
  }

  const wholeBn = BigNumber(whole);
  const partBn = BigNumber(part);

  if (!wholeBn.isFinite() || !partBn.isFinite() || wholeBn.isLessThanOrEqualTo(0)) {
    return undefined;
  }

  return { value: `${ partBn.div(wholeBn).times(100).dp(DELTA_ACCURACY).toFormat() }%`, direction };
}

function toChangeDelta(change: number | null | undefined): ScanStatDelta | undefined {
  if (change === null || change === undefined || !Number.isFinite(change)) {
    return undefined;
  }

  return {
    value: `${ BigNumber(Math.abs(change)).dp(DELTA_ACCURACY).toFormat() }%`,
    direction: change < 0 ? 'down' : 'up',
  };
}

const TxsStats = (props: Props) => {
  const multichainContext = useMultichainContext();

  const chainConfig = multichainContext?.chain.app_config || config;
  const isStatsFeatureEnabled = !isPaxscanStats && chainConfig.features.stats.isEnabled && Boolean(chainConfig.apis.stats);
  const rollupFeature = chainConfig.features.rollup;
  const isOptimisticRollup = rollupFeature.isEnabled && rollupFeature.type === 'optimistic';
  const isArbitrumRollup = rollupFeature.isEnabled && rollupFeature.type === 'arbitrum';

  const txsStatsQuery = useApiQuery('stats:pages_transactions', {
    queryOptions: {
      enabled: isStatsFeatureEnabled,
      placeholderData: isStatsFeatureEnabled ? TXS_STATS_MICROSERVICE : undefined,
    },
  });

  const txsStatsApiQuery = useApiQuery('general:txs_stats', {
    queryOptions: {
      placeholderData: TXS_STATS,
    },
  });

  const statsQuery = useApiQuery('general:stats', {
    queryOptions: {
      placeholderData: HOMEPAGE_STATS,
    },
  });

  if (!txsStatsApiQuery.data || (isStatsFeatureEnabled && !txsStatsQuery.data)) {
    return null;
  }

  const isLoading = txsStatsApiQuery.isPlaceholderData || (isStatsFeatureEnabled && txsStatsQuery.isPlaceholderData);

  const txCount24h = txsStatsApiQuery.data.transactions_count_24h;
  const totalTransactions = txsStatsApiQuery.data.total_transactions_count;
  const operationalTxns24hArbitrum = isArbitrumRollup && isStatsFeatureEnabled ? txsStatsQuery.data?.operational_transactions_24h?.value : null;
  const operationalTxns24hOptimistic = isOptimisticRollup && isStatsFeatureEnabled ? txsStatsQuery.data?.op_stack_operational_transactions_24h?.value : null;

  const pendingTxns = isStatsFeatureEnabled ? txsStatsQuery.data?.pending_transactions_30m?.value : txsStatsApiQuery.data?.pending_transactions_count;

  // in microservice data, fee values are already divided by 10^decimals
  const txFeeSum24h = isStatsFeatureEnabled ?
    Number(txsStatsQuery.data?.transactions_fee_24h?.value ?? NaN) :
    Number(txsStatsApiQuery.data?.transaction_fees_sum_24h ?? NaN) / (10 ** chainConfig.chain.currency.decimals);

  const avgFee = isStatsFeatureEnabled ? txsStatsQuery.data?.average_transactions_fee_24h?.value : txsStatsApiQuery.data?.transaction_fees_avg_24h;

  const txFeeAvg = avgFee != null && !statsQuery.isPlaceholderData ? calculateUsdValue({
    amount: avgFee,
    exchangeRate: statsQuery.data?.coin_price,
    // in microservice data, fee values are already divided by 10^decimals
    decimals: isStatsFeatureEnabled ? '0' : String(chainConfig.chain.currency.decimals),
  }) : null;

  const pendingPeriod = isStatsFeatureEnabled ? '30min' : '1h';
  const coinPriceDelta = toChangeDelta(statsQuery.data?.coin_price_change_percentage);
  const coinPriceHint = `The ${ chainConfig.chain.currency.symbol } price the fiat figure is taken at moved by this much over the last day`;

  const chartRoute = (id: string): Route | undefined => chainConfig.features.stats.isEnabled ?
    {
      pathname: '/stats/[id]' as const,
      query: { id, ...(multichainContext?.chain.id ? { chain_id: multichainContext.chain.id } : {}) },
    } :
    undefined;

  const feeLabel = isPaxscanStats ? 'Total EVM transaction fee' : 'Total transaction fee';
  const averageFeeLabel = isPaxscanStats ? 'Avg. EVM transaction fee' : 'Avg. transaction fee';
  const items = [
    txCount24h != null ? {
      label: `${ txsStatsQuery.data?.transactions_24h?.title ?
        getStatsLabelFromTitle(txsStatsQuery.data.transactions_24h.title) :
        'Transactions' } (24h)`,
      value: formatTransactionCount(txCount24h),
      delta: toShareDelta(txCount24h, totalTransactions ?? statsQuery.data?.total_transactions, 'up'),
      hint: 'The last day\'s transactions as a share of every transaction the chain has recorded',
      href: chartRoute(isPaxscanStats ? DAILY_TRANSACTIONS.id : 'newTxns'),
    } : null,
    pendingTxns != null ? {
      label: `${ txsStatsQuery.data?.pending_transactions_30m?.title ?
        getStatsLabelFromTitle(txsStatsQuery.data.pending_transactions_30m.title) :
        'Pending transactions' } (last ${ pendingPeriod })`,
      value: Number(pendingTxns).toLocaleString(),
      delta: toShareDelta(pendingTxns, txCount24h, 'down'),
      hint: 'The transactions still waiting as a share of the transactions the chain settled over the last day',
      href: undefined,
    } : null,
    txFeeSum24h != null && Number.isFinite(txFeeSum24h) ? {
      label: `${ txsStatsQuery.data?.transactions_fee_24h?.title ?
        getStatsLabelFromTitle(txsStatsQuery.data.transactions_fee_24h.title) :
        feeLabel } (24h)`,
      value: formatTransactionFee(txFeeSum24h, chainConfig.chain.currency),
      delta: coinPriceDelta,
      hint: coinPriceHint,
      href: chartRoute('txnsFee'),
    } : null,
    txFeeAvg ? {
      label: `${ txsStatsQuery.data?.average_transactions_fee_24h?.title ?
        getStatsLabelFromTitle(txsStatsQuery.data.average_transactions_fee_24h.title) :
        averageFeeLabel } (24h)`,
      value: txFeeAvg.usdStr ? `$${ txFeeAvg.usdStr }` : `${ txFeeAvg.valueStr }${ thinsp }${ chainConfig.chain.currency.symbol }`,
      delta: coinPriceDelta,
      hint: coinPriceHint,
      href: chartRoute('averageTxnFee'),
    } : null,
  ].filter(item => item !== null);

  const counters = [
    {
      label: 'Total transactions',
      historical: totalTransactions != null,
      value: formatTransactionCount(totalTransactions),
    },
    {
      label: 'Price updates (24h)',
      value: formatTransactionCount(txsStatsApiQuery.data.price_updates_count_24h),
    },
    {
      label: 'Total price updates',
      historical: txsStatsApiQuery.data.total_price_updates_count != null,
      value: formatTransactionCount(txsStatsApiQuery.data.total_price_updates_count),
    },
    operationalTxns24hArbitrum ? {
      label: `${ txsStatsQuery.data?.operational_transactions_24h?.title ?
        getStatsLabelFromTitle(txsStatsQuery.data.operational_transactions_24h.title) :
        'Daily op txns' } (24h)`,
      value: Number(operationalTxns24hArbitrum).toLocaleString(),
    } : null,
    operationalTxns24hOptimistic ? {
      label: `${ txsStatsQuery.data?.op_stack_operational_transactions_24h?.title ?
        getStatsLabelFromTitle(txsStatsQuery.data.op_stack_operational_transactions_24h.title) :
        'Daily op txns' } (24h)`,
      value: Number(operationalTxns24hOptimistic).toLocaleString(),
    } : null,
  ].filter(item => item !== null);

  return (
    <Box { ...props }>
      <Box
        css={{
          '& [data-scan-stat]': { minH: '82px', p: 4, bg: 'bg.surface', borderRadius: '12px', boxShadow: 'card', borderWidth: '1px', gap: 1 },
          '& [data-label]': { textTransform: 'uppercase', fontSize: '12px', color: 'text.muted' },
          '& [data-value]': { fontSize: '18px', lineHeight: '24px' },
        }}
        display="grid"
        gridTemplateColumns={{
          base: 'minmax(0, 1fr)',
          md: 'repeat(2, minmax(0, 1fr))',
          lg: `repeat(${ getTransactionStatsColumns(items.length || 1) }, minmax(0, 1fr))`,
        }}
        rowGap={ 3 }
        columnGap={ 3 }

        data-scan-stat-row

      >
        { items.map((item) => {
          const card = (
            <ScanStatCard
              label={ item.label }
              value={ isLoading ? '—' : item.value }
              delta={ isLoading || statsQuery.isPlaceholderData ? undefined : item.delta }
              hint={ item.hint }
              isLoading={ isLoading }
            />
          );

          return item.href && !isLoading ? (
            <Link key={ item.label } href={ route(item.href) } variant="plain" display="block">{ card }</Link>
          ) : (
            <React.Fragment key={ item.label }>{ card }</React.Fragment>
          );
        }) }
      </Box>
      <Flex gap={ 4 } rowGap={ 1 } wrap="wrap" mt={ 3 } color="text.muted" fontSize="12.5px">
        { counters.map(({ label, value, historical }) => (
          <Flex key={ label } data-scan-stat={ label } gap={ 1 } wrap={ historical && config.chain.historyStart ? 'wrap' : undefined }>
            { label }:
            <Skeleton loading={ isLoading } data-value color="text.primary">{ isLoading ? '—' : value }</Skeleton>
            { !isLoading && historical && <HistoryStart/> }
          </Flex>
        )) }
      </Flex>
    </Box>
  );
};

export default React.memo(TxsStats);
