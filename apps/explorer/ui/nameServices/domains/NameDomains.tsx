import { Box } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import type { EnsDomainLookupFiltersOptions, EnsLookupSorting } from 'types/api/ens';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import useDebounce from 'lib/hooks/useDebounce';
import useIsMobile from 'lib/hooks/useIsMobile';
import getQueryParamString from 'lib/router/getQueryParamString';
import { isNameFragment, matchNames } from 'lib/search/paxNames';
import { ENS_DOMAIN } from 'stubs/ENS';
import { generateListStub } from 'stubs/utils';
import { ADDRESS_REGEXP } from 'toolkit/utils/regexp';
import DataListDisplay from 'ui/shared/DataListDisplay';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import getSortParamsFromValue from 'ui/shared/sort/getSortParamsFromValue';
import getSortValueFromQuery from 'ui/shared/sort/getSortValueFromQuery';

import NameDomainsActionBar from './NameDomainsActionBar';
import NameDomainsListItem from './NameDomainsListItem';
import NameDomainsTable from './NameDomainsTable';
import type { Sort, SortField } from './utils';
import { SORT_OPTIONS, getNextSortValue } from './utils';

const feature = config.features.nameServices;
const availableProtocols = feature.isEnabled && feature.ens.isEnabled ? feature.ens.protocols : [];

