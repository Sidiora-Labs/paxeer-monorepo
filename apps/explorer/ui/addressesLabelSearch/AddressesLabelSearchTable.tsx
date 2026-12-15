import React from 'react';

import type { AddressesItem } from 'types/api/addresses';

import { currencyUnits } from 'lib/units';
import { TableBody, TableColumnHeader, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';

import AddressesLabelSearchTableItem from './AddressesLabelSearchTableItem';

interface Props {
  items: Array<AddressesItem>;
  isLoading?: boolean;
}

const AddressesLabelSearchTable = ({ items, isLoading }: Props) => {
  return (
    <TableRoot variant="scan" minW="610px" aria-label="Address label search results">
      <TableHeader>
        <TableRow>
          <TableColumnHeader width={{ base: '155px', md: '36%' }}>Address</TableColumnHeader>
          <TableColumnHeader isNumeric>{ `Balance ${ currencyUnits.ether }` }</TableColumnHeader>
          <TableColumnHeader width="32%" isNumeric>Txn Count</TableColumnHeader>
        </TableRow>
      </TableHeader>
      <TableBody>
        { items.map((item, index) => (
          <AddressesLabelSearchTableItem
            key={ item.hash + (isLoading ? index : '') }
            item={ item }
            isLoading={ isLoading }
          />
        )) }
      </TableBody>
    </TableRoot>
  );
};

export default AddressesLabelSearchTable;
