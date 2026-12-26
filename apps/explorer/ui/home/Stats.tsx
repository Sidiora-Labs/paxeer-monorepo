import { Box, Flex, Grid, chakra } from '@chakra-ui/react';
import BigNumber from 'bignumber.js';
import React from 'react';

import type { ChainIndicatorId } from 'types/homepage';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import { formatCount, formatMoney, formatPrice } from 'lib/formatMarket';
import gasPriceGwei from 'lib/gasPriceGwei';
import { HOMEPAGE_STATS } from 'stubs/stats';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tooltip } from 'toolkit/chakra/tooltip';
import FallbackRpcIcon from 'ui/shared/fallbacks/FallbackRpcIcon';
import HistoryStart from 'ui/shared/HistoryStart';
import IconSvg from 'ui/shared/IconSvg';
import NativeTokenIcon from 'ui/shared/NativeTokenIcon';

import StatsDegraded from './fallbacks/StatsDegraded';
import { homeCard, homeLabel, homePill } from './homeStyles';
import ChainIndicatorsChart from './indicators/ChainIndicatorsChart';
import useChartDataQuery from './indicators/useChartDataQuery';

const HISTORY_DAYS = 14;
const symbol = config.chain.currency.symbol;
const secondary = config.chain.secondaryCoin.symbol;

const StatsHistory = React.memo(function StatsHistory({ indicatorId, title }: { indicatorId: ChainIndicatorId; title: string }) {
  const chartQuery = useChartDataQuery(indicatorId, HISTORY_DAYS);
  return <ChainIndicatorsChart isLoading={ false } title={ title } compact={ indicatorId === 'daily_txs' } chartQuery={ chartQuery }/>;
});

export const MarketCharts = () => {
  const charts = [
    { id: 'coin_price' as const, title: `${ symbol } price` },
    { id: 'market_cap' as const, title: `${ symbol } market cap` },
    { id: 'secondary_coin_price' as const, title: `${ secondary } price` },
    { id: 'secondary_coin_market_cap' as const, title: `${ secondary } market cap` },
  ].filter(({ id }) => config.UI.homepage.charts.includes(id));

  if (!charts.length) return null;

  return (
    <Grid mt={ 4 } autoRows="1fr" templateColumns={{ base: 'minmax(0, 1fr)', lg: 'repeat(2, minmax(0, 1fr))' }} gap={ 4 }>
      { charts.map(({ id, title }) => (
        <Box key={ id } data-label="home-market-history" data-indicator={ id } p={ 4 } { ...homeCard }>
          <StatsHistory indicatorId={ id } title={ title }/>
        </Box>
      )) }
    </Grid>
  );
};

interface MetricProps {
  label: string;
  icon: React.ReactNode;
  loading: boolean;
  children: React.ReactNode;
}

const Metric = ({ label, icon, loading, children }: MetricProps) => (
  <Flex minH="66px" gap={ 3 } alignItems="center" color="text.secondary" _last={{ borderTopWidth: '1px', borderColor: 'border.divider' }}>
    { icon }
    <Box minW={ 0 } overflowWrap="anywhere">
      <Box as="h2" { ...homeLabel } mb="3px">{ label }</Box>
      <Skeleton loading={ loading } fontSize="15.5px" lineHeight="20px" color="text.primary" minW={ loading ? '120px' : undefined }>
        { loading ? <Box h="20px"/> : children }
      </Skeleton>
    </Box>
  </Flex>
);

function useLatestHeight() {
  // Observe the list cache, including its socket flushes, without starting a second request.
  const { data, isFetching } = useApiQuery('general:homepage_blocks', {
    queryOptions: { enabled: false, select: blocks => blocks[0]?.height },
  });
  return { data, isFetching };
}

const LatestHeight = () => {
  const { data, isFetching } = useLatestHeight();
  if (data == null) return <Skeleton loading={ isFetching } display="inline-block" minW={ isFetching ? '80px' : undefined }>—</Skeleton>;
  return <Link data-touch-inline href={ route({ pathname: '/block/[height_or_hash]', query: { height_or_hash: String(data) } }) }>{ formatCount(data) }</Link>;
};

