import { Flex } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import useIsMounted from 'lib/hooks/useIsMounted';
import getQueryParamString from 'lib/router/getQueryParamString';
import { INTERCHAIN_TRANSFER } from 'stubs/interchainIndexer';
import { generateListStub } from 'stubs/utils';
import { Link } from 'toolkit/chakra/link';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import TokenTransfersCrossChainContent from 'ui/crossChain/transfers/TokenTransfersCrossChainContent';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { formatScanTableCount, TableCard } from 'ui/shared/scan';
import TokenTransferFilter from 'ui/shared/TokenTransfer/TokenTransferFilter';

import AddressAdvancedFilterLink from './AddressAdvancedFilterLink';
import AddressCsvExportLink from './AddressCsvExportLink';
import AddressPageCsvExport from './AddressPageCsvExport';
import AddressTransferTable from './AddressTransferTable';
import useAddressRows from './useAddressRows';
import useAddressTokenTransfersQuery from './useAddressTokenTransfersQuery';

export const ADDRESS_TOKEN_TRANSFERS_TAB_IDS = [ 'token_transfers_local' as const, 'token_transfers_cross_chain' as const ];

interface Props {
  shouldRender?: boolean;
  isQueryEnabled?: boolean;
  transfersCount?: number;
  // for tests only
  overloadCount?: number;
}

const AddressTokenTransfers = ({ shouldRender = true, overloadCount, isQueryEnabled = true, transfersCount }: Props) => {
  const router = useRouter();
  const isMounted = useIsMounted();
  const hash = getQueryParamString(router.query.hash);
  const tab = getQueryParamString(router.query.tab) as typeof ADDRESS_TOKEN_TRANSFERS_TAB_IDS[number] | 'token_transfers' | undefined;

  const isCrossChainTab = config.features.crossChainTxs.isEnabled && tab === 'token_transfers_cross_chain';
  const isLocalTab = !isCrossChainTab;

  const localQuery = useAddressTokenTransfersQuery({
    currentAddress: hash,
    enabled: isQueryEnabled && isLocalTab,
  });

  const crossChainQuery = useQueryWithPages({
    resourceName: 'interchainIndexer:address_transfers',
    pathParams: { hash },
    options: {
      placeholderData: generateListStub<'interchainIndexer:address_transfers'>(INTERCHAIN_TRANSFER, 50, { next_page_params: undefined }),
      enabled: isQueryEnabled && isCrossChainTab,
    },
  });

  const handleTabValueChange = React.useCallback(({ value }: { value: string }) => {
    if (value === 'token_transfers_local') {
      localQuery.setFilters({ type: [], filter: undefined });
    }
  }, [ localQuery ]);

  const rows = useAddressRows(localQuery.query.data?.items, localQuery.query.pagination);
  if (!isMounted || !shouldRender) {
    return null;
  }

  const numActiveFilters = (localQuery.filters.type?.length || 0) + (localQuery.filters.filter ? 1 : 0);
  const shown = rows.items?.length ?? 0;
  const countTitle = transfersCount !== undefined && transfersCount >= shown && !numActiveFilters && !localQuery.filters.token ?
    formatScanTableCount({ kind: 'total', value: transfersCount, itemsName: 'token transfers' }) :
    `${ shown } token ${ shown === 1 ? 'transfer' : 'transfers' } on this page`;
  const crossChainTitle = crossChainQuery.isPlaceholderData ? 'Cross-chain transfers' :
    `${ crossChainQuery.data?.items.length ?? 0 } visible cross-chain transfers`;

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
      <Link href={ route({ pathname: '/token-transfers' }) } textStyle="xs" fontWeight="500" textTransform="uppercase">
        View all token transfers →
      </Link>
    </Flex>
  );

  const localActions = (
    <>
      <TokenTransferFilter
        defaultTypeFilters={ localQuery.filters.type }
        onTypeFilterChange={ localQuery.onTypeFilterChange }
        appliedFiltersNum={ numActiveFilters }
        withAddressFilter
        onAddressFilterChange={ localQuery.onAddressFilterChange }
        defaultAddressFilter={ localQuery.filters.filter }
        isLoading={ localQuery.query.isPlaceholderData }
      />
      <AddressAdvancedFilterLink
        isLoading={ localQuery.query.isPlaceholderData }
        address={ hash }
        typeFilter={ localQuery.filters.type }
        directionFilter={ localQuery.filters.filter }
      />
      <AddressPageCsvExport
        address={ hash }
        type="token-transfers"
        items={ rows.items }
        isLoading={ localQuery.query.isPlaceholderData }
      />
    </>
  );

  const tabs = [
    {
      id: [ 'token_transfers_local', 'token_transfers' ],
      title: 'Transfers',
      component: (
        <>
          <TableCard
            summary={ localQuery.query.isPlaceholderData ? 'Token transfers' : countTitle }
            actions={ localActions }
            pagination={ rows.pagination }
            pageSize={ rows.pageSize }
          >
            <AddressTransferTable
              query={ localQuery.query }
              filters={ localQuery.filters }
              items={ rows.items }
              addressHash={ hash }
              overloadCount={ overloadCount }
            />
            { Boolean(rows.items?.length) && viewAllRow }
          </TableCard>
          <Flex justifyContent="flex-end" mt={ 3 }>
            <AddressCsvExportLink
              address={ hash }
              label={ localQuery.filters.type.length || localQuery.filters.token ? 'Date-range CSV Export (all tokens)' : 'Date-range CSV Export' }
              params={{ type: 'token-transfers', filterType: 'address', filterValue: localQuery.filters.filter }}
              isLoading={ localQuery.query.isPlaceholderData }
            />
          </Flex>
        </>
      ),
    },
    config.features.crossChainTxs.isEnabled && {
      id: 'token_transfers_cross_chain',
      title: 'Cross-chain transfers',
      component: (
        <TableCard
          summary={ crossChainTitle }
          pagination={ crossChainQuery.pagination }
        >
          <TokenTransfersCrossChainContent
            items={ crossChainQuery.data?.items }
            isLoading={ crossChainQuery.isPlaceholderData }
            isError={ crossChainQuery.isError }
            pagination={ crossChainQuery.pagination }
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
    />
  );
};

export default React.memo(AddressTokenTransfers);
