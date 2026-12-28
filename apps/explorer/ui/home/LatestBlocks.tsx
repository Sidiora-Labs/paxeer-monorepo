import { Box, chakra, Text } from '@chakra-ui/react';
import { useQueryClient } from '@tanstack/react-query';
import { upperFirst } from 'es-toolkit';
import React from 'react';

import type { SocketMessage } from 'lib/socket/types';
import type { Block, BlocksResponse } from 'types/api/block';

import useApiFetch from 'lib/api/useApiFetch';
import useApiQuery, { getResourceKey } from 'lib/api/useApiQuery';
import { mergeBlockCounts, shareLatestBlocks } from 'lib/block/blockCounts';
import dayjs from 'lib/date/dayjs';
import getNetworkUtilizationParams from 'lib/networks/getNetworkUtilizationParams';
import useListSocket, { liveListOptions } from 'lib/socket/useListSocket';
import useSocketBuffer from 'lib/socket/useSocketBuffer';
import useSocketMessage from 'lib/socket/useSocketMessage';
import { BLOCK } from 'stubs/block';
import { HOMEPAGE_STATS } from 'stubs/stats';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tooltip } from 'toolkit/chakra/tooltip';
import { useReducedMotion } from 'toolkit/hooks/useReducedMotion';
import { nbsp } from 'toolkit/utils/htmlEntities';
import { getNetworkUtilizationColor } from 'ui/blocks/networkUtilizationColors';
import FallbackRpcIcon from 'ui/shared/fallbacks/FallbackRpcIcon';
import { LIVE_LIST_PAUSED } from 'ui/shared/SocketNewItemsNotice';

import consecutiveBlocks from './consecutiveBlocks';
import LatestBlocksDegraded from './fallbacks/LatestBlocksDegraded';
import { useHomeRpcDataContext } from './fallbacks/rpcDataContext';
import { HomeEmpty } from './HomeRow';
import HomeTableSection from './HomeTableSection';
import LatestBlocksItem from './LatestBlocksItem';

const blocksMaxCount = 6;
// The buffer counts messages, including repeats for the same height.
const blockMessageLimit = 60;

function mergeBlocks(previous: Array<Block>, incoming: Array<Block>) {
  const byHeight = new Map(previous.map(block => [ block.height, block ]));
  incoming.forEach(block => byHeight.set(block.height, mergeBlockCounts(byHeight.get(block.height), block)));
  return Array.from(byHeight.values()).sort((a, b) => b.height - a.height).slice(0, blocksMaxCount + 1);
}

function getBlockDurations(blocks: Array<Block>): Array<number | undefined> {
  return blocks.map((block, index) => {
    const parent = blocks[index + 1];

    if (!parent || parent.height !== block.height - 1) {
      return undefined;
    }

    const seconds = dayjs(block.timestamp).diff(dayjs(parent.timestamp), 'second');

    return seconds >= 0 ? seconds : undefined;
  });
}

