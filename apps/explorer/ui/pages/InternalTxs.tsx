import { Box } from '@chakra-ui/react';
import React from 'react';

import InternalTxsTable from 'ui/internalTxs/InternalTxsTable';
import useInternalTxsQuery from 'ui/internalTxs/useInternalTxsQuery';
import TextAd from 'ui/shared/ad/TextAd';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import IconSvg from 'ui/shared/IconSvg';
import { EmptyState, Footnote, TableCard, TitleRow } from 'ui/shared/scan';
import TransactionSection from 'ui/txs/TransactionSection';
import useRecordPages from 'ui/txs/useRecordPages';

import { PageFilterInput } from './PageFilterInput';

const InternalTxs = () => {
  const { query, searchTerm, debouncedSearchTerm, onSearchTermChange } = useInternalTxsQuery();
  const { isError, isPlaceholderData, data, pagination } = query;
  const { records, ...controls } = useRecordPages(data?.items ?? [], pagination, isPlaceholderData);
  const count = data?.items.length ?? 0;
  const summary = pagination.hasNextPage || pagination.page > 1 ?
    `${ records.length } internal transactions on this page` : `A total of ${ count } internal transactions found`;

  return (
    <>
      <TitleRow kind="Internal transactions" icon={ <IconSvg name="transactions" boxSize={ 6 }/> }/>
      <TextAd/>
      <TransactionSection>
        <TableCard
          historical={ !isPlaceholderData && !isError && !debouncedSearchTerm && !pagination.hasNextPage && pagination.page === 1 }
          summary={ isPlaceholderData || isError ? 'Internal transactions' : summary }
          actions={ (
            <PageFilterInput
              w="280px"
              size="sm"
              onChange={ onSearchTermChange }
              placeholder="Search by transaction hash"
              initialValue={ searchTerm }
            />
          ) }
          { ...controls }
        >
          { isError && <DataFetchAlert/> }
          { !isError && records.length > 0 && (
            <InternalTxsTable data={ records } isLoading={ isPlaceholderData } separateAddresses/>
          ) }
          { !isError && !records.length && (
            <EmptyState description={ debouncedSearchTerm ? 'Try another transaction hash.' : 'There are no internal transactions.' }/>
          ) }
        </TableCard>
        <Box mt={ 4 }><Footnote>Internal transactions are calls made during the execution of a parent transaction.</Footnote></Box>
      </TransactionSection>
    </>
  );
};

export default InternalTxs;
