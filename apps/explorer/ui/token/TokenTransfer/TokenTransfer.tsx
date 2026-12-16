import type { UseQueryResult } from '@tanstack/react-query';
import { useRouter } from 'next/router';
import React from 'react';

import type { SocketMessage } from 'lib/socket/types';
import type { TokenInfo, TokenInstance } from 'types/api/token';

import type { ResourceError } from 'lib/api/resources';
import useGradualIncrement from 'lib/hooks/useGradualIncrement';
import useIsMounted from 'lib/hooks/useIsMounted';
import useSocketChannel from 'lib/socket/useSocketChannel';
import useSocketMessage from 'lib/socket/useSocketMessage';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import type { QueryWithPagesResult } from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, TableCard, SCAN_ROWS_PER_PAGE } from 'ui/shared/scan';
import TokenAdvancedFilterLink from 'ui/token/TokenAdvancedFilterLink';
import TokenTransferTable from 'ui/token/TokenTransfer/TokenTransferTable';

import useTokenTransferPages, { getTokenTransferTitle } from './useTokenTransferPages';

type Props = {
  transfersQuery: QueryWithPagesResult<'general:token_transfers'> | QueryWithPagesResult<'general:token_instance_transfers'>;
  tokenId?: string;
  tokenInstance?: TokenInstance;
  tokenQuery: UseQueryResult<TokenInfo, ResourceError<unknown>>;
  shouldRender?: boolean;
  transfersCount?: number;
};

const TokenTransfer = ({ transfersQuery, tokenId, tokenQuery, tokenInstance, shouldRender = true, transfersCount }: Props) => {
  const isMounted = useIsMounted();
  const router = useRouter();
  const { isError, isPlaceholderData, data, pagination } = transfersQuery;
  const { data: token, isPlaceholderData: isTokenPlaceholderData, isError: isTokenError } = tokenQuery;

  const [ newItemsCount, setNewItemsCount ] = useGradualIncrement(0);
  const [ showSocketErrorAlert, setShowSocketErrorAlert ] = React.useState(false);
  const { items, rowsToShow, onRowsChange, pagination: displayPagination } =
    useTokenTransferPages(data?.items, pagination, JSON.stringify([ router.query.hash, tokenId ]));

  const handleNewTransfersMessage: SocketMessage.TokenTransfers['handler'] = (payload) => {
    setNewItemsCount(payload.token_transfer);
  };

  const handleSocketClose = React.useCallback(() => {
    setShowSocketErrorAlert(true);
  }, []);

  const handleSocketError = React.useCallback(() => {
    setShowSocketErrorAlert(true);
  }, []);

  const channel = useSocketChannel({
    topic: `tokens:${ router.query.hash?.toString().toLowerCase() }`,
    onSocketClose: handleSocketClose,
    onSocketError: handleSocketError,
    isDisabled: isPlaceholderData || isError || displayPagination.page !== 1,
  });
  useSocketMessage({
    channel,
    event: 'token_transfer',
    handler: handleNewTransfersMessage,
  });

  if (!isMounted || !shouldRender) {
    return null;
  }

  const isLoading = isPlaceholderData || isTokenPlaceholderData;

  const content = items && token ? (
    <TokenTransferTable
      data={ items }
      top={ 0 }
      showSocketInfo={ displayPagination.page === 1 }
      showSocketErrorAlert={ showSocketErrorAlert }
      socketInfoNum={ newItemsCount }
      tokenId={ tokenId }
      token={ token }
      instance={ tokenInstance }
      isLoading={ isLoading }
    />
  ) : null;

  const itemsNum = items?.length ?? 0;
  const title = isLoading ? 'Token transfers' : getTokenTransferTitle(itemsNum, transfersCount);

  if (isError || isTokenError) {
    return <DataFetchAlert/>;
  }

  return (
    <TableCard
      summary={ title }
      actions={ <TokenAdvancedFilterLink token={ token } isLoading={ isLoading }/> }
      pagination={{ ...displayPagination, pageCount: transfersCount ? Math.ceil(transfersCount / rowsToShow) : displayPagination.pageCount }}
      pageSize={{
        value: rowsToShow,
        onValueChange: onRowsChange,
        options: SCAN_ROWS_PER_PAGE.filter((size) => size <= 50),
        isLoading: isLoading,
      }}
    >
      { itemsNum ? content : <EmptyState description="There are no token transfers."/> }
    </TableCard>
  );
};

export default React.memo(TokenTransfer);
