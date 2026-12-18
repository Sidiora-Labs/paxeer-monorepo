import { Flex } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import useIsMounted from 'lib/hooks/useIsMounted';
import getQueryParamString from 'lib/router/getQueryParamString';
import { INTERCHAIN_MESSAGE } from 'stubs/interchainIndexer';
import { generateListStub } from 'stubs/utils';
import { Link } from 'toolkit/chakra/link';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import AddressTxsCrossChain from 'ui/crossChain/address/AddressTxsCrossChain';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, formatScanTableCount, TableCard } from 'ui/shared/scan';
import type { TransactionFeedItem } from 'ui/txs/TxPriceUpdate';

import AddressAdvancedFilterLink from './AddressAdvancedFilterLink';
import AddressCsvExportLink from './AddressCsvExportLink';
import AddressPageCsvExport from './AddressPageCsvExport';
import AddressTxsFilter from './AddressTxsFilter';
import AddressTxsTable from './AddressTxsTable';
import useAddressRows from './useAddressRows';
import useAddressTxsQuery from './useAddressTxsQuery';

export const ADDRESS_TXS_TAB_IDS = [ 'txs_local' as const, 'txs_cross_chain' as const ];

interface Props {
  shouldRender?: boolean;
  isQueryEnabled?: boolean;
  txsCount?: number;
}

const AddressTxs = ({ shouldRender = true, isQueryEnabled = true, txsCount }: Props) => {
  const router = useRouter();
  const isMounted = useIsMounted();
  const hash = getQueryParamString(router.query.hash);
  const tab = getQueryParamString(router.query.tab) as typeof ADDRESS_TXS_TAB_IDS[number] | 'txs' | undefined;

  const isCrossChainTab = config.features.crossChainTxs.isEnabled && tab === 'txs_cross_chain';
  const isLocalTab = !isCrossChainTab;

  const localQuery = useAddressTxsQuery({
    addressHash: hash,
    enabled: isQueryEnabled && isLocalTab,
  });

  const crossChainQuery = useQueryWithPages({
    resourceName: 'interchainIndexer:address_messages',
    pathParams: { hash },
    options: {
      placeholderData: generateListStub<'interchainIndexer:address_messages'>(INTERCHAIN_MESSAGE, 50, { next_page_params: undefined }),
      enabled: isQueryEnabled && isCrossChainTab,
    },
  });

  const handleTabValueChange = React.useCallback(({ value }: { value: string }) => {
    if (value === 'txs_local') {
      localQuery.setFilterValue(undefined);
    }
  }, [ localQuery ]);

  const txsLocalFilter = isLocalTab ? (
    <AddressTxsFilter
      initialValue={ localQuery.initialFilterValue }
      onFilterChange={ localQuery.onFilterChange }
      hasActiveFilter={ Boolean(localQuery.filterValue) }
      isLoading={ localQuery.query.pagination.isLoading }
    />
  ) : null;

  const { query: transactions, filterValue } = localQuery;
  const checkFeed = config.features.paxeerXLists.isEnabled && isLocalTab && isQueryEnabled && Boolean(hash) &&
    filterValue !== 'to' && !transactions.isPlaceholderData && transactions.data?.items.length === 0;
  const updates = useQueryWithPages({
    resourceName: 'general:paxeer_x_feed_updates',
    queryParams: { feeder: hash },
    options: { enabled: checkFeed, retry: false },
  });
  const query = checkFeed ? updates : transactions;
  const rows = useAddressRows<TransactionFeedItem>(query.data?.items, query.pagination);
  if (!isMounted || !shouldRender) {
    return null;
  }

  const shown = rows.items?.length ?? 0;
  const countTitle = txsCount !== undefined && txsCount >= shown ?
    formatScanTableCount({ kind: 'total', value: txsCount, itemsName: 'transactions' }) :
    `${ shown } ${ shown === 1 ? 'transaction' : 'transactions' } on this page`;
  const localTitle = query.isPlaceholderData || filterValue || !shown ? 'Transactions' : countTitle;
  const crossChainTitle = crossChainQuery.isPlaceholderData ? 'Cross-chain messages' :
    `${ crossChainQuery.data?.items.length ?? 0 } visible cross-chain messages`;

  const viewAllRow = (
    <Flex
      data-view-all
      justifyContent="center"
      alignItems="center"
      px={ 4 }
      py={ 3 }
      borderTopWidth="1px"
      borderStyle="solid"
      borderColor="border.divider"
    >
      <Link href={ route({ pathname: '/txs' }) } textStyle="xs" fontWeight="500" textTransform="uppercase">
        View all transactions →
      </Link>
    </Flex>
  );

  const localActions = (
    <>
      { txsLocalFilter }
      <AddressPageCsvExport address={ hash } type="transactions" items={ rows.items } isLoading={ query.isPlaceholderData }/>
      <AddressAdvancedFilterLink address={ hash } typeFilter={ [] } directionFilter={ filterValue } isLoading={ query.isPlaceholderData }/>
      <AddressCsvExportLink
        address={ hash }
        label="Export CSV by date range"
        params={{ type: 'transactions', filterType: 'address', filterValue: localQuery.filterValue }}
        isLoading={ localQuery.query.pagination.isLoading }
      />
    </>
  );

  const note = query.pagination.hasNextPage ? 'Only records on this page are included in the page download.' : undefined;
  const direction = filterValue === 'from' ? 'Outgoing transactions' : 'Incoming transactions';
  const tabs = [
    {
      id: [ 'txs_local', 'txs' ],
      title: 'Txns',
      component: (
        <>
          <TableCard
            summary={ localTitle }
            note={ filterValue ? direction : note }
            actions={ localActions }
            pagination={ rows.pagination }
            pageSize={ rows.pageSize }
          >
            { query.isError && <DataFetchAlert/> }
            { !query.isError && !query.isPending && (rows.items?.length ?
              <AddressTxsTable address={ hash } local={ localQuery } items={ rows.items }/> :
              (
                <EmptyState
                  title={ filterValue ? undefined : 'No transactions for this address' }
                  description={ filterValue ? 'Try changing the direction filter.' : null }
                />
              )) }
            { Boolean(rows.items?.length) && viewAllRow }
          </TableCard>
          <Flex justifyContent="flex-end" mt={ 3 }>
            <AddressCsvExportLink
              address={ hash }
              label="CSV Export"
              params={{ type: 'transactions', filterType: 'address', filterValue: localQuery.filterValue }}
              isLoading={ localQuery.query.pagination.isLoading }
            />
          </Flex>
        </>
      ),
    },
    config.features.crossChainTxs.isEnabled && {
      id: 'txs_cross_chain',
      title: 'Cross-chain txns',
      component: (
        <TableCard
          summary={ crossChainTitle }
          pagination={ crossChainQuery.pagination }
        >
          <AddressTxsCrossChain
            pagination={ crossChainQuery.pagination }
            items={ crossChainQuery.data?.items }
            isLoading={ crossChainQuery.isPlaceholderData }
            isError={ crossChainQuery.isError }
            currentAddress={ hash }
          />
        </TableCard>
      ),
    },
  ].filter(Boolean);

  return (
    <RoutedTabs
      variant="pill"
      size="sm"
      tabs={ tabs }
      onValueChange={ handleTabValueChange }
      defaultTabId="txs_local"
    />
  );
};

export default React.memo(AddressTxs);
