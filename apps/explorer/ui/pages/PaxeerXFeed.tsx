import { Box, Flex, Grid } from '@chakra-ui/react';
import { useQueryClient } from '@tanstack/react-query';
import React from 'react';

import type { SocketMessage } from 'lib/socket/types';
import type { FeedMarketsResponse, PriceUpdateItem } from 'types/api/paxeerXFeed';

import useApiQuery, { getResourceKey } from 'lib/api/useApiQuery';
import useSocketBuffer from 'lib/socket/useSocketBuffer';
import useSocketMessage from 'lib/socket/useSocketMessage';
import applyPriceUpdates from 'ui/paxeerX/feed/applyPriceUpdates';
import PaxeerXFeedMarketsTable from 'ui/paxeerX/feed/PaxeerXFeedMarketsTable';
import useFeedSocket, { FEED_OVERVIEW_BUFFER_LIMIT } from 'ui/paxeerX/feed/useFeedSocket';
import useTablePage from 'ui/paxeerX/useTablePage';
import TextAd from 'ui/shared/ad/TextAd';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import IconSvg from 'ui/shared/IconSvg';
import { usePageQuerySnapshot } from 'ui/shared/PageQuerySnapshot';
import { EmptyState, Footnote, formatScanTableCount, StatCard, TableCard, TitleRow } from 'ui/shared/scan';
import SocketAlert from 'ui/shared/SocketAlert';

const PaxeerXFeed = () => {
  const queryClient = useQueryClient();
  const snapshot = usePageQuerySnapshot('general:paxeer_x_feed_markets');

  const reconcileMarkets = React.useCallback(async() => {
    const queryKey = getResourceKey('general:paxeer_x_feed_markets');
    await queryClient.cancelQueries({ queryKey, exact: true });
    await queryClient.invalidateQueries({ queryKey, exact: true });
  }, [ queryClient ]);

  const { channel, refetchInterval, isSocketDown } = useFeedSocket({
    topic: 'paxeer_x_feed:new_update', isDisabled: false, onJoin: reconcileMarkets,
  });

  const { data, isError, isPending, isPlaceholderData } = useApiQuery('general:paxeer_x_feed_markets', {
    queryOptions: { refetchInterval, placeholderData: snapshot },
  });

  const handleFlush = React.useCallback((updates: Array<PriceUpdateItem>) => {
    const snapshot = queryClient.getQueryData<FeedMarketsResponse>(getResourceKey('general:paxeer_x_feed_markets'));
    const markets = new Set(snapshot?.items.map((market) => market.market_id));
    const hasUnknownMarket = updates.some((update) => update.status === 'ok' &&
      update.price_update.observations.some((observation) => observation.accepted && !markets.has(observation.market_id)));
    queryClient.setQueryData(getResourceKey('general:paxeer_x_feed_markets'), (prevData: FeedMarketsResponse | undefined) => {
      return prevData ? applyPriceUpdates(prevData, updates) : prevData;
    });
    if (hasUnknownMarket) {
      void reconcileMarkets();
    }
  }, [ queryClient, reconcileMarkets ]);

  const { push, hoverProps } = useSocketBuffer<PriceUpdateItem>({ onFlush: handleFlush, limit: FEED_OVERVIEW_BUFFER_LIMIT });

  const handleNewUpdate: SocketMessage.PaxeerXFeedNewUpdate['handler'] = React.useCallback((payload) => {
    push(payload);
  }, [ push ]);

  useSocketMessage({
    channel,
    event: 'new_update',
    handler: handleNewUpdate,
  });

  const items = data?.items ?? [];
  const loading = isPending || isPlaceholderData;
  const { rows, pagination, pageSize } = useTablePage(items, loading);
  const priced = items.filter(item => item.latest).length;

  return (
    <Flex direction="column" gap={ 4 }>
      <TitleRow kind="Price feed" icon={ <IconSvg name="pie_chart" boxSize={ 7 } color="accent"/> }/>
      <TextAd/>
      <Grid templateColumns={{ base: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' }} gap={ 3 }>
        <StatCard label="Markets" value={ data ? items.length.toLocaleString() : '—' }/>
        <StatCard label="With prices" value={ data ? priced.toLocaleString() : '—' }/>
        <StatCard label="Awaiting prices" value={ data ? (items.length - priced).toLocaleString() : '—' }/>
        <StatCard label="Chain head" value={ data?.chain_head.toLocaleString() ?? '—' }/>
      </Grid>
      { isSocketDown && <Box role="alert"><SocketAlert/></Box> }
      <TableCard
        summary={ data ? formatScanTableCount({ kind: 'total', value: items.length, itemsName: 'markets' }) : 'Markets' }
        note={ data && `Latest submitted prices per market at chain head block ${ data.chain_head.toLocaleString() }` }
        pagination={ pagination }
        pageSize={ pageSize }
      >
        { isError && <DataFetchAlert/> }
        { !isError && rows.length > 0 && (
          <Box { ...hoverProps }>
            <PaxeerXFeedMarketsTable items={ rows } isLoading={ loading }/>
          </Box>
        ) }
        { !isError && !rows.length && loading && <Box p={ 4 } minH="340px" role="status">Loading markets…</Box> }
        { !isError && !rows.length && !loading && <EmptyState description="There are no price feed markets."/> }
      </TableCard>
      <Footnote>Each market shows its latest submitted prices. Changes and update counts reflect live submissions observed since the last snapshot.</Footnote>
    </Flex>
  );
};

export default PaxeerXFeed;
