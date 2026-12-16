import React from 'react';

import type { TokenInfo } from 'types/api/token';
import type { TokensSortingField, TokensSortingValue } from 'types/api/tokens';
import type { AggregatedTokenInfo } from 'types/client/multichainAggregator';

import { TableBody, TableColumnHeader, TableColumnHeaderSortable, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import { default as getNextSortValueShared } from 'ui/shared/sort/getNextSortValue';
import { ResponsiveTableRegion } from 'ui/token/ResponsiveTableRegion';

import { hasTokenChanges } from './tokenChange';
import TokensTableItem from './TokensTableItem';

const SORT_SEQUENCE: Record<TokensSortingField, Array<TokensSortingValue>> = {
  fiat_value: [ 'fiat_value-desc', 'fiat_value-asc', 'default' ],
  holders_count: [ 'holders_count-desc', 'holders_count-asc', 'default' ],
  circulating_market_cap: [ 'circulating_market_cap-desc', 'circulating_market_cap-asc', 'default' ],
};

const getNextSortValue = (getNextSortValueShared<TokensSortingField, TokensSortingValue>).bind(undefined, SORT_SEQUENCE);

type Props = {
  items: Array<TokenInfo | AggregatedTokenInfo>;
  offset?: number;
  page: number;
  sorting?: TokensSortingValue;
  setSorting?: (value: TokensSortingValue) => void;
  isLoading?: boolean;
  coinPrice?: string | null;
};

const TokensTable = ({ items, offset = 0, page, isLoading, sorting, setSorting }: Props) => {

  const hasSorting = setSorting && sorting;
  const showChange = !isLoading && hasTokenChanges(items);

  const sort = React.useCallback((field: TokensSortingField) => {
    if (!hasSorting) {
      return;
    }
    const value = getNextSortValue(field)(sorting);
    setSorting(value);
  }, [ sorting, setSorting, hasSorting ]);

  return (
    <ResponsiveTableRegion label="Token markets" minWidth="980px">
      <TableRoot variant="scan" tableLayout="fixed" w="100%" data-tokens-table>
        <TableHeader>
          <TableRow>
            <TableColumnHeader w="14" isNumeric>#</TableColumnHeader>
            <TableColumnHeader w="30%">Token</TableColumnHeader>
            { hasSorting ? (
              <TableColumnHeaderSortable
                isNumeric
                w="17%"
                sortField="fiat_value"
                sortValue={ sorting }
                onSortToggle={ sort }
                indicatorPosition="right"
              >
                Price
              </TableColumnHeaderSortable>
            ) : (
              <TableColumnHeader isNumeric w="17%">
                Price
              </TableColumnHeader>
            ) }
            <TableColumnHeader isNumeric w="16%">Volume (24 h)</TableColumnHeader>
            { hasSorting ? (
              <TableColumnHeaderSortable
                isNumeric
                w="22%"
                sortField="circulating_market_cap"
                sortValue={ sorting }
                onSortToggle={ sort }
                indicatorPosition="right"
              >
                Circulating Market Cap
              </TableColumnHeaderSortable>
            ) : (
              <TableColumnHeader isNumeric w="22%">
                Circulating Market Cap
              </TableColumnHeader>
            ) }
            { hasSorting ? (
              <TableColumnHeaderSortable
                isNumeric
                sortField="holders_count"
                sortValue={ sorting }
                onSortToggle={ sort }
                indicatorPosition="right"
              >
                Holders
              </TableColumnHeaderSortable>
            ) : (
              <TableColumnHeader isNumeric>
                Holders
              </TableColumnHeader>
            ) }
          </TableRow>
        </TableHeader>
        <TableBody>
          { items.map((item, index) => {
            const chainIds = 'chain_infos' in item ? Object.keys(item.chain_infos).join(',') : undefined;

            return (
              <TokensTableItem
                key={ item.address_hash + (isLoading ? index : '') + (chainIds ? chainIds : '') }
                token={ item }
                index={ index + offset }
                page={ page }
                isLoading={ isLoading }
                showChange={ showChange }
              />
            );
          }) }
        </TableBody>
      </TableRoot>
    </ResponsiveTableRegion>
  );
};

export default TokensTable;
