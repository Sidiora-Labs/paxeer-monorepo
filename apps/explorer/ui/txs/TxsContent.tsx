import { Box } from '@chakra-ui/react';
import React from 'react';

import type { TxsSocketType } from './socket/types';
import type { AddressFromToFilter } from 'types/api/address';
import type { TransactionsSortingField, TransactionsSortingValue } from 'types/api/transaction';
import type { PaginationParams } from 'ui/shared/pagination/types';

import useApiQuery from 'lib/api/useApiQuery';
import useIsMobile from 'lib/hooks/useIsMobile';
import useTableViewValue from 'lib/hooks/useTableViewValue';
import type { ListRefetch } from 'lib/socket/useListSocket';
import { HOMEPAGE_STATS } from 'stubs/stats';
import AddressCsvExportLink from 'ui/address/AddressCsvExportLink';
import { ACTION_BAR_HEIGHT_DESKTOP } from 'ui/shared/ActionBar';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import DataListDisplay from 'ui/shared/DataListDisplay';
import HistoryStart from 'ui/shared/HistoryStart';
import ListPage from 'ui/shared/Page/ListPage';
import Pagination from 'ui/shared/pagination/Pagination';
import { EmptyState, Footnote, TableCard, formatScanTableCount } from 'ui/shared/scan';
import getNextSortValue from 'ui/shared/sort/getNextSortValue';
import TableViewToggleButton from 'ui/shared/TableViewToggleButton';

import ActivityViews from './ActivityViews';
import useDescribeTxs from './noves/useDescribeTxs';
import TxsSocketNoticeTypeAll from './socket/TxsSocketNoticeTypeAll';
import type { TransactionFeedItem } from './TxPriceUpdate';
import TxsHeaderMobile from './TxsHeaderMobile';
import TxsList from './TxsList';
import TxsTable from './TxsTable';
import useRecordPages from './useRecordPages';

const SORT_SEQUENCE: Record<TransactionsSortingField, Array<TransactionsSortingValue>> = {
  value: [ 'value-desc', 'value-asc', 'default' ],
  fee: [ 'fee-desc', 'fee-asc', 'default' ],
  block_number: [ 'block_number-asc', 'default' ],
};

const ITEMS_NAME = 'transactions';

type Props = {
  pagination: PaginationParams;
  standalone?: boolean;
  refetch?: ListRefetch;
  latestHash?: string;
  showBlockInfo?: boolean;
  socketType?: TxsSocketType;
  currentAddress?: string;
  filter?: React.ReactNode;
  filterValue?: AddressFromToFilter;
  enableTimeIncrement?: boolean;
  top?: number;
  items?: Array<TransactionFeedItem>;
  isPlaceholderData: boolean;
  isError: boolean;
  setSorting?: (value: TransactionsSortingValue) => void;
  sort: TransactionsSortingValue;
  stickyHeader?: boolean;
  showTableViewButton?: boolean;
  isInsideTableCard?: boolean;
};

