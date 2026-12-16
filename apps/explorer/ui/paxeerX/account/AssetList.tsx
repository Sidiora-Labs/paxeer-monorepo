import { Text } from '@chakra-ui/react';
import React from 'react';

import type { PaxeerXBalance } from 'types/api/paxeerX';

import { TableBody, TableColumnHeader, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import TableScrollArea from 'ui/blocks/TableScrollArea';
import useTablePage from 'ui/paxeerX/useTablePage';
import { EmptyState, formatScanTableCount, ScanPagination } from 'ui/shared/scan';

import AccountRowsSelect from './AccountRowsSelect';
import AccountTableCard from './AccountTableCard';
import AssetListItem from './AssetListItem';

export interface Props {
  items: Array<PaxeerXBalance>;
  isLoading?: boolean;
}

const AssetList = ({ items, isLoading }: Props) => {
  const { rows, pageSize, pagination } = useTablePage(items, isLoading);

  return (
    <AccountTableCard
      title={ formatScanTableCount({ kind: 'total', value: items.length, itemsName: 'assets' }) }
      note="Total balance for each asset held by this account"
      pagination={ <ScanPagination { ...pagination }/> }
      showRows={ <AccountRowsSelect { ...pageSize }/> }
    >
      { items.length === 0 ? (
        <EmptyState description={ (
          <Text role="status">No assets are held by this account.</Text>
        ) }/>
      ) : (
        <TableScrollArea label="Account assets">
          <TableRoot aria-label="Account assets" variant="scan" minW="max-content" data-label="paxeer-x-assets">
            <TableHeader>
              <TableRow>
                <TableColumnHeader width="40%">Asset</TableColumnHeader>
                <TableColumnHeader width="35%">Denom</TableColumnHeader>
                <TableColumnHeader width="25%" isNumeric>Total</TableColumnHeader>
              </TableRow>
            </TableHeader>
            <TableBody>
              { rows.map((item) => (
                <AssetListItem key={ item.asset.id } item={ item } isLoading={ isLoading }/>
              )) }
            </TableBody>
          </TableRoot>
        </TableScrollArea>
      ) }
    </AccountTableCard>
  );
};

export default React.memo(AssetList);
