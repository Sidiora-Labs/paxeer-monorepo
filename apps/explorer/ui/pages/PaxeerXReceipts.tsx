import { Box, Flex } from '@chakra-ui/react';
import React from 'react';

import type { PaxeerXArchiveReceiptsResponse } from 'types/api/paxeerXArchive';

import { PAXEER_X_RECEIPTS_ITEM } from 'stubs/paxeerXLists';
import { generateListStub } from 'stubs/utils';
import { Input } from 'toolkit/chakra/input';
import PaxeerXReceiptsListItem from 'ui/paxeerX/receipts/PaxeerXReceiptsListItem';
import PaxeerXReceiptsTable from 'ui/paxeerX/receipts/PaxeerXReceiptsTable';
import TextAd from 'ui/shared/ad/TextAd';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import IconSvg from 'ui/shared/IconSvg';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, Footnote, formatScanTableCount, TableCard, TitleRow } from 'ui/shared/scan';

const ITEMS_NAME = 'kernel receipts';

const PaxeerXReceipts = () => {
  const [ filter, setFilter ] = React.useState('');
  const handleFilter = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => setFilter(event.target.value), []);

  const { data, isError, isPlaceholderData, pagination } = useQueryWithPages<'general:paxeer_x_receipts'>({
    resourceName: 'general:paxeer_x_receipts',
    options: {
      placeholderData: generateListStub<'general:paxeer_x_receipts'>(
        PAXEER_X_RECEIPTS_ITEM,
        50,
        {
          next_page_params: {
            items_count: 50,
            id: PAXEER_X_RECEIPTS_ITEM.id,
          },
        },
      ) satisfies PaxeerXArchiveReceiptsResponse,
    },
  });

  const search = filter.trim().toLowerCase();
  const items = data?.items;
  const filtered = items?.filter(item => [ item.id, item.account, item.transaction_hash, String(item.block_number ?? '') ]
    .some(value => value?.toLowerCase().includes(search)));
  const content = filtered?.length ? (
    <>
      <Box hideFrom="lg">
        { filtered.map((item, index) => (
          <PaxeerXReceiptsListItem
            key={ item.id + (isPlaceholderData ? String(index) : '') }
            item={ item }
            isLoading={ isPlaceholderData }
          />
        )) }
      </Box>
      <Box hideBelow="lg">
        <PaxeerXReceiptsTable items={ filtered } top={ 0 } isLoading={ isPlaceholderData }/>
      </Box>
    </>
  ) : null;

  const countLine = (() => {
    if (search) return `${ filtered?.length ?? 0 } matching receipts on this page`;
    if (!items || items.length === 0) {
      return 'Kernel receipts';
    }

    if (pagination.hasNextPage || pagination.page > 1) {
      return `${ items.length } kernel receipts on this page`;
    }

    return formatScanTableCount({ kind: 'total', value: items.length, itemsName: ITEMS_NAME });
  })();

  return (
    <Flex direction="column" gap={ 4 }>
      <TitleRow kind="Kernel receipts (archive)" icon={ <IconSvg name="docs" color="accent" boxSize={ 7 }/> }/>
      <TextAd/>
      <TableCard
        summary={ countLine }
        note={ `Showing page ${ pagination.page } of the receipts the node returns, newest first` }
        pagination={ pagination.isVisible ? pagination : undefined }
        actions={ (
          <Input aria-label="Filter receipts on this page" placeholder="Filter this page" type="search"
            value={ filter } onChange={ handleFilter } w="200px" size="sm"/>
        ) }
      >
        { isError ? <DataFetchAlert/> : content ?? (
          <EmptyState description={ search ? 'Try another receipt, account, transaction or block.' : 'There are no kernel receipts.' }/>
        ) }
      </TableCard>
      <Footnote><span data-archive-notice>This is a frozen archive of kernel receipts.</span></Footnote>
    </Flex>
  );
};

export default PaxeerXReceipts;
