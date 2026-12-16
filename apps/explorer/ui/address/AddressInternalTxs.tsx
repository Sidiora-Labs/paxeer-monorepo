import { Flex } from '@chakra-ui/react';
import React from 'react';

import { route } from 'nextjs/routes';

import { useMultichainContext } from 'lib/contexts/multichain';
import useIsMounted from 'lib/hooks/useIsMounted';
import { currencyUnits } from 'lib/units';
import { Link } from 'toolkit/chakra/link';
import { TableBody, TableCell, TableColumnHeader, TableHeader, TableRow } from 'toolkit/chakra/table';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import ChainIcon from 'ui/shared/externalChains/ChainIcon';
import { EmptyState, formatScanTableCount, ScanMethodChip, TableCard } from 'ui/shared/scan';
import TxStatus from 'ui/shared/statusTag/TxStatus';
import NativeCoinValue from 'ui/shared/value/NativeCoinValue';
import { TX_INTERNALS_ITEMS } from 'ui/tx/internals/utils';
import ActivityTable from 'ui/txs/ActivityTable';

import { ActivityCells, ActivityHeaders, RelatedTransaction } from './AddressActivityCells';
import AddressCsvExportLink from './AddressCsvExportLink';
import AddressPageCsvExport from './AddressPageCsvExport';
import AddressTxsFilter from './AddressTxsFilter';
import useAddressInternalTxsQuery from './useAddressInternalTxsQuery';
import useAddressRows from './useAddressRows';

type Props = {
  shouldRender?: boolean;
  isQueryEnabled?: boolean;
  internalTxsCount?: number;
};

const AddressInternalTxs = ({ shouldRender = true, isQueryEnabled = true, internalTxsCount }: Props) => {
  const isMounted = useIsMounted();
  const chain = useMultichainContext()?.chain;

  const { hash, query, filterValue, onFilterChange } = useAddressInternalTxsQuery({ enabled: isQueryEnabled });
  const { data, isPlaceholderData, isError, pagination } = query;

  const rows = useAddressRows(data?.items, pagination);

  if (!isMounted || !shouldRender) {
    return null;
  }

  const shown = rows.items?.length ?? 0;
  const countTitle = internalTxsCount !== undefined && internalTxsCount >= shown && !filterValue ?
    formatScanTableCount({
      kind: internalTxsCount === 51 ? 'more_than' : 'total',
      value: internalTxsCount === 51 ? 50 : internalTxsCount,
      itemsName: 'internal transactions',
    }) :
    `${ shown } internal ${ shown === 1 ? 'transaction' : 'transactions' } on this page`;

  const content = (
    <ActivityTable label="Internal transactions" variant="scan" tableLayout="auto" minW="1080px" aria-busy={ isPlaceholderData }>
      <TableHeader>
        <TableRow>
          <TableColumnHeader aria-label="Preview" width="48px"/>
          <TableColumnHeader>Transaction hash</TableColumnHeader>
          <TableColumnHeader>Type</TableColumnHeader>
          <ActivityHeaders/>
          { chain && <TableColumnHeader>Chain</TableColumnHeader> }
          <TableColumnHeader isNumeric>Amount { currencyUnits.ether }</TableColumnHeader>
        </TableRow>
      </TableHeader>
      <TableBody>
        { rows.items?.map((tx, index) => (
          <TableRow key={ tx.transaction_hash + index }>
            <RelatedTransaction hash={ tx.transaction_hash } loading={ isPlaceholderData }/>
            <TableCell>
              <ScanMethodChip method={ TX_INTERNALS_ITEMS.find(item => item.id === tx.type)?.title || tx.type } isLoading={ isPlaceholderData }/>
              { !tx.success && <TxStatus status="error" errorText={ tx.error } isLoading={ isPlaceholderData }/> }
            </TableCell>
            <ActivityCells
              from={ tx.from }
              to={ tx.to ?? tx.created_contract }
              address={ hash }
              block={ tx.block_number }
              timestamp={ tx.timestamp }
              loading={ isPlaceholderData }
            />
            { chain && <TableCell><ChainIcon data={ chain } isLoading={ isPlaceholderData }/></TableCell> }
            <TableCell isNumeric><NativeCoinValue amount={ tx.value } noSymbol loading={ isPlaceholderData }/></TableCell>
          </TableRow>
        )) }
      </TableBody>
    </ActivityTable>
  );

  const actions = (
    <>
      <AddressTxsFilter
        initialValue={ filterValue }
        onFilterChange={ onFilterChange }
        hasActiveFilter={ Boolean(filterValue) }
        isLoading={ pagination.isLoading }
      />
      <AddressPageCsvExport
        address={ hash }
        type="internal-transactions"
        items={ rows.items }
        isLoading={ pagination.isLoading }
      />
    </>
  );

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
      <Link href={ route({ pathname: '/internal-txs' }) } textStyle="xs" fontWeight="500" textTransform="uppercase">
        View all internal transactions →
      </Link>
    </Flex>
  );

  return (
    <>
      <TableCard
        summary={ isPlaceholderData ? 'Internal transactions' : countTitle }
        actions={ actions }
        pagination={ rows.pagination }
        pageSize={ rows.pageSize }
      >
        { isError && <DataFetchAlert/> }
        { !isError && (rows.items?.length ? content : <EmptyState description="There are no internal transactions for this selection."/>) }
        { Boolean(rows.items?.length) && viewAllRow }
      </TableCard>
      <Flex justifyContent="flex-end" mt={ 3 }>
        <AddressCsvExportLink
          address={ hash }
          label="Date-range CSV Export"
          isLoading={ pagination.isLoading }
          params={{ type: 'internal-transactions', filterType: 'address', filterValue }}
        />
      </Flex>
    </>
  );
};

export default AddressInternalTxs;
