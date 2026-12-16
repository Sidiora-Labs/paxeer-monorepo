import {
  Box,
  chakra,
  HStack,
} from '@chakra-ui/react';
import { omit } from 'es-toolkit';
import { useRouter } from 'next/router';
import React from 'react';

import type { AdvancedFilterParams } from 'types/api/advancedFilter';
import { ADVANCED_FILTER_AGES, ADVANCED_FILTER_ADDRESS_RELATION } from 'types/api/advancedFilter';

import useApiQuery from 'lib/api/useApiQuery';
import { AddressHighlightProvider } from 'lib/contexts/addressHighlight';
import { useMultichainContext } from 'lib/contexts/multichain';
import dayjs from 'lib/date/dayjs';
import getFilterValueFromQuery from 'lib/getFilterValueFromQuery';
import getFilterValuesFromQuery from 'lib/getFilterValuesFromQuery';
import getValuesArrayFromQuery from 'lib/getValuesArrayFromQuery';
import getQueryParamString from 'lib/router/getQueryParamString';
import { ADVANCED_FILTER_ITEM } from 'stubs/advancedFilter';
import { generateListStub } from 'stubs/utils';
import { Button } from 'toolkit/chakra/button';
import { TableBody, TableCell, TableColumnHeader, TableHeaderSticky, TableRoot, TableRow } from 'toolkit/chakra/table';
import { Tag } from 'toolkit/chakra/tag';
import ColumnsButton from 'ui/advancedFilter/ColumnsButton';
import type { ColumnsIds } from 'ui/advancedFilter/constants';
import { getAdvancedFilterTypes, TABLE_COLUMNS } from 'ui/advancedFilter/constants';
import ExportCSV from 'ui/advancedFilter/ExportCSV';
import FilterByColumn from 'ui/advancedFilter/FilterByColumn';
import ItemByColumn from 'ui/advancedFilter/ItemByColumn';
import { getDurationFromAge, getFilterTags } from 'ui/advancedFilter/lib';
import TextAd from 'ui/shared/ad/TextAd';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import ChainIcon from 'ui/shared/externalChains/ChainIcon';
import IconSvg from 'ui/shared/IconSvg';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, Footnote, ScanPreviewButton, TableCard, TitleRow } from 'ui/shared/scan';
import TimeFormatToggle from 'ui/shared/time/TimeFormatToggle';

const COLUMNS_CHECKED = {} as Record<ColumnsIds, boolean>;
TABLE_COLUMNS.forEach(c => COLUMNS_CHECKED[c.id] = true);

