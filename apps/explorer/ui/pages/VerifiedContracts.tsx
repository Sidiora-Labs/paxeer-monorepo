import { createListCollection, Stack } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import { FilterInput } from 'toolkit/components/filters/FilterInput';
import useTablePage from 'ui/addresses/useTablePage';
import TextAd from 'ui/shared/ad/TextAd';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import IconSvg from 'ui/shared/IconSvg';
import { EmptyState, Footnote, TableCard, TitleRow } from 'ui/shared/scan';
import Sort from 'ui/shared/sort/Sort';
import useVerifiedContractsQuery from 'ui/verifiedContracts/useVerifiedContractsQuery';
import { SORT_OPTIONS } from 'ui/verifiedContracts/utils';
import VerifiedContractsCounters from 'ui/verifiedContracts/VerifiedContractsCounters';
import VerifiedContractsFilter from 'ui/verifiedContracts/VerifiedContractsFilter';
import VerifiedContractsTable from 'ui/verifiedContracts/VerifiedContractsTable';

const sortCollection = createListCollection({
  items: SORT_OPTIONS,
});

const VerifiedContracts = () => {
  const { query, type, searchTerm, debouncedSearchTerm, sort, onSearchTermChange, onTypeChange, onSortChange } = useVerifiedContractsQuery();
  const { isError, isPlaceholderData, data, pagination } = query;

  const typeFilter = (
    <VerifiedContractsFilter
      onChange={ onTypeChange }
      defaultValue={ type }
      hasActiveFilter={ Boolean(type) }
    />
  );

  const filterInput = (
    <FilterInput
      w={{ base: 'min(300px, 76vw)', md: '350px' }}
      name="search"
      size="sm"
      onChange={ onSearchTermChange }
      placeholder="Contract name or address"
      inputProps={{ 'aria-label': 'Search by contract name or address' }}
      initialValue={ searchTerm }
    />
  );

  const sortButton = (
    <Sort
      name="verified_contracts_sorting"
      value={ [ sort ] }
      hideFrom="md"
      collection={ sortCollection }
      onValueChange={ onSortChange }
      isLoading={ isPlaceholderData }
    />
  );

  const { items, summary, pageSize, pagination: pager } = useTablePage(data?.items, pagination, 'verified contracts',
    [ type, sort, debouncedSearchTerm ].join('|'));
  const filtered = Boolean(debouncedSearchTerm || type);

  return (
    <Stack gap={ 4 } minW={ 0 }>
      <TitleRow
        kind={ config.meta.seo.enhancedDataEnabled ? `Verified ${ config.chain.name } Contracts` : 'Verified Contracts' }
        icon={ <IconSvg name="contracts/verified_many" boxSize={ 6 }/> }
      />
      <TextAd/>
      <VerifiedContractsCounters/>
      <TableCard
        historical={ !isPlaceholderData && !isError && !filtered }
        summary={ isPlaceholderData ? 'Loading verified contracts…' : summary }
        actions={ <>{ typeFilter }{ sortButton }{ filterInput }</> }
        pagination={ pager }
        pageSize={ pageSize }
      >
        { isError && <DataFetchAlert/> }
        { !isError && items.length > 0 && (
          <VerifiedContractsTable data={ items } sort={ sort } setSorting={ onSortChange } isLoading={ isPlaceholderData }/>
        ) }
        { !isError && !items.length && (
          <EmptyState description={ filtered ? 'Try a different contract name, address or language.' : 'There are no verified contracts.' }/>
        ) }
      </TableCard>
      <Footnote>Verified contracts have published source code that matches the deployed bytecode.</Footnote>
    </Stack>
  );
};

export default VerifiedContracts;