const NameDomains = () => {
  const router = useRouter();
  const isMobile = useIsMobile();

  const q = getQueryParamString(router.query.name) || getQueryParamString(router.query.address);
  const ownedBy = getQueryParamString(router.query.owned_by);
  const resolvedTo = getQueryParamString(router.query.resolved_to);
  const onlyActive = getQueryParamString(router.query.only_active);

  const protocols = (() => {
    if (router.query.protocols) {
      const valueFromQuery = getQueryParamString(router.query.protocols)
        .split(',')
        .filter(Boolean)
        .filter((protocol) => availableProtocols.includes(protocol));

      if (valueFromQuery.length > 0) {
        return valueFromQuery;
      }
    }

    return [];
  })();

  const defaultAddressFilters = ADDRESS_REGEXP.test(q) && !ownedBy && !resolvedTo;
  const initialFilters: EnsDomainLookupFiltersOptions = [
    defaultAddressFilters || ownedBy === 'true' ? 'owned_by' as const : undefined,
    defaultAddressFilters || resolvedTo === 'true' ? 'resolved_to' as const : undefined,
    onlyActive === 'false' ? 'with_inactive' as const : undefined,
  ].filter(Boolean);
  const initialSort = getSortValueFromQuery<Sort>(router.query, SORT_OPTIONS);

  const [ searchTerm, setSearchTerm ] = React.useState<string>(q || '');
  const [ filterValue, setFilterValue ] = React.useState<EnsDomainLookupFiltersOptions>(initialFilters);
  const [ sort, setSort ] = React.useState<Sort>(initialSort ?? 'default');
  const [ protocolsFilter, setProtocolsFilter ] = React.useState<Array<string>>(protocols);

  const debouncedSearchTerm = useDebounce(searchTerm.trim(), 300);
  const isAddressSearch = React.useMemo(() => ADDRESS_REGEXP.test(debouncedSearchTerm), [ debouncedSearchTerm ]);
  const sortParams = getSortParamsFromValue<Sort, EnsLookupSorting['sort'], EnsLookupSorting['order']>(sort);

  const addressesLookupQuery = useQueryWithPages({
    resourceName: 'bens:addresses_lookup',
    filters: {
      address: debouncedSearchTerm,
      resolved_to: filterValue.includes('resolved_to'),
      owned_by: filterValue.includes('owned_by'),
      only_active: !filterValue.includes('with_inactive'),
      protocols: protocolsFilter.length > 0 ? protocolsFilter : availableProtocols,
    },
    sorting: sortParams,
    options: {
      enabled: isAddressSearch,
      staleTime: 0,
      gcTime: 0,
      placeholderData: generateListStub<'bens:addresses_lookup'>(ENS_DOMAIN, 3, { next_page_params: undefined }),
    },
  });

  const domainsLookupQuery = useQueryWithPages({
    resourceName: 'bens:domains_lookup',
    filters: {
      name: isNameFragment(debouncedSearchTerm) ? '' : debouncedSearchTerm,
      only_active: !filterValue.includes('with_inactive'),
      protocols: protocolsFilter.length > 0 ? protocolsFilter : availableProtocols,
    },
    sorting: sortParams,
    options: {
      enabled: !isAddressSearch,
      staleTime: 0,
      gcTime: 0,
      placeholderData: generateListStub<'bens:domains_lookup'>(ENS_DOMAIN, 3, { next_page_params: undefined }),
    },
  });

  const protocolsQuery = useApiQuery('bens:protocols');

  const query = isAddressSearch ? addressesLookupQuery : domainsLookupQuery;
  const { isPlaceholderData: isLoading, onFilterChange, onSortingChange } = query;
  const missing = query.error?.status === 404 && Boolean(debouncedSearchTerm);
  const page = missing ? undefined : query.data;
  const filtered = page && !isLoading && !isAddressSearch && isNameFragment(debouncedSearchTerm) ?
    { ...page, items: matchNames(page.items, debouncedSearchTerm) } : page;
  const data = filtered && !filterValue.includes('with_inactive') ? {
    ...filtered,
    items: filtered.items.map(item => ({ ...item, active: item.active ?? true })),
  } : filtered;
  const isError = query.isError && !missing;

  const handleSortChange = React.useCallback((value: Sort) => {
    setSort(value);
    onSortingChange(getSortParamsFromValue(value));
  }, [ onSortingChange ]);

  const handleSortToggle = React.useCallback((field: SortField) => {
    if (!isLoading && field) {
      handleSortChange(getNextSortValue(field)(sort));
    }
  }, [ isLoading, sort, handleSortChange ]);

  const handleSearchTermChange = React.useCallback((value: string) => {
    setSearchTerm(value);
    const address = ADDRESS_REGEXP.test(value.trim());
    const inactive = filterValue.includes('with_inactive');
    if (address) {
      const owned = !isAddressSearch || filterValue.includes('owned_by');
      const resolved = !isAddressSearch || filterValue.includes('resolved_to');
      if (!isAddressSearch) {
        setFilterValue(inactive ? [ 'owned_by', 'resolved_to', 'with_inactive' ] : [ 'owned_by', 'resolved_to' ]);
      }
      addressesLookupQuery.onFilterChange({
        address: value.trim(),
        resolved_to: resolved,
        owned_by: owned,
        only_active: !inactive,
        protocols: protocolsFilter,
      });
    } else {
      if (isAddressSearch) {
        setFilterValue(inactive ? [ 'with_inactive' ] : []);
      }
      domainsLookupQuery.onFilterChange({
        name: value.trim(),
        only_active: !inactive,
        protocols: protocolsFilter,
      });
    }
  }, [ addressesLookupQuery, domainsLookupQuery, filterValue, isAddressSearch, protocolsFilter ]);

  const handleFilterValueChange = React.useCallback((value: EnsDomainLookupFiltersOptions) => {
    setFilterValue(value);

    const isAddressSearch = ADDRESS_REGEXP.test(debouncedSearchTerm);
    if (isAddressSearch) {
      onFilterChange<'bens:addresses_lookup'>({
        address: debouncedSearchTerm,
        resolved_to: value.includes('resolved_to'),
        owned_by: value.includes('owned_by'),
        only_active: !value.includes('with_inactive'),
        protocols: protocolsFilter,
      });
    } else {
      onFilterChange<'bens:domains_lookup'>({
        name: debouncedSearchTerm,
        only_active: !value.includes('with_inactive'),
        protocols: protocolsFilter,
      });
    }
  }, [ debouncedSearchTerm, onFilterChange, protocolsFilter ]);

  const handleProtocolsFilterChange = React.useCallback((nextValue: Array<string>) => {
    setProtocolsFilter(nextValue);

    const isAddressSearch = ADDRESS_REGEXP.test(debouncedSearchTerm);
    if (isAddressSearch) {
      onFilterChange<'bens:addresses_lookup'>({
        address: debouncedSearchTerm,
        resolved_to: filterValue.includes('resolved_to'),
        owned_by: filterValue.includes('owned_by'),
        only_active: !filterValue.includes('with_inactive'),
        protocols: nextValue,
      });
    } else {
      onFilterChange<'bens:domains_lookup'>({
        name: debouncedSearchTerm,
        only_active: !filterValue.includes('with_inactive'),
        protocols: nextValue,
      });
    }
  }, [ debouncedSearchTerm, filterValue, onFilterChange ]);

  const hasActiveFilters = Boolean(debouncedSearchTerm) || filterValue.length > 0 ||
    (protocolsQuery.data && availableProtocols.length > 1 ? protocolsFilter.length > 0 : false);

  const content = isMobile ? (
    <Box>
      { data?.items.map((item, index) => (
        <NameDomainsListItem
          key={ item.id + (isLoading ? index : '') }
          { ...item }
          isLoading={ isLoading }
        />
      )) }
    </Box>
  ) : (
    <Box>
      <NameDomainsTable
        data={ data }
        isLoading={ isLoading }
        sort={ sort }
        onSortToggle={ handleSortToggle }
      />
    </Box>
  );

  const protocolsData = React.useMemo(() => {
    return protocolsQuery.data?.items?.filter((item) => availableProtocols.includes(item.id));
  }, [ protocolsQuery.data?.items ]);

  const actionBar = (
    <NameDomainsActionBar
      isLoading={ isLoading }
      searchTerm={ searchTerm }
      onSearchChange={ handleSearchTermChange }
      filterValue={ filterValue }
      onFilterValueChange={ handleFilterValueChange }
      protocolsData={ protocolsData }
      protocolsFilterValue={ protocolsFilter }
      onProtocolsFilterChange={ handleProtocolsFilterChange }
      sort={ sort }
      onSortChange={ handleSortChange }
      isAddressSearch={ isAddressSearch }
      pagination={ query.pagination }
    />
  );

  if (isError) {
    return <p role="alert">Name service is temporarily unavailable.</p>;
  }

  return (
    <DataListDisplay
      isError={ isError }
      itemsNum={ data?.items.length }
      emptyText="There are no name domains."
      hasActiveFilters={ hasActiveFilters }
      emptyStateProps={{
        term: 'name',
      }}
      actionBar={ actionBar }
    >
      { content }
    </DataListDisplay>
  );
};

export default NameDomains;