const TxsContent = ({
  pagination,
  standalone,
  refetch,
  latestHash,
  filter,
  filterValue,
  showBlockInfo = true,
  socketType,
  currentAddress,
  enableTimeIncrement,
  top,
  items,
  isPlaceholderData,
  isError,
  setSorting,
  sort,
  stickyHeader = true,
  showTableViewButton,
  isInsideTableCard = false,
}: Props) => {
  const isMobile = useIsMobile();

  const tableViewFlag = useTableViewValue();

  const isTableView = isMobile ? showTableViewButton && !tableViewFlag.isLoading && tableViewFlag.value : true;
  const isLoading = isPlaceholderData || tableViewFlag.isLoading;

  const isChainWideList = socketType === 'txs_validated' || socketType === 'txs_pending';

  const statsQuery = useApiQuery('general:stats', {
    queryOptions: {
      enabled: isChainWideList,
      placeholderData: isChainWideList ? HOMEPAGE_STATS : undefined,
    },
  });

  const onSortToggle = React.useCallback((field: TransactionsSortingField) => {
    const value = getNextSortValue<TransactionsSortingField, TransactionsSortingValue>(SORT_SEQUENCE, field)(sort);
    setSorting?.(value);
  }, [ sort, setSorting ]);

  const translationQuery = useDescribeTxs(items, currentAddress, isPlaceholderData);

  const { records, ...controls } = useRecordPages(items ?? [], pagination, isPlaceholderData);
  if (standalone) {
    const count = items?.length ?? 0;
    const summary = (() => {
      if (isPlaceholderData || isError) {
        return 'Transactions';
      }
      if (socketType === 'txs_pending') {
        return `Pending transactions on this page: ${ records.length }`;
      }
      if (pagination.hasNextPage || pagination.page > 1) {
        return `${ records.length } transactions on this page`;
      }
      return formatScanTableCount({ kind: 'total', value: count, itemsName: ITEMS_NAME });
    })();

    return (
      <>
        <TableCard
          historical={ socketType === 'txs_validated' && !isPlaceholderData && !isError && !pagination.hasNextPage && pagination.page === 1 }
          summary={ (
            <>
              { summary }
              { isChainWideList && controls.pagination.page === 1 && !isError && (
                <Box as="span" display={{ base: 'block', md: 'inline' }} minH={{ base: '40px', md: 'auto' }}>
                  <TxsSocketNoticeTypeAll type={ socketType } place="header" isLoading={ isPlaceholderData }
                    refetch={ refetch } latestHash={ latestHash }/>
                </Box>
              ) }
            </>
          ) }
          note={ socketType === 'txs_validated' && sort === 'default' ? 'Transactions are shown newest first.' : undefined }
          actions={ filter }
          { ...controls }
        >
          { isError && <DataFetchAlert/> }
          { !isError && records.length > 0 && (
            <TxsTable
              txs={ records }
              sort={ sort }
              onSortToggle={ setSorting ? onSortToggle : undefined }
              showBlockInfo={ showBlockInfo }
              top={ 0 }
              enableTimeIncrement
              isLoading={ isPlaceholderData }
              stickyHeader={ false }
              translationQuery={ translationQuery }
              separateAddresses
            />
          ) }
          { !isError && !records.length && <EmptyState description="There are no transactions."/> }
        </TableCard>
        <Box mt={ 4 }>
          <Footnote>
            { socketType === 'txs_pending' ? 'Pending transactions are waiting to be included in a block.' :
              'Transactions record transfers, contract calls and other activity on the network.' }
          </Footnote>
        </Box>
      </>
    );
  }

  const content = items && items.length > 0 ? (
    <ActivityViews
      tableView={ Boolean(isMobile && isTableView) }
      list={ (
        <TxsList
          showBlockInfo={ showBlockInfo }
          socketType={ socketType }
          isLoading={ isLoading }
          enableTimeIncrement={ enableTimeIncrement }
          currentAddress={ currentAddress }
          items={ items }
          translationQuery={ translationQuery }
        />
      ) }
      table={ (
        <TxsTable
          txs={ items }
          sort={ sort }
          onSortToggle={ setSorting ? onSortToggle : undefined }
          showBlockInfo={ showBlockInfo }
          socketType={ socketType }
          top={ top || (pagination.isVisible ? ACTION_BAR_HEIGHT_DESKTOP : 0) }
          currentAddress={ currentAddress }
          enableTimeIncrement={ enableTimeIncrement }
          isLoading={ isLoading }
          stickyHeader={ !isMobile && stickyHeader }
          translationQuery={ translationQuery }
        />
      ) }
    />
  ) : null;

  const tableViewButton = isMobile && showTableViewButton ? (
    <TableViewToggleButton
      value={ tableViewFlag.value }
      onClick={ tableViewFlag.onToggle }
      loading={ isLoading }
    />
  ) : null;

  const csvExportLink = currentAddress ? (
    <AddressCsvExportLink
      address={ currentAddress }
      params={{ type: 'transactions', filterType: 'address', filterValue }}
      isLoading={ pagination.isLoading }
    />
  ) : null;

  const actionBar = isMobile ? (
    <TxsHeaderMobile
      mt={ -6 }
      sorting={ sort }
      setSorting={ setSorting }
      paginationProps={ pagination }
      showPagination={ pagination.isVisible }
      filterComponent={ filter }
      linkSlot={ csvExportLink }
      tableViewButton={ tableViewButton }
    />
  ) : null;

  const paginationNode = !isInsideTableCard && !isMobile && pagination.isVisible ? <Pagination { ...pagination }/> : null;

  const totalTxs = Number(statsQuery.data?.total_transactions);

  const countLine = (() => {
    if (!items || items.length === 0) {
      return 'Transactions';
    }

    if (socketType === 'txs_pending') {
      return `Pending transactions on this page: ${ items.length.toLocaleString() }`;
    }

    if (isChainWideList && Number.isFinite(totalTxs) && totalTxs >= items.length) {
      return formatScanTableCount({ kind: 'latest', value: totalTxs, shownValue: items.length, itemsName: ITEMS_NAME });
    }

    if (pagination.hasNextPage || pagination.page > 1) {
      return formatScanTableCount({ kind: 'more_than', value: pagination.page * items.length, itemsName: ITEMS_NAME });
    }

    return formatScanTableCount({ kind: 'total', value: items.length, itemsName: ITEMS_NAME });
  })();

  const note = (() => {
    if (filterValue) {
      return `Showing only the ${ filterValue === 'from' ? 'outgoing' : 'incoming' } transactions of this address`;
    }

    if (socketType === 'txs_pending') {
      return 'Transactions waiting to be included in a block';
    }

    return 'Transactions are shown newest first.';
  })();

  return (
    <DataListDisplay
      isError={ isError }
      itemsNum={ items?.length }
      emptyText="There are no transactions."
      actionBar={ actionBar }
      hasActiveFilters={ Boolean(filterValue) }
      emptyStateProps={{
        term: 'transaction',
      }}
    >
      { content && (isInsideTableCard ? content : (
        <ListPage
          title={ <>{ countLine }{ socketType === 'txs_validated' && Boolean(items?.length) && !isPlaceholderData && <HistoryStart inline/> }</> }
          note={ note }
          actions={ isMobile ? null : csvExportLink }
          pagination={ paginationNode }
        >
          { content }
        </ListPage>
      )) }
    </DataListDisplay>
  );
};

export default TxsContent;
