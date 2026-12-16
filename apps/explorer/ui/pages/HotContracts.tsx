import { Box, createListCollection, Stack } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import type { HotContractsInterval, HotContractsSorting, HotContractsSortingField, HotContractsSortingValue } from 'types/api/contracts';

import useApiQuery from 'lib/api/useApiQuery';
import { HOT_CONTRACTS } from 'stubs/contract';
import { HOMEPAGE_STATS } from 'stubs/stats';
import useTablePage from 'ui/addresses/useTablePage';
import HotContractsIntervalSelect from 'ui/hotContracts/HotContractsIntervalSelect';
import HotContractsTable from 'ui/hotContracts/HotContractsTable';
import { getIntervalValueFromQuery, SORT_OPTIONS } from 'ui/hotContracts/utils';
import TextAd from 'ui/shared/ad/TextAd';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import IconSvg from 'ui/shared/IconSvg';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, Footnote, TableCard, TitleRow } from 'ui/shared/scan';
import getSortParamsFromValue from 'ui/shared/sort/getSortParamsFromValue';
import getSortValueFromQuery from 'ui/shared/sort/getSortValueFromQuery';
import Sort from 'ui/shared/sort/Sort';

const sortCollection = createListCollection({
  items: SORT_OPTIONS,
});

const HotContracts = () => {
  const router = useRouter();
  const [ interval, setInterval ] = React.useState<HotContractsInterval>(getIntervalValueFromQuery(router.query.scale));
  const [ sort, setSort ] =
      React.useState<HotContractsSortingValue>(getSortValueFromQuery<HotContractsSortingValue>(router.query, SORT_OPTIONS) ?? 'default');

  const { data, isError, isPlaceholderData, pagination, onSortingChange, onFilterChange } = useQueryWithPages({
    resourceName: 'general:stats_hot_contracts',
    filters: { scale: interval },
    sorting: getSortParamsFromValue<HotContractsSortingValue, HotContractsSortingField, HotContractsSorting['order']>(sort),
    options: {
      placeholderData: {
        items: Array(50).fill(HOT_CONTRACTS),
        next_page_params: { items_count: '50', transactions_count: '50', total_gas_used: '50', contract_address_hash: '50' },
      },
    },
  });

  const statsQuery = useApiQuery('general:stats', {
    queryOptions: {
      placeholderData: HOMEPAGE_STATS,
      refetchOnMount: false,
    },
  });

  const handleSortChange = React.useCallback(({ value }: { value: Array<string> }) => {
    setSort(value[0] as HotContractsSortingValue);
    onSortingChange(value[0] === 'default' ? undefined : getSortParamsFromValue(value[0] as HotContractsSortingValue));
  }, [ onSortingChange ]);

  const handleIntervalChange = React.useCallback((newInterval: HotContractsInterval) => {
    setInterval(newInterval);
    onFilterChange({ scale: newInterval });
  }, [ onFilterChange ]);

  const { items, summary, pageSize, pagination: pager } = useTablePage(data?.items, pagination, 'hot contracts', interval + sort);
  const actions = (
    <Sort
      name="hot_contracts_sorting"
      value={ [ sort ] }
      collection={ sortCollection }
      onValueChange={ handleSortChange }
      isLoading={ isPlaceholderData }
    />
  );

  return (
    <Stack gap={ 3 } minW={ 0 }>
      <TitleRow kind="Hot Contracts" icon={ <IconSvg name="flame" boxSize={ 6 }/> }/>
      <TextAd/>
      <Box mt={ 5 } css={{ '& [data-tab]': { flexShrink: 0 } }}>
        <HotContractsIntervalSelect interval={ interval } onIntervalChange={ handleIntervalChange } isLoading={ isPlaceholderData }/>
      </Box>
      <TableCard
        summary={ isPlaceholderData ? 'Loading hot contracts…' : summary }
        note={ [ '1d', '7d', '30d' ].includes(interval) && 'The data is updated once a day.' }
        actions={ actions }
        pagination={ pager }
        pageSize={ pageSize }
      >
        { isError && <DataFetchAlert/> }
        { !isError && items.length > 0 && (
          <HotContractsTable
            items={ items }
            isLoading={ isPlaceholderData }
            sort={ sort }
            setSorting={ handleSortChange }
            exchangeRate={ statsQuery.data?.coin_price ?? null }
          />
        ) }
        { !isError && !items.length && <EmptyState description="There are no hot contracts for this interval."/> }
      </TableCard>
      <Footnote>Hot contracts show transaction counts and gas used during the selected interval.</Footnote>
    </Stack>
  );
};

export default HotContracts;
