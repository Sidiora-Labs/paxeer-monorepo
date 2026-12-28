import { capitalize } from 'es-toolkit';
import { useRouter } from 'next/router';
import React from 'react';

import type { TabItemRegular } from 'toolkit/components/AdaptiveTabs/types';
import type { Transaction } from 'types/api/transaction';

import config from 'configs/app';
import { useMultichainContext } from 'lib/contexts/multichain';
import useIsInitialLoading from 'lib/hooks/useIsInitialLoading';
import useIsMobile from 'lib/hooks/useIsMobile';
import getNetworkValidationActionText from 'lib/networks/getNetworkValidationActionText';
import getQueryParamString from 'lib/router/getQueryParamString';
import { liveListOptions } from 'lib/socket/useListSocket';
import { shareTransactionPage } from 'lib/tx/shareLatestTxs';
import { TX } from 'stubs/tx';
import { generateListStub } from 'stubs/utils';
import type { RoutedTabsProps } from 'toolkit/components/RoutedTabs/RoutedTabs';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import AdvancedFilterLink from 'ui/shared/links/AdvancedFilterLink';
import { usePageQuerySnapshot } from 'ui/shared/PageQuerySnapshot';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState } from 'ui/shared/scan';
import useIsAuth from 'ui/snippets/auth/useIsAuth';
import TxsWithFrontendSorting from 'ui/txs/TxsWithFrontendSorting';

import TxsWatchlist from './TxsWatchlist';

export function isBlobTransaction(tx: Transaction) {
  return tx.type === 3 || Boolean(tx.blob_versioned_hashes?.length) || Boolean(tx.transaction_types?.includes('blob_transaction'));
}

type TabId = 'validated' | 'pending' | 'blob_txs' | 'watchlist';
export const getTabId = (id: TabId, prefix?: string) => prefix ? `${ prefix }_${ id }` : id;

interface Props extends Omit<RoutedTabsProps, 'tabs'> {
  parentTab?: string;
  tabsHeight?: number;
}

const TxsTabs = ({ parentTab, tabsHeight, ...rest }: Props) => {
  const isMobile = useIsMobile();
  const router = useRouter();
  const tab = getQueryParamString(router.query.tab);
  const multichainContext = useMultichainContext();

  const chainConfig = multichainContext?.chain.app_config ?? config;
  const supportsBlobs = chainConfig?.chain.id !== '125' && chainConfig?.features.dataAvailability.isEnabled;

  const validatedSnapshot = usePageQuerySnapshot('general:txs_validated', { queryParams: { filter: 'validated' } });

  const txsValidatedQuery = useQueryWithPages({
    resourceName: 'general:txs_validated',
    filters: { filter: 'validated' },
    options: {
      ...liveListOptions,
      structuralSharing: shareTransactionPage,
      enabled: tab === getTabId('validated', parentTab) ||
        tab === parentTab ||
        !tab ||
        (!supportsBlobs && tab === getTabId('blob_txs', parentTab)),
      placeholderData: validatedSnapshot ?? generateListStub<'general:txs_validated'>(TX, 50, { next_page_params: {
        block_number: 9005713,
        index: 5,
        items_count: 50,
        filter: 'validated',
      } }),
    },
  });

  const txsPendingQuery = useQueryWithPages({
    resourceName: 'general:txs_pending',
    filters: { filter: 'pending' },
    options: {
      ...liveListOptions,
      structuralSharing: shareTransactionPage,
      enabled: tab === getTabId('pending', parentTab),
      placeholderData: generateListStub<'general:txs_pending'>(TX, 50, { next_page_params: {
        inserted_at: '2024-02-05T07:04:47.749818Z',
        hash: '0x00',
        filter: 'pending',
      } }),
    },
  });

  const txsWithBlobsQuery = useQueryWithPages({
    resourceName: 'general:txs_with_blobs',
    filters: { type: 'blob_transaction' },
    options: {
      enabled: supportsBlobs && tab === getTabId('blob_txs', parentTab),
      placeholderData: generateListStub<'general:txs_with_blobs'>(TX, 50, { next_page_params: {
        block_number: 10602877,
        index: 8,
        items_count: 50,
      } }),
    },
  });

  const isAuth = useIsAuth();

  const txsWatchlistQuery = useQueryWithPages({
    resourceName: 'general:txs_watchlist',
    options: {
      enabled: isAuth && tab === getTabId('watchlist', parentTab),
      placeholderData: generateListStub<'general:txs_watchlist'>(TX, 50, { next_page_params: {
        block_number: 9005713,
        index: 5,
        items_count: 50,
      } }),
    },
  });

  const verifiedTitle = capitalize(getNetworkValidationActionText(chainConfig));

  const actions = chainConfig.features.advancedFilter.isEnabled ? <AdvancedFilterLink routeParams={{ chain: multichainContext?.chain }}/> : null;

  const tabs: Array<TabItemRegular> = [
    {
      id: getTabId('validated', parentTab),
      title: verifiedTitle,
      component:
        <TxsWithFrontendSorting
          standalone={ !parentTab }
          filter={ !parentTab ? actions : undefined }
          query={ txsValidatedQuery }
          socketType="txs_validated"
          top={ tabsHeight }
        /> },
    {
      id: getTabId('pending', parentTab),
      title: 'Pending',
      component: (
        <TxsWithFrontendSorting
          standalone={ !parentTab }
          filter={ !parentTab ? actions : undefined }
          query={ txsPendingQuery }
          showBlockInfo={ false }
          socketType="txs_pending"
          top={ tabsHeight }
        />
      ),
    },
    supportsBlobs && {
      id: getTabId('blob_txs', parentTab),
      title: 'Blob txns',
      component: !txsWithBlobsQuery.isPlaceholderData && txsWithBlobsQuery.data?.items.some(tx => !isBlobTransaction(tx)) ? (
        <EmptyState title="Blob transactions unavailable" description="The network returned transactions that do not match this filter."/>
      ) : (
        <TxsWithFrontendSorting
          standalone={ !parentTab }
          filter={ !parentTab ? actions : undefined }
          query={ txsWithBlobsQuery }
          top={ tabsHeight }
        />
      ),
    },
    isAuth && {
      id: getTabId('watchlist', parentTab),
      title: 'Watch list',
      component: <TxsWatchlist standalone={ !parentTab } filter={ actions } query={ txsWatchlistQuery } top={ tabsHeight }/>,
    },
  ].filter(Boolean);

  const currentQuery = (() => {
    switch (tab) {
      case getTabId('pending', parentTab): {
        return txsPendingQuery;
      };
      case getTabId('watchlist', parentTab): {
        return txsWatchlistQuery;
      };
      case getTabId('blob_txs', parentTab): {
        if (supportsBlobs) {
          return txsWithBlobsQuery;
        }
        return txsValidatedQuery;
      };
      default: return txsValidatedQuery;
    }
  })();

  const isTabsLoading = useIsInitialLoading(currentQuery.isPlaceholderData);

  return (
    <RoutedTabs
      tabs={ tabs }
      isLoading={ isTabsLoading }
      rightSlot={ parentTab && !isMobile ? actions : null }
      stickyEnabled={ !isMobile }
      displayMode={ parentTab ? undefined : 'entity' }
      { ...rest }
    />
  );
};

export default React.memo(TxsTabs);
