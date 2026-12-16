import { Text } from '@chakra-ui/react';
import React from 'react';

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

import type { LiveMarket } from './applyPriceUpdates';
import PriceChange from './PriceChange';
import PriceValue from './PriceValue';

interface Props {
  items: Array<LiveMarket>;
  top?: number;
  isLoading?: boolean;
}

const dash = <Text color="text.secondary">—</Text>;

// A row is keyed by the submission it shows, so a market that takes a new price mounts its row again
// and fades it in the way the live block and transaction lists do.
const rowId = (market: LiveMarket) => `${ market.market_id }:${ market.latest?.update_hash ?? '' }`;

const PaxeerXFeedMarketsTable = ({ items, top = 0, isLoading }: Props) => {
  const initialList = useInitialList({ data: items, idFn: rowId, enabled: !isLoading });

  return (
    <TableScrollArea label="Markets" minTableWidth="1180px">
      <TableRoot aria-label="Markets" variant="scan" minW="1180px"
        css={{ '&&': { tableLayout: 'fixed' }, fontVariantNumeric: 'tabular-nums', '& td': { overflowWrap: 'anywhere' } }}
        data-label="paxeer-x-feed-markets">
        <TableHeaderSticky top={ top }>
          <TableRow>
            <TableColumnHeader width="13%">Market</TableColumnHeader>
            <TableColumnHeader width="12%" isNumeric>Index price</TableColumnHeader>
            <TableColumnHeader width="12%" isNumeric>Mark price</TableColumnHeader>
            <TableColumnHeader width="10%" isNumeric>Change</TableColumnHeader>
            <TableColumnHeader width="12%" isNumeric>Updates (live)</TableColumnHeader>
            <TableColumnHeader width="12%">Source time</TableColumnHeader>
            <TableColumnHeader width="19%">Last update<TimeFormatToggle/></TableColumnHeader>
            <TableColumnHeader width="10%" isNumeric>Block</TableColumnHeader>
          </TableRow>
        </TableHeaderSticky>
        <TableBody>
          { items.map((market, index) => {
            const { latest } = market;

            return (
              <TableRow
                key={ rowId(market) + (isLoading ? `-${ index }` : '') }
                data-market={ market.market_id }
                animation={ isLoading ? undefined : initialList.getAnimationProp(market) }
              >
                <TableCell verticalAlign="middle">
                  <Skeleton loading={ isLoading } fontWeight="semibold">
                    <Link href={ route({ pathname: '/feed/market/[id]', query: { id: String(market.market_id) } }) }>
                      { market.symbol }
                    </Link>
                  </Skeleton>
                  { market.symbol.toLowerCase() !== market.chainflow_symbol.toLowerCase() && (
                    <Skeleton loading={ isLoading } color="text.secondary" textStyle="text.xs">{ market.chainflow_symbol }</Skeleton>
                  ) }
                </TableCell>
                <TableCell verticalAlign="middle" isNumeric>
                  { latest ? <PriceValue value={ latest.index_price } isLoading={ isLoading }/> : dash }
                </TableCell>
                <TableCell verticalAlign="middle" isNumeric>
                  { latest ? <PriceValue value={ latest.mark_price } isLoading={ isLoading }/> : dash }
                </TableCell>
                <TableCell verticalAlign="middle" isNumeric>
                  { latest ? <PriceChange current={ latest.index_price } previous={ market.previousPrice }/> : dash }
                </TableCell>
                <TableCell verticalAlign="middle" isNumeric>{ latest ? market.updatesSeen ?? 0 : dash }</TableCell>
                <TableCell verticalAlign="middle" color="text.secondary">
                  { latest ? <TimeWithTooltip timestamp={ latest.source_timestamp_ms } isLoading={ isLoading } enableIncrement/> : dash }
                </TableCell>
                <TableCell verticalAlign="middle">
                  { latest ? (
                    <Skeleton loading={ isLoading } lineHeight="20px">
                      <TimeWithTooltip timestamp={ latest.timestamp } enableIncrement display="block"/>
                      <Link href={ route({ pathname: '/feed/update/[hash]', query: { hash: latest.update_hash } }) }>
                        <HashStringShorten hash={ latest.update_hash } type="short"/>
                      </Link>
                      <CopyToClipboard text={ latest.update_hash } isLoading={ isLoading } ml={ 1 }/>
                    </Skeleton>
                  ) : dash }
                </TableCell>
                <TableCell verticalAlign="middle" isNumeric>
                  { latest ? (
                    <BlockEntity justifyContent="flex-end" number={ latest.block_number } isLoading={ isLoading } truncation="none" noIcon/>
                  ) : dash }
                </TableCell>
              </TableRow>
            );
          }) }
        </TableBody>
      </TableRoot>
    </TableScrollArea>
  );
};

export default PaxeerXFeedMarketsTable;
