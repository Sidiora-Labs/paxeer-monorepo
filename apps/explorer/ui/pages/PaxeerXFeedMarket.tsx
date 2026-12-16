import { Box, Flex, Grid } from '@chakra-ui/react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/router';
import React from 'react';

import type { SocketMessage } from 'lib/socket/types';
import type { MarketUpdate, MarketUpdatesResponse } from 'types/api/paxeerXFeed';

import useApiQuery, { getResourceKey } from 'lib/api/useApiQuery';
import throwOnAbsentParamError from 'lib/errors/throwOnAbsentParamError';
import getQueryParamString from 'lib/router/getQueryParamString';
import useSocketBuffer from 'lib/socket/useSocketBuffer';
import useSocketMessage from 'lib/socket/useSocketMessage';
import PaxeerXFeedMarketUpdatesTable from 'ui/paxeerX/feed/PaxeerXFeedMarketUpdatesTable';
import PaxeerXFeedObservationsTable from 'ui/paxeerX/feed/PaxeerXFeedObservationsTable';
import PriceChange from 'ui/paxeerX/feed/PriceChange';
import PriceValue from 'ui/paxeerX/feed/PriceValue';
import useFeedSocket, { FEED_HISTORY_BUFFER_LIMIT } from 'ui/paxeerX/feed/useFeedSocket';
import TextAd from 'ui/shared/ad/TextAd';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import IconSvg from 'ui/shared/IconSvg';
import { usePageQuerySnapshot } from 'ui/shared/PageQuerySnapshot';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, Footnote, ScanSectionTabs, SummaryCard, SummaryItem, TableCard, TitleRow } from 'ui/shared/scan';
import SocketAlert from 'ui/shared/SocketAlert';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';

export const FEED_HISTORY_WINDOW_LIMIT = 2 * FEED_HISTORY_BUFFER_LIMIT;

// Newest first, the order the endpoint pages in.
const byNewest = (a: MarketUpdate, b: MarketUpdate) => b.block_number - a.block_number || b.index - a.index;

function handleFlush(prevData: MarketUpdatesResponse | undefined, updates: Array<MarketUpdate>) {
  if (!prevData) {
    return prevData;
  }

  const known = new Set(prevData.items.map((item) => item.update_hash));
  const fresh = updates.filter((item) => {
    if (known.has(item.update_hash) || (prevData.items[0] && byNewest(item, prevData.items[0]) >= 0)) {
      return false;
    }

    known.add(item.update_hash);
    return true;
  });

  if (fresh.length === 0) {
    return prevData;
  }

  const combined = [ ...fresh, ...prevData.items ].sort(byNewest);
  const items = combined.slice(0, FEED_HISTORY_WINDOW_LIMIT);
  const last = items[items.length - 1];
  // The backend cursor is exclusive. Continue immediately after the last visible row so
  // displaced rows, including the initial snapshot, remain reachable without retaining them.
  const nextPageParams = combined.length > items.length ? {
    block_number: last.block_number,
    index: last.index,
  } : prevData.next_page_params;

  return { ...prevData, items, next_page_params: nextPageParams };
}

