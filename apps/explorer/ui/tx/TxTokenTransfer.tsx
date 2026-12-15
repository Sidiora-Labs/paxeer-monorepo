import { useRouter } from 'next/router';
import React from 'react';

import type { TokenType } from 'types/api/token';
import type { TokenTransfer } from 'types/api/tokenTransfer';

import config from 'configs/app';
import { useMultichainContext } from 'lib/contexts/multichain';
import useIsInitialLoading from 'lib/hooks/useIsInitialLoading';
import { getTokenTransfersStub } from 'stubs/token';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { TableCard } from 'ui/shared/scan';
import TokenTransferFilter from 'ui/shared/TokenTransfer/TokenTransferFilter';
import { getTokenFilterValue } from 'ui/tokens/utils';
import TxPendingAlert from 'ui/tx/TxPendingAlert';
import TxSocketAlert from 'ui/tx/TxSocketAlert';

import TxTokenTransferCrossChain from './tokenTransfers/TxTokenTransferCrossChain';
import TxTokenTransferLocal from './tokenTransfers/TxTokenTransferLocal';
import useTxCrossChainTransfersQuery from './useTxCrossChainTransfersQuery';
import type { TxQuery } from './useTxQuery';

interface Props {
  txQuery: TxQuery;
  tokenTransferFilter?: (data: TokenTransfer) => boolean;
  noCrossChain?: boolean;
}

const TxTokenTransfer = ({ txQuery, tokenTransferFilter, noCrossChain }: Props) => {
  const router = useRouter();
  const multichainContext = useMultichainContext();

  const areQueriesEnabled = !txQuery.isPlaceholderData && Boolean(txQuery.data?.status && txQuery.data?.hash);

  const [ typeFilter, setTypeFilter ] = React.useState<Array<TokenType>>(
    getTokenFilterValue(router.query.type, multichainContext?.chain?.app_config) || [],
  );

  const localQuery = useQueryWithPages({
    resourceName: 'general:tx_token_transfers',
    pathParams: { hash: txQuery.data?.hash.toString() },
    options: {
      enabled: areQueriesEnabled,
      placeholderData: getTokenTransfersStub(),
    },
    filters: { type: typeFilter },
  });

  const crossChainQuery = useTxCrossChainTransfersQuery({
    hash: String(txQuery.data?.hash),
    enabled: areQueriesEnabled && !noCrossChain,
  });

  const hasCrossChainTab =
    config.features.crossChainTxs.isEnabled &&
    Boolean(!crossChainQuery.isPlaceholderData && crossChainQuery.data?.items.length) &&
    !noCrossChain;
  const isTabsLoading = useIsInitialLoading(
    localQuery.isPlaceholderData ||
    (config.features.crossChainTxs.isEnabled && crossChainQuery.isPlaceholderData && !noCrossChain),
  );

  const handleTypeFilterChange = React.useCallback((nextValue: Array<TokenType>) => {
    localQuery.onFilterChange({ type: nextValue });
    setTypeFilter(nextValue);
  }, [ localQuery ]);

  if (!txQuery.isPending && !txQuery.isPlaceholderData && !txQuery.isError && !txQuery.data.status) {
    return txQuery.socketStatus ? <TxSocketAlert status={ txQuery.socketStatus }/> : <TxPendingAlert/>;
  }

  const filter = (typeFilter.length || localQuery.data?.items.length) ? (
    <TokenTransferFilter
      defaultTypeFilters={ typeFilter }
      onTypeFilterChange={ handleTypeFilterChange }
      appliedFiltersNum={ typeFilter.length }
      isLoading={ txQuery.isPlaceholderData || localQuery.isPlaceholderData }
      chainConfig={ multichainContext?.chain?.app_config }
    />
  ) : null;

  const local = (
    <TableCard summary="Token transfers" actions={ filter } pagination={ localQuery.pagination.isVisible ? localQuery.pagination : undefined }>
      <TxTokenTransferLocal
        txQuery={ txQuery }
        tokenTransferFilter={ tokenTransferFilter }
        tokenTransferQuery={ localQuery }
        numActiveFilters={ typeFilter.length }
      />
    </TableCard>
  );

  if (!hasCrossChainTab) {
    return local;
  }

  const crossChain = (
    <TableCard summary="Cross-chain transfers" pagination={ crossChainQuery.pagination.isVisible ? crossChainQuery.pagination : undefined }>
      <TxTokenTransferCrossChain txQuery={ txQuery } crossChainQuery={ crossChainQuery } isLoading={ isTabsLoading } tableTop={ 0 }/>
    </TableCard>
  );

  return (
    <RoutedTabs
      tabs={ [
        { id: 'token_transfers', title: 'Transfers', component: local },
        { id: 'token_transfers_cross_chain', title: 'Cross-chain', component: crossChain },
      ] }
      isLoading={ isTabsLoading }
      displayMode="entity"
    />
  );
};

export default TxTokenTransfer;
