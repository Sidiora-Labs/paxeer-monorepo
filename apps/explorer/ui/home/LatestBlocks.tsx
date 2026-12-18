import { Box, chakra, Text } from '@chakra-ui/react';
import { useQueryClient } from '@tanstack/react-query';
import { upperFirst } from 'es-toolkit';
import React from 'react';

import type { SocketMessage } from 'lib/socket/types';
import type { Block } from 'types/api/block';

import useApiQuery, { getResourceKey } from 'lib/api/useApiQuery';
import dayjs from 'lib/date/dayjs';
import getNetworkUtilizationParams from 'lib/networks/getNetworkUtilizationParams';
import useSocketBuffer from 'lib/socket/useSocketBuffer';
import useSocketChannel from 'lib/socket/useSocketChannel';
import useSocketMessage from 'lib/socket/useSocketMessage';
import { BLOCK } from 'stubs/block';
import { HOMEPAGE_STATS } from 'stubs/stats';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tooltip } from 'toolkit/chakra/tooltip';
import { useReducedMotion } from 'toolkit/hooks/useReducedMotion';
import { nbsp } from 'toolkit/utils/htmlEntities';
import { getNetworkUtilizationColor } from 'ui/blocks/networkUtilizationColors';
import FallbackRpcIcon from 'ui/shared/fallbacks/FallbackRpcIcon';

import LatestBlocksDegraded from './fallbacks/LatestBlocksDegraded';
import { useHomeRpcDataContext } from './fallbacks/rpcDataContext';
import { HomeEmpty } from './HomeRow';
import HomeTableSection from './HomeTableSection';
import LatestBlocksItem from './LatestBlocksItem';

const blocksMaxCount = 6;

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
  const { data, isPlaceholderData, isError } = useApiQuery('general:homepage_blocks', {
    queryOptions: {
      placeholderData: Array(blocksMaxCount).fill(BLOCK),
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

  // A block arrives before its price updates are indexed and is sent again once they are stored,
  // with transactions_count and price_update_count updated; the second message replaces the row.
  const handleFlush = React.useCallback((blocks: Array<Block>) => {
    queryClient.setQueryData(getResourceKey('general:homepage_blocks'), (prevData: Array<Block> | undefined) => {
      const nextData = prevData ? [ ...prevData ] : [];
      let changed = false;

      blocks.forEach((block) => {
        const index = nextData.findIndex((item) => item.height === block.height);

        if (index === -1) {
          nextData.push(block);
          changed = true;
          return;
        }

        const current = nextData[index];
        if (
          current.transactions_count !== block.transactions_count ||
          current.price_update_count !== block.price_update_count
        ) {
          nextData[index] = block;
          changed = true;
        }
      });

      if (!changed) {
        return prevData;
      }

      return nextData.sort((b1, b2) => b2.height - b1.height).slice(0, blocksMaxCount + 1);
    });
  }, [ queryClient ]);

  const { push: pushBlock, hoverProps } = useSocketBuffer<Block>({
    isPaused: useReducedMotion(),
    onFlush: handleFlush,
    limit: blocksMaxCount,
  });

  const handleNewBlockMessage: SocketMessage.NewBlock['handler'] = React.useCallback((payload) => {
    pushBlock(payload.block);
  }, [ pushBlock ]);

  const channel = useSocketChannel({
    topic: 'blocks:new_block',
    isDisabled: isPlaceholderData || isError,
  });
  useSocketMessage({
    channel,
    event: 'new_block',
    handler: handleNewBlockMessage,
  });

  const dataToShow = React.useMemo(() => data?.slice(0, blocksMaxCount) ?? [], [ data ]);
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
    if (isError) {
      return <LatestBlocksDegraded maxNum={ blocksMaxCount }/>;
    }

    if (!dataToShow.length) {
      return <HomeEmpty>No latest blocks found.</HomeEmpty>;
    }

    return (
      <Box data-label="latest-blocks-rows" { ...hoverProps }>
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
      note={ note }
      actions={ isRpcData ? <FallbackRpcIcon/> : undefined }
    >
      { content }
    </HomeTableSection>
  );
};

export default LatestBlocks;