const LatestBlocks = () => {
  const { data, isPlaceholderData, isError, refetch } = useApiQuery('general:homepage_blocks', {
    queryOptions: {
      ...liveListOptions,
      placeholderData: Array(blocksMaxCount).fill(BLOCK),
      // A reconnect can also refetch the snapshot after newer socket rows have arrived.
      structuralSharing: shareLatestBlocks,
    },
  });

  const queryClient = useQueryClient();
  const statsQueryResult = useApiQuery('general:stats', {
    queryOptions: {
      refetchOnMount: false,
      placeholderData: HOMEPAGE_STATS,
    },
  });

  const rpcDataContext = useHomeRpcDataContext();
  const isRpcData = rpcDataContext.isEnabled && !rpcDataContext.isLoading && !rpcDataContext.isError && rpcDataContext.subscriptions.includes('latest-blocks');

  // Later messages for the same height include the indexed price updates.
  const handleFlush = React.useCallback((blocks: Array<Block>) => {
    queryClient.setQueryData(getResourceKey('general:homepage_blocks'), (previous: Array<Block> = []) => mergeBlocks(previous, blocks));
  }, [ queryClient ]);

  const { push: pushBlock, hoverProps } = useSocketBuffer<Block>({
    isPaused: useReducedMotion(),
    onFlush: handleFlush,
    limit: blockMessageLimit,
  });

  const handleNewBlockMessage: SocketMessage.NewBlock['handler'] = React.useCallback((payload) => {
    pushBlock(payload.block);
  }, [ pushBlock ]);

  const { channel, paused } = useListSocket({
    refetch,
    topic: 'blocks:new_block',
    isDisabled: isPlaceholderData || !data,
  });
  useSocketMessage({
    channel,
    event: 'new_block',
    handler: handleNewBlockMessage,
  });

  const rows = data?.slice(0, blocksMaxCount) ?? [];
  const dataToShow = isPlaceholderData ? rows : consecutiveBlocks(rows);
  const missingHeight = dataToShow.length < rows.length ? rows[0].height - dataToShow.length : undefined;
  const requestedHeight = React.useRef(-1);
  const apiFetch = useApiFetch();

  React.useEffect(() => {
    if (missingHeight === undefined || missingHeight <= requestedHeight.current) {
      return;
    }

    // Ask once even if the indexer is missing this height too. Live rows win over a late answer.
    requestedHeight.current = missingHeight;
    apiFetch<'general:blocks', BlocksResponse>('general:blocks', { queryParams: { type: 'block' } })
      .then(response => {
        if (!('items' in response)) {
          return;
        }
        queryClient.setQueryData(getResourceKey('general:homepage_blocks'), (current: Array<Block> | undefined) =>
          current && mergeBlocks(response.items.filter(block => block.height <= missingHeight), current));
      })
      .catch(() => undefined);
  }, [ apiFetch, missingHeight, queryClient ]);

  const durations = React.useMemo(() => isPlaceholderData ? [] : getBlockDurations(data?.slice(0, blocksMaxCount + 1) ?? []), [ data, isPlaceholderData ]);

  const utilization = statsQueryResult.data?.network_utilization_percentage;
  const networkUtilization = typeof utilization === 'number' ? getNetworkUtilizationParams(utilization) : undefined;

  const note = (
    <>
      { typeof utilization === 'number' && networkUtilization && (
        <Skeleton loading={ statsQueryResult.isPlaceholderData } display="inline-block" textStyle="text.xs">
          <Text as="span" color="text.muted">
            Network utilization:{ nbsp }
          </Text>
          <Tooltip content={ `${ upperFirst(networkUtilization.load) } load` }>
            <Text as="span" color={ getNetworkUtilizationColor(networkUtilization.load) } fontWeight="bold">
              { utilization.toFixed(2) }%
            </Text>
          </Tooltip>
        </Skeleton>
      ) }
      { statsQueryResult.data?.celo && (
        <Box whiteSpace="pre-wrap" textStyle="text.xs" color="text.muted">
          <span>Current epoch: </span>
          <chakra.span fontWeight="bold">#{ statsQueryResult.data.celo.epoch_number }</chakra.span>
        </Box>
      ) }
    </>
  );

  const content = (() => {
    if (isError && !data) {
      return <LatestBlocksDegraded maxNum={ blocksMaxCount }/>;
    }

    if (!dataToShow.length) {
      return <HomeEmpty>No latest blocks found.</HomeEmpty>;
    }

    return (
      <Box data-label="latest-blocks-rows" display="grid" gridTemplateRows={ `repeat(${ blocksMaxCount }, 1fr)` } { ...hoverProps }>
        { dataToShow.map((block, index) => (
          <LatestBlocksItem
            key={ String(block.height) + (isPlaceholderData ? String(index) : '') }
            block={ block }
            duration={ durations[index] }
            isLoading={ isPlaceholderData }
          />
        )) }
      </Box>
    );
  })();

  return (
    <HomeTableSection
      title="Latest Blocks"
      href={{ pathname: '/blocks' }}
      stackNoteOnMobile
      note={ paused ? <span role="status">{ LIVE_LIST_PAUSED }</span> : note }
      actions={ isRpcData ? <FallbackRpcIcon/> : undefined }
    >
      { content }
    </HomeTableSection>
  );
};

export default LatestBlocks;
