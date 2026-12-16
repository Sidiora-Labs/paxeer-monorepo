import type { UseQueryResult } from '@tanstack/react-query';
import React from 'react';

import type { AddressCoinBalanceHistoryResponse } from 'types/api/address';
import type { PaginationParams } from 'ui/shared/pagination/types';

import type { ResourceError } from 'lib/api/resources';
import { useMultichainContext } from 'lib/contexts/multichain';
import { currencyUnits } from 'lib/units';
import { TableBody, TableColumnHeader, TableHeaderSticky, TableRoot, TableRow } from 'toolkit/chakra/table';
import TimeFormatToggle from 'ui/shared/time/TimeFormatToggle';

import AddressCoinBalanceTableItem from './AddressCoinBalanceTableItem';

interface Props {
  query: UseQueryResult<AddressCoinBalanceHistoryResponse, ResourceError<unknown>> & {
    pagination: PaginationParams;
  };
}

const AddressCoinBalanceHistory = ({ query }: Props) => {
  const multichainContext = useMultichainContext();
  const chainData = multichainContext?.chain;

  return query.data?.items ? (
    <TableRoot variant="scan" minW="780px" aria-label="Coin balance history" aria-busy={ query.isPlaceholderData }>
      <TableHeaderSticky top={ 0 }>
        <TableRow>
          { chainData && <TableColumnHeader width="calc({spacing.9} + {spacing.0.5})" aria-label="Chain"/> }
          <TableColumnHeader width="20%">Block</TableColumnHeader>
          <TableColumnHeader width="20%">Txn</TableColumnHeader>
          <TableColumnHeader width="20%">
            Timestamp
            <TimeFormatToggle/>
          </TableColumnHeader>
          <TableColumnHeader width="20%" isNumeric pr={ 1 }>Balance { currencyUnits.ether }</TableColumnHeader>
          <TableColumnHeader width="20%" isNumeric>Delta</TableColumnHeader>
        </TableRow>
      </TableHeaderSticky>
      <TableBody>
        { query.data.items.map((item, index) => (
          <AddressCoinBalanceTableItem
            key={ item.block_number + (query.isPlaceholderData ? String(index) : '') }
            { ...item }
            page={ query.pagination.page }
            isLoading={ query.isPlaceholderData }
            chainData={ chainData }
          />
        )) }
      </TableBody>
    </TableRoot>
  ) : null;
};

export default React.memo(AddressCoinBalanceHistory);
