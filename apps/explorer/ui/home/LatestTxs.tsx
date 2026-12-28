import { Box } from '@chakra-ui/react';
import React from 'react';
import { createPortal } from 'react-dom';

import type { SocketMessage } from 'lib/socket/types';
import type { PriceUpdateItem } from 'types/api/paxeerXFeed';
import type { Transaction } from 'types/api/transaction';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import { AddressHighlightProvider } from 'lib/contexts/addressHighlight';
import useListSocket, { liveListOptions } from 'lib/socket/useListSocket';
import useSocketBuffer from 'lib/socket/useSocketBuffer';
import useSocketMessage from 'lib/socket/useSocketMessage';
import { shareLatestTxs } from 'lib/tx/shareLatestTxs';
import { TX } from 'stubs/tx';
import SocketNewItemsNotice from 'ui/shared/SocketNewItemsNotice';

import LatestTxsDegraded from './fallbacks/LatestTxsDegraded';
import { HomeEmpty } from './HomeRow';
import LatestTxsItem from './LatestTxsItem';

const zetachainFeature = config.features.zetachain;

const txsCount = 6;

const LatestTxs = ({ noticeTarget }: { noticeTarget?: HTMLDivElement | null }) => {
  const { data, isPlaceholderData, isError, refetch } = useApiQuery('general:homepage_txs', {
    queryOptions: {
      ...liveListOptions,
      structuralSharing: shareLatestTxs,
      placeholderData: Array<Transaction | PriceUpdateItem>(txsCount).fill(TX),
    },
  });

  const [ num, setNum ] = React.useState(0);
  const head = data?.[0]?.hash;
  React.useEffect(() => setNum(0), [ head ]);

  const handleFlush = React.useCallback((counts: Array<{ head?: string; count: number }>) => {
    const total = counts.reduce((result, count) => result + (count.head === head ? count.count : 0), 0);

    if (total > 0) {
      setNum((prevNum) => prevNum + total);
    }
  }, [ head ]);

  const { push: pushTxsNum, hoverProps } = useSocketBuffer<{ head?: string; count: number }>({ onFlush: handleFlush });

  const handleNewTxMessage: SocketMessage.NewTx['handler'] = React.useCallback((payload) => {
    if (typeof payload.transaction !== 'number') {
      return;
    }

    pushTxsNum({ head, count: payload.transaction });
  }, [ pushTxsNum, head ]);

  const { channel, paused } = useListSocket({
    topic: 'transactions:new_transaction',
    refetch,
    isDisabled: isPlaceholderData || !data,
  });
  useSocketMessage({
    channel,
    event: 'transaction',
    handler: handleNewTxMessage,
  });

  if (isError && !data) {
    return <LatestTxsDegraded maxNum={ txsCount }/>;
  }

  const txsUrl = route({ pathname: '/txs', query: zetachainFeature.isEnabled ? { tab: 'evm' } : undefined });
  const notice = (
    <SocketNewItemsNotice url={ txsUrl } num={ num } isPolling={ paused } showErrorAlert={ paused } isLoading={ isPlaceholderData }
      bg="transparent" fontSize="12px" color="text.muted" p={ 0 }/>
  );

  return (
    <>
      { noticeTarget ? createPortal(notice, noticeTarget) : notice }
      <Box data-label="latest-txs-rows" { ...hoverProps }>
        <AddressHighlightProvider>
          { data?.length ? data.slice(0, txsCount).map((tx, index) => (
            <LatestTxsItem key={ tx.hash + (isPlaceholderData ? index : '') } tx={ tx } isLoading={ isPlaceholderData } home/>
          )) : <HomeEmpty>No latest transactions found.</HomeEmpty> }
        </AddressHighlightProvider>
      </Box>
    </>
  );
};

export default LatestTxs;
