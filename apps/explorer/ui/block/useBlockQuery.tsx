import type { UseQueryResult } from '@tanstack/react-query';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React from 'react';
import type { Chain, GetBlockReturnType } from 'viem';

import type { SocketMessage } from 'lib/socket/types';
import type { Block } from 'types/api/block';

import type { ResourceError } from 'lib/api/resources';
import useApiQuery, { getResourceKey } from 'lib/api/useApiQuery';
import { retry } from 'lib/api/useQueryClientConfig';
import { shareBlock } from 'lib/block/blockCounts';
import { useMultichainContext } from 'lib/contexts/multichain';
import useSocketChannel from 'lib/socket/useSocketChannel';
import useSocketMessage from 'lib/socket/useSocketMessage';
import formatBlockData from 'lib/web3/rpc/formatBlockData';
import { BLOCK } from 'stubs/block';
import { SECOND } from 'toolkit/utils/consts';

import { isFutureBlockHeight, parseBlockHeight } from './blockHeight';
import useLatestBlockQuery from './useLatestBlockQuery';

type RpcResponseType = GetBlockReturnType<Chain, false, 'latest'> | null;

export type BlockQuery = UseQueryResult<Block, ResourceError<{ status: number }>> & {
  isDegradedData: boolean;
  isFutureBlock: boolean;
  latestBlockHeight?: bigint;
  isCheckingFallback: boolean;
};

interface Params {
  heightOrHash: string;
}

export default function useBlockQuery({ heightOrHash }: Params): BlockQuery {
  const [ isRefetchEnabled, setRefetchEnabled ] = React.useState(false);

  const apiQuery = useApiQuery<'general:block', { status: number }>('general:block', {
    pathParams: { height_or_hash: heightOrHash },
    queryOptions: {
      enabled: Boolean(heightOrHash),
      placeholderData: BLOCK,
      structuralSharing: shareBlock,
      refetchOnMount: false,
      retry: (failureCount, error) => {
        if (isRefetchEnabled) {
          return false;
        }

        return retry(failureCount, error);
      },
      refetchInterval: (): number | false => {
        return isRefetchEnabled ? 15 * SECOND : false;
      },
    },
  });

  const checkFallback = apiQuery.isError || apiQuery.errorUpdateCount > 0;
  const { rpcClient, chainId, height, isFetching } = useLatestBlockQuery(checkFallback);

  const rpcQuery = useQuery<RpcResponseType, unknown, Block | null>({
    queryKey: [ 'RPC', 'block', chainId, { heightOrHash } ],
    queryFn: async() => {
      if (!rpcClient) {
        return null;
      }

      const blockParams = heightOrHash.startsWith('0x') ? { blockHash: heightOrHash as `0x${ string }` } : { blockNumber: BigInt(heightOrHash) };
      return rpcClient.getBlock(blockParams).catch(() => null);
    },
    select: (block) => {
      return formatBlockData(block);
    },
    enabled: Boolean(rpcClient && checkFallback && (heightOrHash.startsWith('0x') || parseBlockHeight(heightOrHash) !== undefined)),
    retry: false,
    refetchOnMount: false,
  });

  React.useEffect(() => {
    if (apiQuery.isPlaceholderData || !rpcClient) {
      return;
    }

    if (apiQuery.isError && apiQuery.errorUpdateCount === 1) {
      setRefetchEnabled(true);
    } else if (!apiQuery.isError) {
      setRefetchEnabled(false);
    }
  }, [ apiQuery.errorUpdateCount, apiQuery.isError, apiQuery.isPlaceholderData, rpcClient ]);

  React.useEffect(() => {
    if (!rpcQuery.isPending && !rpcQuery.data) {
      setRefetchEnabled(false);
    }
  }, [ rpcQuery.data, rpcQuery.isPending ]);

  // Price updates are indexed after their block, so the block is sent again on blocks:new_block once
  // its submissions are stored; the open block takes the transaction and price update counts from that message.
  const queryClient = useQueryClient();
  const multichainContext = useMultichainContext();
  const blockHeight = apiQuery.data?.height;

  const handleNewBlockMessage: SocketMessage.NewBlock['handler'] = React.useCallback((payload) => {
    const block = payload.block;
    if (block.height !== blockHeight || (block.transactions_count == null && block.price_update_count == null)) {
      return;
    }

    const queryKey = getResourceKey('general:block', {
      pathParams: { height_or_hash: heightOrHash },
      chainId: multichainContext?.chain?.id,
    });

    queryClient.setQueryData(queryKey, (prevData: Block | undefined) => {
      if (!prevData || prevData.height !== block.height || prevData.hash !== block.hash) {
        return prevData;
      }

      const transactions = block.transactions_count ?? prevData.transactions_count;
      const updates = block.price_update_count ?? prevData.price_update_count;
      if (transactions === prevData.transactions_count && updates === prevData.price_update_count) {
        return prevData;
      }
      return { ...prevData, transactions_count: transactions, price_update_count: updates };
    });
  }, [ blockHeight, heightOrHash, multichainContext?.chain?.id, queryClient ]);

  const channel = useSocketChannel({
    topic: 'blocks:new_block',
    isDisabled: apiQuery.isPlaceholderData || apiQuery.isError || blockHeight === undefined,
  });
  useSocketMessage({
    channel,
    event: 'new_block',
    handler: handleNewBlockMessage,
  });

  const isRpcQuery = Boolean(rpcClient && (apiQuery.isError || apiQuery.isPlaceholderData) && apiQuery.errorUpdateCount > 0 && rpcQuery.data);
  const query = isRpcQuery ? rpcQuery as UseQueryResult<Block, ResourceError<{ status: number }>> : apiQuery;

  return {
    ...query,
    isDegradedData: isRpcQuery,
    isFutureBlock: isFutureBlockHeight(heightOrHash, height),
    latestBlockHeight: height,
    isCheckingFallback: isFetching || rpcQuery.isFetching,
  };
}
