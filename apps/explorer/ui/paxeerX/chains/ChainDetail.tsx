import { Flex, Grid, Text } from '@chakra-ui/react';
import { useQuery } from '@tanstack/react-query';
import React from 'react';

import config from 'configs/app';
import paxeerX from 'configs/app/features/paxeerX';
import useApiQuery from 'lib/api/useApiQuery';
import { publicClient } from 'lib/web3/client';
import { Button } from 'toolkit/chakra/button';
import { Link } from 'toolkit/chakra/link';
import { TableBody, TableCell, TableColumnHeader, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import { Tag } from 'toolkit/chakra/tag';
import TableScrollArea from 'ui/blocks/TableScrollArea';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import IconSvg from 'ui/shared/IconSvg';
import { DetailCard, DetailGroup, DetailRow, EmptyState, SummaryCard, SummaryItem, TableCard, TitleRow } from 'ui/shared/scan';

import type { ActivityKind, ChainEvent, ChainTransfer } from './detail';
import { addChainParams, parseActivityPage, parseChainRecord, parseSummary } from './detail';
import type { ChainLaunchView } from './launch';
import { readChainLaunch } from './launch';
import type { ChainRecord } from './model';
import { statusLabel } from './model';

function isTransfer(item: ChainTransfer | ChainEvent): item is ChainTransfer {
  return typeof item.kind === 'string';
}

function ActivityFeed({ id, kind }: { id: number; kind: ActivityKind }) {
  const resource = kind === 'transfers' ? 'general:paxeer_x_chain_transfers' : 'general:paxeer_x_chain_events';
  const selectRecent = React.useCallback((json: unknown) => {
    const page = parseActivityPage(json, kind, id);
    if (page.items.length > 20) {
      throw new Error('Recent activity exceeds the requested window');
    }
    for (let index = 1; index < page.items.length; index++) {
      if (BigInt(page.items[index - 1].id) <= BigInt(page.items[index].id)) {
        throw new Error('Recent activity must be ordered by descending row ID');
      }
    }
    return page.items;
  }, [ kind, id ]);
  const query = useApiQuery(resource, {
    pathParams: { id: String(id) },
    queryParams: { limit: 20, order: 'desc' },
    queryOptions: { select: selectRecent, enabled: paxeerX.isEnabled },
  });

  return (
    <TableCard
      summary={ kind === 'transfers' ? 'Recent transfers' : 'Recent events' }
      note="Latest 20, newest first"
    >
      { query.isPending && <Text p={ 4 } role="status">Loading { kind }…</Text> }
      { query.isError && <DataFetchAlert/> }
      { query.isSuccess && (query.data.length === 0 ? <EmptyState description={ `No ${ kind } yet.` }/> : (
        <TableScrollArea minTableWidth="800px" label={ `Recent ${ kind }` }>
          <TableRoot variant="scan" aria-label={ kind }>
            <TableHeader>
              <TableRow>
                <TableColumnHeader isNumeric>Height</TableColumnHeader>
                <TableColumnHeader>{ kind === 'transfers' ? 'Transfer' : 'Event' }</TableColumnHeader>
                <TableColumnHeader>Account</TableColumnHeader>
                <TableColumnHeader>Transaction</TableColumnHeader>
              </TableRow>
            </TableHeader>
            <TableBody>
              { query.data.map((item) => {
                const transfer = isTransfer(item) ? item : undefined;
                return (
                  <TableRow key={ item.id }>
                    <TableCell isNumeric>{ item.height_or_seq }</TableCell>
                    <TableCell>
                      { transfer ? (
                        <>
                          <Text>{ transfer.direction } · { transfer.amount } { transfer.asset }</Text>
                          <Text>{ transfer.kind }</Text>
                          { transfer.counterparty && <Text wordBreak="break-all">{ transfer.counterparty }</Text> }
                        </>
                      ) : !isTransfer(item) && <Text>{ item.name }</Text> }
                    </TableCell>
                    <TableCell><Text wordBreak="break-all">{ item.account }</Text></TableCell>
                    <TableCell><Text wordBreak="break-all">{ item.tx_id }</Text></TableCell>
                  </TableRow>
                );
              }) }
            </TableBody>
          </TableRoot>
        </TableScrollArea>
      )) }
    </TableCard>
  );
}

function ChainRecordCard({ record }: { record: ChainRecord }) {
  const [ walletState, setWalletState ] = React.useState<'idle' | 'pending' | 'added'>('idle');
  const [ walletError, setWalletError ] = React.useState<string>();
  const wallet = React.useMemo(() => {
    try {
      const rpcBase = config.chain.rpcUrls[0];
      if (!rpcBase) {
        throw new Error('The RPC URL is not configured.');
      }
      return { params: addChainParams(record, rpcBase, config.app.baseUrl), error: undefined };
    } catch (error) {
      return { params: undefined, error: error instanceof Error ? error.message : 'Invalid network configuration.' };
    }
  }, [ record ]);
  const handleAdd = React.useCallback(async() => {
    setWalletError(undefined);
    if (!window.ethereum) {
      setWalletError('Install an Ethereum-compatible wallet to add this chain.');
      return;
    }
    if (!wallet.params) {
      setWalletError(wallet.error);
      return;
    }
    setWalletState('pending');
    try {
      await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [ wallet.params ] });
      setWalletState('added');
    } catch (error) {
      setWalletState('idle');
      setWalletError(error instanceof Error ? error.message : 'The wallet could not add this chain.');
    }
  }, [ wallet ]);

  return (
    <DetailCard>
      <DetailGroup>
        <DetailRow label="Virtual chain ID">{ record.id }</DetailRow>
        <DetailRow label="Wallet chain ID">{ record.chain_id }</DetailRow>
        <DetailRow label="Status"><Tag variant="outlined">{ statusLabel(record.status) }</Tag></DetailRow>
        <DetailRow label="Operator"><Text wordBreak="break-all">{ record.operator }</Text></DetailRow>
        <DetailRow label="Created height">{ record.created_height }</DetailRow>
      </DetailGroup>
      <DetailGroup>
        <DetailRow label="Bond (base units)">{ record.bond }</DetailRow>
        <DetailRow label="Allowance">{ record.gas_allowance } gas · { record.byte_allowance } bytes</DetailRow>
        <DetailRow label="Fee share">{ record.fee_share_bps } bps</DetailRow>
        <DetailRow label="RPC URL">
          { wallet.params && (
            <Flex alignItems="center" gap={ 2 }>
              <Text wordBreak="break-all">{ wallet.params.rpcUrls[0] }</Text>
              <CopyToClipboard text={ wallet.params.rpcUrls[0] } aria-label="Copy RPC URL"/>
            </Flex>
          ) }
          { wallet.error && <Text role="alert">{ wallet.error }</Text> }
        </DetailRow>
      </DetailGroup>
      <Flex mt={ 4 } gap={ 4 } alignItems="center" flexWrap="wrap">
        <Button onClick={ handleAdd } loading={ walletState === 'pending' } disabled={ !wallet.params }>Add to wallet</Button>
        <Link href={ `${ config.app.origin }/launchpad` } external>Launch a chain</Link>
        { walletState === 'added' && <Text role="status">Chain added to wallet.</Text> }
        { walletError && <Text role="alert">{ walletError }</Text> }
      </Flex>
    </DetailCard>
  );
}

