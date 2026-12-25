import { Box, Stack } from '@chakra-ui/react';
import React from 'react';

import type { SearchResultItem } from 'types/client/search';
import type { PaginationParams } from 'ui/shared/pagination/types';

import { getRegistryEntry } from 'lib/address/registry';
import { useSettingsContext } from 'lib/contexts/settings';
import { TableBody, TableColumnHeader, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import useTablePage from 'ui/addresses/useTablePage';
import type { ScanPaginationProps, ScanShowRowsProps } from 'ui/shared/scan';
import { ScanSectionTabs, TableCard } from 'ui/shared/scan';
import type { Category, SearchResultAppItem } from 'ui/shared/search/utils';
import { getItemCategory, searchItemTitles } from 'ui/shared/search/utils';
import TimeFormatToggle from 'ui/shared/time/TimeFormatToggle';

import SearchResultTableItem from './SearchResultTableItem';

type Result = SearchResultItem | SearchResultAppItem;

interface Props {
  items: Array<Result>;
  searchTerm: string;
  pagination: PaginationParams;
  isLoading: boolean;
}

const columns: Record<Category, Array<string>> = {
  address: [ 'Addresses', 'Address', 'Name', 'Name tag' ],
  token: [ 'Tokens', 'Token', 'Address', 'Price' ],
  nft: [ 'NFTs', 'Token', 'Address', 'Items' ],
  confidential_token: [ 'Confidential tokens', 'Token', 'Address', 'Items' ],
  public_tag: [ 'Labels', 'Label', 'Address' ],
  transaction: [ 'Transactions', 'Txn Hash', 'Age' ],
  block: [ 'Blocks', 'Block', 'Block Hash', 'Age' ],
  app: [ 'Apps', 'App', 'Description' ],
  domain: [ 'Names', 'Name', 'Address', 'Details' ],
  cluster: [ 'Clusters', 'Cluster', 'Address' ],
  blob: [ 'Blobs', 'Blob Hash' ],
  user_operation: [ 'User operations', 'User Operation Hash', 'Age' ],
  tac_operation: [ 'Operations', 'Operation', 'Age' ],
  zetaChainCCTX: [ 'CCTXs', 'CCTX Hash', 'Age' ],
};

export function groupResults(items: Array<Result>) {
  const groups = new Map<Category, Array<Result>>();
  for (const item of items) {
    const kind = getItemCategory(item);
    if (kind) {
      const group = groups.get(kind) ?? [];
      group.push(item);
      groups.set(kind, group);
    }
  }
  return groups;
}

interface CardProps extends Props {
  kind: Category;
  total: number;
  pager: ScanPaginationProps;
  pageSize: ScanShowRowsProps;
}

function ResultCard({ items, searchTerm, pagination, isLoading, kind, total, pager, pageSize }: CardProps) {
  const settings = useSettingsContext();
  const [ title, ...headers ] = columns[kind];
  const hasRegistryAddress = kind === 'address' && items.some(item =>
    'address_hash' in item && Boolean(item.address_hash && getRegistryEntry(item.address_hash)),
  );
  const addressWidth = hasRegistryAddress ? '305px' : { base: '170px', md: '245px' };
  const firstWidth = kind === 'transaction' ? '340px' : addressWidth;
  const paged = pagination.hasNextPage || pagination.page > 1;
  const summary = paged ? 'Found 50+ matching results' : `Found ${ total } matching result${ total === 1 ? '' : 's' }`;

  return (
    <TableCard
      summary={ isLoading ? 'Loading results…' : summary }
      note={ (paged || total > pageSize.value) && 'Counts by kind are for this page.' }
      pagination={ pager }
      pageSize={ pageSize }
    >
      <TableRoot variant="scan" minW="800px" aria-label={ title }>
        <TableHeader>
          <TableRow>
            { kind === 'transaction' && <TableColumnHeader w="60px" aria-label="Preview"/> }
            { headers.map((label, index) => (
              <TableColumnHeader key={ label } w={ index === 0 ? firstWidth : undefined } isNumeric={ [ 'Age', 'Price', 'Items', 'Name tag' ].includes(label) }>
                { label === 'Age' ? <>{ settings?.timeFormat === 'absolute' ? 'Date' : 'Age' }<TimeFormatToggle/></> : label }
              </TableColumnHeader>
            )) }
            <TableColumnHeader w="155px">Category</TableColumnHeader>
          </TableRow>
        </TableHeader>
        <TableBody>
          { items.map((item, index) => (
            <SearchResultTableItem
              key={ index }
              data={ item }
              searchTerm={ searchTerm }
              isLoading={ isLoading }
              addressFormat={ settings?.addressFormat }
            />
          )) }
        </TableBody>
      </TableRoot>
    </TableCard>
  );
}

export default function SearchResultsTable(props: Props) {
  const { items, pageSize, pagination: pager } = useTablePage(props.items, props.pagination, 'results');
  const groups = groupResults(items);
  const [ selected, setSelected ] = React.useState<string>();
  const kinds = Array.from(groups.keys());
  const kind = kinds.find((key) => key === selected) ?? kinds[0];
  if (!kind) {
    return null;
  }

  return (
    <Stack gap={ 3 } minW={ 0 }>
      { !props.isLoading && (
        <Box mt={ 4 } css={{ '& [data-tab]': { flexShrink: 0 } }}>
          <ScanSectionTabs
            items={ kinds.map((id) => ({
              id,
              title: id === 'app' && searchItemTitles.app.itemTitle ? `${ searchItemTitles.app.itemTitle }s` : columns[id][0],
              count: groups.get(id)?.length,
            })) }
            value={ kind }
            onValueChange={ setSelected }
          />
        </Box>
      ) }
      <ResultCard
        key={ kind }
        { ...props }
        items={ groups.get(kind) ?? [] }
        total={ props.items.length }
        kind={ kind }
        pager={ pager }
        pageSize={ pageSize }
      />
    </Stack>
  );
}
