import React from 'react';

import type { HotContract, HotContractsSortingField, HotContractsSortingValue } from 'types/api/contracts';

import { currencyUnits } from 'lib/units';
import { TableBody, TableColumnHeader, TableColumnHeaderSortable, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import getNextSortValue from 'ui/shared/sort/getNextSortValue';

import HotContractsTableItem from './HotContractsTableItem';
import { SORT_SEQUENCE } from './utils';

interface Props {
  items: Array<HotContract> | undefined;
  isLoading?: boolean;
  sort: HotContractsSortingValue;
  setSorting: ({ value }: { value: Array<string> }) => void;
  exchangeRate: string | null;
};

const HotContractsTable = ({ items, isLoading, sort, setSorting, exchangeRate }: Props) => {

  const onSortToggle = React.useCallback((field: HotContractsSortingField) => {
    const value = getNextSortValue<HotContractsSortingField, HotContractsSortingValue>(SORT_SEQUENCE, field)(sort);
    setSorting({ value: [ value ] });
  }, [ sort, setSorting ]);

  return (
    <TableRoot variant="scan" minW="860px" aria-label="Hot contracts">
      <TableHeader>
        <TableRow>
          <TableColumnHeader width={{ base: '160px', md: '25%' }}>Contract</TableColumnHeader>
          <TableColumnHeaderSortable
            width="25%"
            isNumeric
            sortField="transactions_count"
            sortValue={ sort }
            onSortToggle={ onSortToggle }
            disabled={ isLoading }
          >
            Txn Count
          </TableColumnHeaderSortable>
          <TableColumnHeaderSortable
            width="25%"
            isNumeric
            sortField="total_gas_used"
            sortValue={ sort }
            onSortToggle={ onSortToggle }
            disabled={ isLoading }
          >
            Gas used
          </TableColumnHeaderSortable>
          <TableColumnHeader isNumeric>Balance { currencyUnits.ether }</TableColumnHeader>
        </TableRow>
      </TableHeader>
      <TableBody>
        { items?.map((item, index) => (
          <HotContractsTableItem key={ index } isLoading={ isLoading } data={ item } exchangeRate={ exchangeRate }/>
        )) }
      </TableBody>
    </TableRoot>
  );
};

export default HotContractsTable;