function LaunchSections({ launch }: { launch: ChainLaunchView }) {
  return (
    <>
      <SummaryCard title="Launch asset">
        <SummaryItem label="Token">
          <Link href={ `/token/${ launch.token }` } wordBreak="break-all">{ launch.tokenSymbol } · { launch.token }</Link>
        </SummaryItem>
        <SummaryItem label="Pool"><Link href={ `/address/${ launch.pool }` } wordBreak="break-all">{ launch.pool }</Link></SummaryItem>
        <SummaryItem label="Fee right">#{ launch.feeRightId.toString() }</SummaryItem>
        <SummaryItem label="Home chain">{ launch.homeChainId.toString() }</SummaryItem>
      </SummaryCard>
      <SummaryCard title="Revenue epochs">
        { launch.lastEpoch ? (
          <>
            <SummaryItem label="Last epoch">{ launch.lastEpoch.number.toString() }</SummaryItem>
            <SummaryItem label="Epoch amount">{ launch.lastEpoch.amountPax } PAX</SummaryItem>
            <SummaryItem label="Snapshot block">{ launch.lastEpoch.snapshotBlock.toString() }</SummaryItem>
          </>
        ) : <Text>No revenue epochs yet.</Text> }
      </SummaryCard>
    </>
  );
}

export function ChainDetail({ id }: { id: number }) {
  const selectRecord = React.useCallback((json: unknown) => parseChainRecord(json, id), [ id ]);
  const selectSummary = React.useCallback((json: unknown) => parseSummary(json, id), [ id ]);
  const record = useApiQuery('general:paxeer_x_chain', {
    pathParams: { id: String(id) },
    queryOptions: { select: selectRecord, enabled: paxeerX.isEnabled },
  });
  const summary = useApiQuery('general:paxeer_x_chain_summary', {
    pathParams: { id: String(id) },
    queryOptions: { select: selectSummary, enabled: paxeerX.isEnabled && record.isSuccess },
  });
  const launch = useQuery({
    queryKey: [ 'chainLaunch', id ],
    queryFn: () => {
      if (!publicClient || !record.data) throw new Error('Chain launch data is unavailable');
      return readChainLaunch(record.data, publicClient);
    },
    enabled: paxeerX.isEnabled && record.isSuccess,
    retry: false,
  });

  return (
    <>
      <TitleRow kind={ record.data?.name || `Chain ${ id }` } icon={ <IconSvg name="networks" boxSize={ 7 } color="accent"/> }/>
      <Link my={ 4 } href="/chains" display="inline-flex" alignItems="center">All chains</Link>
      { record.isPending && <Text role="status">Loading chain…</Text> }
      { record.isError && (record.error.status === 404 ? <Text role="alert">Unknown virtual chain.</Text> : <DataFetchAlert/>) }
      { record.isSuccess && (
        <Flex direction="column" gap={ 6 }>
          <ChainRecordCard key={ id } record={ record.data }/>
          <Grid templateColumns={{ base: 'minmax(0, 1fr)', lg: launch.data ? 'repeat(3, minmax(0, 1fr))' : '1fr' }} gap={ 3 }>
            <SummaryCard title="Summary">
              { summary.isPending && <Text role="status">Loading summary…</Text> }
              { summary.isError && <DataFetchAlert/> }
              { summary.isSuccess && (
                <>
                  <SummaryItem label="Transactions">{ summary.data.tx_count.toLocaleString() }</SummaryItem>
                  <SummaryItem label="Gas used">{ summary.data.gas_used.toLocaleString() }</SummaryItem>
                  <SummaryItem label="Last height">{ summary.data.last_height }</SummaryItem>
                </>
              ) }
            </SummaryCard>
            { launch.isPending && <Text role="status">Loading launch asset…</Text> }
            { launch.isError && <DataFetchAlert/> }
            { launch.isSuccess && launch.data && <LaunchSections launch={ launch.data }/> }
          </Grid>
          <Text fontSize="lg" fontWeight="semibold">Chain activity</Text>
          <ActivityFeed key={ `${ id }:transfers` } id={ id } kind="transfers"/>
          <ActivityFeed key={ `${ id }:events` } id={ id } kind="events"/>
        </Flex>
      ) }
    </>
  );
}

export default ChainDetail;