interface Figures {
  total?: string;
  addresses?: string;
  transactions?: string;
  evmTransactions?: string;
  priceSubmissions?: string;
  blockTime?: number;
  gasPrice?: string;
  loading: boolean;
  fallback?: boolean;
  price?: string;
  change?: number | null;
  cap?: string;
  secondaryPrice?: string;
  secondaryCap?: string;
  tps?: string;
}

function useDailyRate(count: string | null | undefined, updatedAt: number) {
  const midnight = new Date(updatedAt).setUTCHours(0, 0, 0, 0);
  const elapsed = (updatedAt - midnight) / 1000;
  const today = new Date().setUTCHours(0, 0, 0, 0);
  const showRate = updatedAt > 0 && midnight === today && elapsed >= 60 && count != null && Number.isFinite(Number(count));

  // Expire the cached rate even if the page stays idle across midnight.
  const [ , refresh ] = React.useReducer((value: number) => value + 1, 0);
  React.useEffect(() => {
    if (!showRate) return;
    const nextMidnight = new Date(updatedAt).setUTCHours(24, 0, 0, 0);
    const timer = window.setTimeout(refresh, nextMidnight - Date.now());
    return () => window.clearTimeout(timer);
  }, [ showRate, updatedAt ]);

  return showRate ? (Number(count) / elapsed).toFixed(1) : undefined;
}

const Summary = (props: Figures) => {
  const { total, addresses, transactions, evmTransactions, priceSubmissions, blockTime, gasPrice, loading, fallback,
    price, change, cap, secondaryPrice, secondaryCap, tps } = props;
  const split = Boolean(evmTransactions || priceSubmissions);
  const { data: height } = useLatestHeight();
  const blockTotal = height != null && total && BigNumber(total.replaceAll(',', '')).lt(height) ? formatCount(height) : total;
  const pills = [
    { id: 'wallet_addresses', label: 'Wallet addresses', value: addresses, href: route({ pathname: '/accounts' }) },
    { id: 'gas_tracker', label: 'Gas price', value: gasPrice },
    { id: 'total_blocks', label: 'Total blocks', value: blockTotal, href: route({ pathname: '/blocks' }) },
  ];
  const showPrice = !config.UI.nativeCoinPrice.isHidden;
  return (
    <>
      <Grid { ...homeCard } data-label="home-summary" p="16px"
        css={ split ? {
          '& > div:nth-child(-n+2)': { display: 'grid', gridTemplateRows: { lg: 'subgrid' }, gridRow: { lg: 'span 2' } },
          '& > div:last-child': { gridRow: { lg: 'span 2' } },
          '& > div:nth-child(-n+2) > div:first-of-type': { py: 2 },
        } : undefined } templateColumns={{ base: 'minmax(0, 1fr)', lg: 'repeat(3, minmax(0, 1fr))' }}>
        <Box pr={{ lg: 4 }}>
          <Metric label={ `${ symbol } price` } icon={ <NativeTokenIcon boxSize="28px" isLoading={ loading }/> } loading={ loading }>
            { showPrice && price ? price : '—' }
            { showPrice && price && change != null && Number.isFinite(change) && (
              <chakra.span color={ change < 0 ? 'negative' : 'positive' }> ({ change.toFixed(2) }%)</chakra.span>
            ) }
            { secondary && secondaryPrice && <chakra.span color="text.secondary"> · { secondary } { secondaryPrice }</chakra.span> }
          </Metric>
          <Metric label={ `${ symbol } market cap` } icon={ <IconSvg name="globe" boxSize="28px"/> } loading={ loading }>
            { cap ?? '—' }
            { secondary && secondaryCap && <chakra.span color="text.secondary"> · { secondary } { secondaryCap }</chakra.span> }
          </Metric>
        </Box>
        <Box px={{ lg: 4 }} borderInlineWidth={{ lg: '1px' }} borderBlockWidth={{ base: '1px', lg: '0' }} borderColor="border.divider">
          <Metric label="Transactions" icon={ <IconSvg name="txn_batches" boxSize="28px"/> } loading={ loading }>
            <chakra.span data-stat="total_txs">
              <Link data-touch-inline href={ route({ pathname: '/txs' }) } data-value color={ transactions ? undefined : 'text.muted' }>
                { transactions ?? '—' }
              </Link>
            </chakra.span>
            { tps && (
              <Tooltip content="Average transactions per second since midnight UTC">
                <chakra.span color="text.muted"> ({ tps } TPS)</chakra.span>
              </Tooltip>
            ) }
            { transactions && <HistoryStart inline/> }
            { evmTransactions && (
              <chakra.span display="block" color="text.muted" fontSize="sm">EVM transactions { evmTransactions }<HistoryStart inline/></chakra.span>
            ) }
            { priceSubmissions && (
              <chakra.span display="block" color="text.muted" fontSize="sm">Price submissions { priceSubmissions }<HistoryStart inline/></chakra.span>
            ) }
          </Metric>
          <Metric label="Latest block" icon={ <IconSvg name="clock" boxSize="28px"/> } loading={ loading }>
            <LatestHeight/>
            <chakra.span data-stat="average_block_time" color="text.muted" aria-label="Average block time">
              { ' (' }
              <chakra.span data-value color="text.muted">{ blockTime != null && Number.isFinite(blockTime) ? `${ blockTime.toFixed(1) }s` : '—' }</chakra.span>)
            </chakra.span>
            { fallback && <FallbackRpcIcon/> }
          </Metric>
        </Box>
        <Box data-label="home-stats-history" data-indicator="daily_txs" minW={ 0 } pl={{ lg: 4 }} pt={{ base: 4, lg: 0 }}>
          <StatsHistory indicatorId="daily_txs" title={ `${ config.chain.name } transaction history in ${ HISTORY_DAYS } days` }/>
        </Box>
      </Grid>
      <Flex flexWrap="wrap" gap={ 2 } mt={ 2 }>
        { pills.map(({ id, label, value, href }) => (
          <Flex key={ id } data-stat={ id } { ...homePill } bg="bg.surface" fontWeight="normal" alignItems="center" gap={ 1 } flexWrap="wrap">
            <Box as="h2" color="text.muted">{ label }</Box>
            <Skeleton loading={ loading } data-value fontWeight="medium" color={ value ? 'text.primary' : 'text.muted' } overflowWrap="anywhere">
              { loading && <Box h="16px" w="64px"/> }
              { !loading && (href && value ? <Link href={ href } data-touch-inline>{ value }</Link> : value ?? '—') }
            </Skeleton>
            { !loading && value && id === 'wallet_addresses' && <HistoryStart/> }
            { fallback && gasPrice && id === 'gas_tracker' && <FallbackRpcIcon/> }
          </Flex>
        )) }
      </Flex>
    </>
  );
};