const PaxeerXFeedMarket = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const id = getQueryParamString(router.query.id);
  throwOnAbsentParamError(id);
  const snapshot = usePageQuerySnapshot('general:paxeer_x_feed_market_updates', { pathParams: { id } });
  const marketsSnapshot = usePageQuerySnapshot('general:paxeer_x_feed_markets');

  const page = getQueryParamString(router.query.page);
  const isFirstPage = !page || page === '1';

  const handleJoin = React.useCallback(() => {
    queryClient.invalidateQueries({
      queryKey: getResourceKey('general:paxeer_x_feed_market_updates', { pathParams: { id } }),
      exact: true,
    });
  }, [ id, queryClient ]);

  const { channel, refetchInterval, isSocketDown } = useFeedSocket({
    topic: `paxeer_x_feed:market:${ id }`,
    isDisabled: !id || !isFirstPage,
    onJoin: handleJoin,
  });

  const marketsQuery = useApiQuery('general:paxeer_x_feed_markets', { queryOptions: { placeholderData: marketsSnapshot } });
  const market = marketsQuery.data?.items.find((item) => String(item.market_id) === id);

  const { data, isError, isPending, isPlaceholderData, pagination } = useQueryWithPages({
    resourceName: 'general:paxeer_x_feed_market_updates',
    pathParams: { id },
    options: { refetchInterval: isFirstPage ? refetchInterval : false, gcTime: 0, placeholderData: snapshot },
  });

  const handleUpdatesFlush = React.useCallback((updates: Array<MarketUpdate>) => {
    queryClient.setQueryData(getResourceKey('general:paxeer_x_feed_market_updates', { pathParams: { id } }), (prevData: MarketUpdatesResponse | undefined) => {
      return handleFlush(prevData, updates);
    });
  }, [ id, queryClient ]);

  const { push, hoverProps } = useSocketBuffer<MarketUpdate>({ onFlush: handleUpdatesFlush, limit: FEED_HISTORY_BUFFER_LIMIT });

  const handleNewUpdate: SocketMessage.PaxeerXFeedMarketNewUpdate['handler'] = React.useCallback((payload) => {
    push(payload);
  }, [ push ]);

  useSocketMessage({
    channel,
    event: 'new_update',
    handler: handleNewUpdate,
  });

  const [ tab, setTab ] = React.useState('updates');
  const items = data?.items ?? [];
  const latest = isFirstPage && items[0] && (!market?.latest || byNewest(items[0], market.latest) <= 0) ? items[0] : market?.latest;
  const previous = latest === items[0] ? items[1] : undefined;
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const recent = items.filter(item => Date.parse(item.timestamp) >= cutoff).length;
  const incomplete = Boolean(data?.next_page_params && recent === items.length);
  const observations = tab === 'observations';

  return (
    <Flex direction="column" gap={ 4 }>
      <TitleRow kind="Market" subject={ market?.symbol ?? `#${ id }` } icon={ <IconSvg name="pie_chart" color="accent" boxSize={ 7 }/> }/>
      <TextAd/>
      { isSocketDown && <Box role="alert"><SocketAlert/></Box> }
      <Grid gap={ 3 } templateColumns={{ base: '1fr', lg: 'repeat(3, minmax(0, 1fr))' }}>
        <SummaryCard title="Price">
          <SummaryItem label="Index price">
            { latest ? <PriceValue value={ latest.index_price }/> : '—' }
          </SummaryItem>
          <SummaryItem label="Change since previous update">
            { latest ? <PriceChange current={ latest.index_price } previous={ previous?.index_price }/> : '—' }
          </SummaryItem>
          <SummaryItem label="Mark price">{ latest ? <PriceValue value={ latest.mark_price }/> : '—' }</SummaryItem>
        </SummaryCard>
        <SummaryCard title="Activity">
          <SummaryItem label="Last update">{ latest ? <TimeWithTooltip timestamp={ latest.timestamp } enableIncrement/> : '—' }</SummaryItem>
          <SummaryItem label="Updates in 24 h">
            { isFirstPage && data && !isPlaceholderData ? `${ recent }${ incomplete ? '+' : '' }` : '—' }
          </SummaryItem>
          <SummaryItem label="Latest block">{ latest ? <BlockEntity number={ latest.block_number } noIcon/> : '—' }</SummaryItem>
        </SummaryCard>
        <SummaryCard title="Feed">
          <SummaryItem label="Contract">— (native submissions)</SummaryItem>
          <SummaryItem label="Source">{ market?.chainflow_symbol ?? '—' }</SummaryItem>
          <SummaryItem label="Market ID">{ id }</SummaryItem>
        </SummaryCard>
      </Grid>
      <Flex direction="column" mt={ 4 } gap={ 3 }>
        <ScanSectionTabs items={ [ { id: 'updates', title: 'Updates' }, { id: 'observations', title: 'Observations' } ] }
          value={ tab } onValueChange={ setTab }/>
        <TableCard
          summary={ market ? `${ market.symbol } · ${ market.chainflow_symbol }` : `Market ${ id }` }
          note={ observations ? 'Source observations for the submissions on this page' :
            `Showing page ${ pagination.page } of the submitted prices, newest first. Change is against the previous update.` }
          pagination={ pagination.isVisible ? pagination : undefined }
        >
          { isError && <DataFetchAlert/> }
          { !isError && items.length > 0 && (
            <Box { ...hoverProps }>
              { observations ? (
                <PaxeerXFeedObservationsTable items={ items.map(item => ({
                  ...item, market_id: Number(id), symbol: market?.symbol ?? null,
                })) }/>
              ) : <PaxeerXFeedMarketUpdatesTable items={ items } isLoading={ isPlaceholderData }/> }
            </Box>
          ) }
          { !isError && !items.length && isPending && <Box p={ 4 } role="status">Loading updates…</Box> }
          { !isError && !items.length && !isPending && <EmptyState description="There are no price updates for this market."/> }
        </TableCard>
        <Footnote>Market history shows submitted prices. A plus sign means the latest page covers only part of the last 24 hours.</Footnote>
      </Flex>
    </Flex>
  );
};

export default PaxeerXFeedMarket;
