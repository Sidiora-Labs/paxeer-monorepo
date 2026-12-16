import React from 'react';

import type { MarketUpdate } from 'types/api/paxeerXFeed';

import { route } from 'nextjs/routes';

import useInitialList from 'lib/hooks/useInitialList';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { TableBody, TableCell, TableColumnHeader, TableHeaderSticky, TableRoot, TableRow } from 'toolkit/chakra/table';
import TableScrollArea from 'ui/blocks/TableScrollArea';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import HashStringShorten from 'ui/shared/HashStringShorten';
import TimeFormatToggle from 'ui/shared/time/TimeFormatToggle';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';

import PriceChange from './PriceChange';
import PriceValue from './PriceValue';

interface Props {
  items: Array<MarketUpdate>;
  top?: number;
  isLoading?: boolean;
}

// Rows come newest first, so each row's change is measured against the row below it; the oldest
// row of a page has nothing below it on that page and shows a dash.
const updateId = (item: MarketUpdate) => item.update_hash;

const PaxeerXFeedMarketUpdatesTable = ({ items, top = 0, isLoading }: Props) => {
  const initialList = useInitialList({ data: items, idFn: updateId, enabled: !isLoading });

  return (
    <TableScrollArea label="Market updates" minTableWidth="calc(var(--chakra-spacing-200) + var(--chakra-spacing-20) + var(--chakra-spacing-5))">
      <TableRoot aria-label="Market updates" variant="scan" minW="max-content" data-label="paxeer-x-feed-market-updates">
        <TableHeaderSticky top={ top }>
          <TableRow>
            <TableColumnHeader width="22%">Update</TableColumnHeader>
            <TableColumnHeader width="12%" isNumeric>Block</TableColumnHeader>
            <TableColumnHeader width="12%">Age<TimeFormatToggle/></TableColumnHeader>
            <TableColumnHeader width="17%" isNumeric>Index price</TableColumnHeader>
            <TableColumnHeader width="12%" isNumeric>Change</TableColumnHeader>
            <TableColumnHeader width="17%" isNumeric>Mark price</TableColumnHeader>
            <TableColumnHeader width="8%" isNumeric>Sequence</TableColumnHeader>
          </TableRow>
        </TableHeaderSticky>
        <TableBody>
          { items.map((item, index) => {
            return (
              <TableRow
                key={ item.update_hash + (isLoading ? `-${ index }` : '') }
                data-update={ item.update_hash }
                animation={ isLoading ? undefined : initialList.getAnimationProp(item) }
              >
                <TableCell verticalAlign="middle">
                  <Skeleton loading={ isLoading } fontWeight="semibold" display="inline-flex" alignItems="center" whiteSpace="nowrap">
                    <Link href={ route({ pathname: '/feed/update/[hash]', query: { hash: item.update_hash } }) }>
                      <HashStringShorten hash={ item.update_hash } maxSymbols={ 12 }/>
                    </Link>
                    <CopyToClipboard text={ item.update_hash } isLoading={ isLoading } ml={ 1 }/>
                  </Skeleton>
                </TableCell>
                <TableCell verticalAlign="middle" isNumeric>
                  <BlockEntity justifyContent="flex-end" number={ item.block_number } isLoading={ isLoading } truncation="none" noIcon/>
                </TableCell>
                <TableCell verticalAlign="middle" color="text.secondary">
                  <TimeWithTooltip timestamp={ item.timestamp } isLoading={ isLoading } enableIncrement/>
                </TableCell>
                <TableCell verticalAlign="middle" isNumeric>
                  <PriceValue value={ item.index_price } isLoading={ isLoading }/>
                </TableCell>
                <TableCell verticalAlign="middle" isNumeric data-change>
                  <PriceChange current={ item.index_price } previous={ items[index + 1]?.index_price }/>
                </TableCell>
                <TableCell verticalAlign="middle" isNumeric>
                  <PriceValue value={ item.mark_price } isLoading={ isLoading }/>
                </TableCell>
                <TableCell verticalAlign="middle" isNumeric>
                  <Skeleton loading={ isLoading }>{ item.sequence }</Skeleton>
                </TableCell>
              </TableRow>
            );
          }) }
        </TableBody>
      </TableRoot>
    </TableScrollArea>
  );
};

export default PaxeerXFeedMarketUpdatesTable;