const Stats = () => {
  const apiQuery = useApiQuery('general:stats', {
    queryOptions: { refetchOnMount: false, placeholderData: HOMEPAGE_STATS },
  });
  const api = apiQuery.data;
  const blockTime = api?.average_block_time != null ? api.average_block_time / 1000 : undefined;
  const gasPrice = gasPriceGwei(api?.gas_prices?.average);
  const loading = apiQuery.isPlaceholderData || apiQuery.isPending;
  const tps = useDailyRate(api?.transactions_today, apiQuery.dataUpdatedAt);

  return (
    <Box as="section" aria-label="Network statistics" data-label="home-stats" position="relative" mt="-48px" zIndex={ 1 }>
      { apiQuery.isError ? <StatsDegraded>{ figures => <Summary { ...figures } fallback/> }</StatsDegraded> : (
        <Summary
          loading={ loading }
          total={ formatCount(api?.total_blocks) }
          addresses={ formatCount(api?.total_addresses) }
          transactions={ formatCount(api?.total_transactions) }
          evmTransactions={ formatCount(api?.total_evm_transactions) }
          priceSubmissions={ formatCount(api?.total_price_submissions) }
          blockTime={ blockTime }
          gasPrice={ gasPrice != null && Number.isFinite(gasPrice) ? `${ new BigNumber(gasPrice).toFormat() } Gwei` : undefined }
          price={ formatPrice(api?.coin_price) }
          change={ api?.coin_price_change_percentage }
          cap={ formatMoney(api?.market_cap) }
          secondaryPrice={ formatPrice(api?.secondary_coin_price) }
          secondaryCap={ formatMoney(api?.secondary_coin_market_cap) }
          tps={ tps }
        />
      ) }
    </Box>
  );
};

export default Stats;