const AdvancedFilter = () => {
  const router = useRouter();
  const multichainContext = useMultichainContext();

  const [ filters, setFilters ] = React.useState<AdvancedFilterParams>(() => {
    const age = getFilterValueFromQuery(ADVANCED_FILTER_AGES, router.query.age);
    const addressRelation = getFilterValueFromQuery(ADVANCED_FILTER_ADDRESS_RELATION, router.query.address_relation);
    return {
      transaction_types: getFilterValuesFromQuery(
        getAdvancedFilterTypes(multichainContext?.chain?.app_config).map(t => t.id),
        router.query.transaction_types,
      ),
      methods: getValuesArrayFromQuery(router.query.methods),
      methods_names: getValuesArrayFromQuery(router.query.methods_names),
      amount_from: getQueryParamString(router.query.amount_from),
      amount_to: getQueryParamString(router.query.amount_to),
      age,
      age_to: age ? dayjs().toISOString() : getQueryParamString(router.query.age_to),
      age_from: age ? dayjs((dayjs().valueOf() - getDurationFromAge(age))).toISOString() : getQueryParamString(router.query.age_from),
      address_relation: addressRelation,
      token_contract_address_hashes_to_exclude: getValuesArrayFromQuery(router.query.token_contract_address_hashes_to_exclude),
      token_contract_symbols_to_exclude: getValuesArrayFromQuery(router.query.token_contract_symbols_to_exclude),
      token_contract_address_hashes_to_include: getValuesArrayFromQuery(router.query.token_contract_address_hashes_to_include),
      token_contract_symbols_to_include: getValuesArrayFromQuery(router.query.token_contract_symbols_to_include),
      to_address_hashes_to_include: getValuesArrayFromQuery(router.query.to_address_hashes_to_include),
      from_address_hashes_to_include: getValuesArrayFromQuery(router.query.from_address_hashes_to_include),
      to_address_hashes_to_exclude: getValuesArrayFromQuery(router.query.to_address_hashes_to_exclude),
      from_address_hashes_to_exclude: getValuesArrayFromQuery(router.query.from_address_hashes_to_exclude),
    };
  });

  const [ columns, setColumns ] = React.useState<Record<ColumnsIds, boolean>>(COLUMNS_CHECKED);
  const { data, isError, isLoading, pagination, onFilterChange, isPlaceholderData } = useQueryWithPages({
    resourceName: 'general:advanced_filter',
    filters,
    options: {
      placeholderData: generateListStub<'general:advanced_filter'>(
        ADVANCED_FILTER_ITEM,
        50,
        {
          next_page_params: {
            block_number: 5867485,
            internal_transaction_index: 0,
            items_count: 50,
            token_transfer_index: null,
            transaction_index: 2,
          },
          search_params: {
            tokens: {},
            methods: {},
          },
        },
      ),
    },
  });

  // maybe don't need to prefetch, but on dev sepolia those requests take several seconds.
  useApiQuery('general:tokens', { queryParams: { limit: '7', q: '' }, queryOptions: { refetchOnMount: false } });
  useApiQuery('general:advanced_filter_methods', { queryParams: { q: '' }, queryOptions: { refetchOnMount: false } });

  const handleFilterChange = React.useCallback(<T extends keyof AdvancedFilterParams>(field: T, val: AdvancedFilterParams[T]) => {
    setFilters(prevState => {
      const newState = { ...prevState };

      newState[field] = val;
      onFilterChange(newState.age ? omit(newState, [ 'age_from', 'age_to' ]) : newState);
      return newState;
    });
  }, [ onFilterChange ]);

  const onClearFilter = React.useCallback((key: keyof AdvancedFilterParams) => () => {
    if (key === 'methods') {
      handleFilterChange('methods_names', undefined);
    }
    if (key === 'token_contract_address_hashes_to_exclude') {
      handleFilterChange('token_contract_symbols_to_exclude', undefined);
    }
    if (key === 'token_contract_address_hashes_to_include') {
      handleFilterChange('token_contract_symbols_to_include', undefined);
    }
    if (key === 'age') {
      handleFilterChange('age_from', undefined);
      handleFilterChange('age_to', undefined);
    }
    handleFilterChange(key, undefined);
  }, [ handleFilterChange ]);

  const clearAllFilters = React.useCallback(() => {
    setFilters({});
    onFilterChange({});
  }, [ onFilterChange ]);

  const columnsToShow = TABLE_COLUMNS.filter(c => columns[c.id]);

  const loading = isLoading || isPlaceholderData;
  const count = data?.items.length ?? 0;
  const pageSummary = loading ? 'Loading transactions…' :
    `${ count.toLocaleString() } ${ count === 1 ? 'transaction' : 'transactions' } on this page`;

  const filterTags = getFilterTags(filters, multichainContext?.chain?.app_config);

  const content = (
    <AddressHighlightProvider>
      <Box maxW="100%" minW={ 0 } whiteSpace="nowrap" tabIndex={ 0 } role="region" aria-label="Filtered transactions">
        <TableRoot aria-label="Filtered transactions" tableLayout="fixed" minWidth="100%" w="100%">
          <TableHeaderSticky>
            <TableRow bg="bg.surface">
              <TableColumnHeader width="56px" aria-label="Preview"/>
              { multichainContext?.chain && <TableColumnHeader width="var(--chakra-spacing-9)"/> }
              { columnsToShow.map(column => {
                return (
                  <TableColumnHeader
                    key={ column.id }
                    isNumeric={ column.isNumeric }
                    minW={ column.width }
                    w={ column.width }
                    wordBreak="break-word"
                    whiteSpace="normal"
                  >
                    { Boolean(column.name) && (
                      <chakra.span mr={ 2 } lineHeight="h2" verticalAlign="middle">
                        { column.name }
                      </chakra.span>
                    ) }
                    <FilterByColumn
                      column={ column.id }
                      columnName={ column.name }
                      handleFilterChange={ handleFilterChange }
                      filters={ filters }
                      searchParams={ data?.search_params }
                      isLoading={ isPlaceholderData }
                    />
                    { column.id === 'age' && <TimeFormatToggle ml={ 1 } verticalAlign="middle"/> }
                  </TableColumnHeader>
                );
              }) }
            </TableRow>
          </TableHeaderSticky>
          <TableBody>
            { data?.items.map((item, index) => (
              <TableRow key={ item.hash + String(index) } bg="bg.surface">
                <TableCell>
                  <ScanPreviewButton label={ `Preview ${ item.hash }` } isLoading={ loading }>
                    <Box w="280px" maxW="70vw">
                      { TABLE_COLUMNS.filter(column => column.name).map(column => (
                        <HStack key={ column.id } justify="space-between" py={ 1 }>
                          <chakra.span color="text.muted" flexShrink={ 0 }>{ column.name }</chakra.span>
                          <ItemByColumn item={ item } column={ column.id } chainConfig={ multichainContext?.chain?.app_config }/>
                        </HStack>
                      )) }
                    </Box>
                  </ScanPreviewButton>
                </TableCell>
                { multichainContext?.chain && (
                  <TableCell>
                    <ChainIcon data={ multichainContext.chain } isLoading={ isPlaceholderData }/>
                  </TableCell>
                ) }
                { columnsToShow.map(column => {
                  const textAlign = (() => {
                    if (column.id === 'or_and') {
                      return 'center';
                    }
                    if (column.isNumeric) {
                      return 'right';
                    }
                    return 'start';
                  })();

                  return (
                    <TableCell
                      key={ item.hash + column.id }
                      isNumeric={ column.isNumeric }
                      minW={ column.width }
                      maxW={ column.width }
                      w={ column.width }
                      wordBreak="break-word"
                      whiteSpace="nowrap"
                      overflow="hidden"
                      textAlign={ textAlign }
                    >
                      <ItemByColumn
                        item={ item }
                        column={ column.id }
                        isLoading={ isPlaceholderData }
                        chainConfig={ multichainContext?.chain?.app_config }
                      />
                    </TableCell>
                  );
                }) }
              </TableRow>
            )) }
          </TableBody>
        </TableRoot>
      </Box>
    </AddressHighlightProvider>
  );

  const actions = (
    <>
      <ColumnsButton columns={ columns } onChange={ setColumns }/>
      <ExportCSV filters={ filters }/>
    </>
  );

  return (
    <>
      <TitleRow kind="Advanced filter" icon={ <IconSvg name="advanced-filter" boxSize={ 6 }/> }/>
      <TextAd mt={ 4 }/>
      <HStack my={ 4 } gap={ 2 }>
        <HStack gap={ 2 } overflowX="auto" minW={ 0 } py={ 1 } css={{ '& > *': { flexShrink: 0 } }}>
          { multichainContext?.chain && (
            <Tag variant="filter" label="Chain">{ multichainContext.chain.app_config.chain.name }</Tag>
          ) }
          { filterTags.map(t => (
            <Tag key={ t.name } variant="filter" onClose={ onClearFilter(t.key) } closable label={ t.name }>
              { t.value }
            </Tag>
          )) }
          { filterTags.length === 0 && (
            <>
              <Tag variant="filter" label="Type">All</Tag>
              <Tag variant="filter" label="Age">7d</Tag>
            </>
          ) }
        </HStack>
        { filterTags.length > 0 && (
          <Button type="button" variant="scan_control" size="xs" onClick={ clearAllFilters } ml="auto">
            <IconSvg name="repeat" boxSize={ 4 }/>
            Reset
          </Button>
        ) }
      </HStack>
      <TableCard summary={ isError ? 'Filtered transactions' : pageSummary } actions={ actions } pagination={ pagination.isVisible ? pagination : undefined }>
        { isError ? <DataFetchAlert/> : content }
        { !isError && !loading && !count && <EmptyState description="Try a different date range or change the column filters."/> }
      </TableCard>
      <Box mt={ 3 }>
        <Footnote>Use the column filters to find transactions by time, method, type, address, amount or asset.</Footnote>
      </Box>
    </>
  );
};

export default AdvancedFilter;
