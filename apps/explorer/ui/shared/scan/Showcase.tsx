// Component harness fixture. All figures are local examples and entity IDs come from the transaction mock.
import { Box, Card, Flex, Grid } from '@chakra-ui/react';
import React from 'react';

import { base as transaction } from 'mocks/txs/tx';
import { Button } from 'toolkit/chakra/button';
import { IconButton } from 'toolkit/chakra/icon-button';
import { Input } from 'toolkit/chakra/input';
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from 'toolkit/chakra/menu';
import { Provider } from 'toolkit/chakra/provider';
import { TableBody, TableCell, TableColumnHeader, TableColumnHeaderSortable, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import { TabsList, TabsRoot, TabsTrigger } from 'toolkit/chakra/tabs';
import { Tag } from 'toolkit/chakra/tag';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import IconSvg from 'ui/shared/IconSvg';

import {
  AddressCell, AmountPill, ChipsRow, DetailCard, DetailGroup, DetailRow, DirectionChip, EmptyState, ExpandCard,
  Footnote, HashCell, ScanPreviewButton, StatCard, StatusPill, SummaryCard, SummaryItem, TableCard, TitleRow,
} from './index';

const address = transaction.from.hash;
const recipient = transaction.to?.hash ?? address;
const tabs = [ 'Transactions', 'Internal transactions', 'Token transfers', 'Balances', 'Paxeer X' ];

export default function Showcase({ mode }: { mode: 'light' | 'dark' }) {
  const [ page, setPage ] = React.useState(1);
  const [ size, setSize ] = React.useState(25);
  const [ asc, setAsc ] = React.useState(false);
  const [ watched, setWatched ] = React.useState(false);
  const pageCount = 10000 / size;
  const pagination = {
    page, pageCount, hasPages: true, canGoBackwards: page > 1, hasNextPage: page < pageCount,
    isVisible: true, isLoading: false, resetPage: () => setPage(1), onLastPageClick: () => setPage(pageCount),
    onNextPageClick: () => setPage(page + 1), onPrevPageClick: () => setPage(page - 1),
  };
  const toggleWatch = React.useCallback(() => setWatched(value => !value), []);
  const toggleSort = React.useCallback(() => setAsc(value => !value), []);
  const actions = (
    <Button variant="scan_control" size="sm" onClick={ toggleWatch }>
      <IconSvg name={ watched ? 'star_filled' : 'star_outline' } boxSize={ 4 }/>
      { watched ? 'Watching' : 'Watch' }
    </Button>
  );

  return (
    <Provider forcedTheme={ mode }>
      <Flex as="main" direction="column" maxW="1360px" mx="auto" px={{ base: 4, xl: 0 }} pb={ 8 } gap={ 4 }>
        <TitleRow
          kind="Address"
          icon={ <IconSvg name="wallet" boxSize={ 7 } color="accent"/> }
          subject={ address }
          actions={ <CopyToClipboard text={ address }/> }
        />
        <ChipsRow actions={ actions }>
          <Tag variant="outlined">Account</Tag>
          <Tag colorPalette="blue">Paxeer X</Tag>
        </ChipsRow>
        <Grid templateColumns={{ base: '1fr', lg: 'repeat(3, minmax(0, 1fr))' }} gap={ 3 }>
          <SummaryCard title="Overview">
            <SummaryItem label="PAX balance">125 PAX</SummaryItem>
            <SummaryItem label="Value">$305.00</SummaryItem>
          </SummaryCard>
          <SummaryCard title="More Info">
            <SummaryItem label="First transaction">26 days ago</SummaryItem>
            <SummaryItem label="Funded by"><AddressCell address={{ hash: recipient }}/></SummaryItem>
          </SummaryCard>
          <SummaryCard title="Paxeer X">
            <SummaryItem label="Latest block">52,654,660</SummaryItem>
            <SummaryItem label="Last transaction"><HashCell hash={ transaction.hash }/></SummaryItem>
          </SummaryCard>
        </Grid>
        <Grid templateColumns={{ base: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }} gap={ 3 }>
          <StatCard label="Transactions" value="676,140"/>
          <StatCard label="Pending" value="12"/>
          <StatCard label="Fees (24h)" value="0.72 PAX"/>
          <StatCard label="Transfers" value="1,254"/>
        </Grid>
        <TabsRoot defaultValue={ tabs[0] } mt={ 4 } mb="-4px">
          <TabsList>{ tabs.map(name => <TabsTrigger key={ name } value={ name }>{ name }</TabsTrigger>) }</TabsList>
        </TabsRoot>
        <TableCard
          summary="A total of 676,140 transactions found"
          note="Showing the latest 10,000 transactions"
          actions={ <Button variant="scan_control" size="xs"><IconSvg name="filter" boxSize={ 4 }/>Advanced filter</Button> }
          pagination={ pagination }
          pageSize={{ value: size, onValueChange: (value) => {
            setSize(value); setPage(1);
          } }}
        >
          <TableRoot minW="1120px" tableLayout="auto">
            <TableHeader>
              <TableRow>
                <TableColumnHeader w="60px" aria-label="Preview"/>
                <TableColumnHeader>Txn Hash</TableColumnHeader>
                <TableColumnHeader>Method</TableColumnHeader>
                <TableColumnHeaderSortable sortField="age" sortValue={ asc ? 'age-asc' : 'age-desc' } onSortToggle={ toggleSort }>
                  Age
                </TableColumnHeaderSortable>
                <TableColumnHeader>From</TableColumnHeader>
                <TableColumnHeader aria-label="Direction"/>
                <TableColumnHeader>To</TableColumnHeader>
                <TableColumnHeader isNumeric>Amount</TableColumnHeader>
              </TableRow>
            </TableHeader>
            <TableBody>
              { ([ 'incoming', 'outgoing', 'neutral' ] as const).map((direction, i) => (
                <TableRow key={ direction }>
                  <TableCell><ScanPreviewButton>Transaction details</ScanPreviewButton></TableCell>
                  <TableCell><HashCell hash={ transaction.hash }/></TableCell>
                  <TableCell><Tag variant="outlined">Transfer</Tag></TableCell>
                  <TableCell>{ [ '1 min', '2 mins', '3 mins' ][asc ? 2 - i : i] } ago</TableCell>
                  <TableCell><AddressCell address={{ hash: direction === 'incoming' ? recipient : address }}/></TableCell>
                  <TableCell><DirectionChip direction={ direction }/></TableCell>
                  <TableCell><AddressCell address={{ hash: direction === 'incoming' ? address : recipient }}/></TableCell>
                  <TableCell isNumeric><AmountPill>{ i + 1 } PAX</AmountPill></TableCell>
                </TableRow>
              )) }
            </TableBody>
          </TableRoot>
        </TableCard>
        <Footnote>Transactions record activity on the Paxeer X Network.</Footnote>
        <TitleRow kind="Transaction Details" icon={ <IconSvg name="transactions" boxSize={ 6 }/> }
          subject={ transaction.hash } onPrevious={ pagination.onPrevPageClick } onNext={ pagination.onNextPageClick }
        />
        <DetailCard>
          <DetailGroup>
            <DetailRow label="Transaction Hash" help="Unique identifier of the transaction"><HashCell hash={ transaction.hash }/></DetailRow>
            <DetailRow label="Status" help="Execution result"><StatusPill status="success"/></DetailRow>
          </DetailGroup>
          <DetailGroup>
            <DetailRow label="From" help="Sending account"><AddressCell address={{ hash: address }}/></DetailRow>
            <DetailRow label="To" help="Receiving account"><AddressCell address={{ hash: recipient }}/></DetailRow>
            <DetailRow label="Internal transaction" help="Nested call result"><StatusPill status="failure"/></DetailRow>
          </DetailGroup>
        </DetailCard>
        <ExpandCard><DetailGroup><DetailRow label="Nonce">{ transaction.nonce }</DetailRow></DetailGroup></ExpandCard>
        <Flex gap={ 2 }>
          <Input placeholder="Search by address" aria-label="Search by address" maxW="540px"/>
          <MenuRoot variant="navigation">
            <MenuTrigger asChild>
              <IconButton variant="scan_control" size="md" aria-label="Settings"><IconSvg name="gear"/></IconButton>
            </MenuTrigger>
            <MenuContent><MenuItem value="settings">Settings</MenuItem></MenuContent>
          </MenuRoot>
        </Flex>
        <Card.Root>
          <Box><EmptyState description="Try another address or clear your filters."/></Box>
        </Card.Root>
      </Flex>
    </Provider>
  );
}
