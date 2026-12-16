import { Flex, Text } from '@chakra-ui/react';
import { useQuery } from '@tanstack/react-query';
import React from 'react';

import paxeerX from 'configs/app/features/paxeerX';
import useApiQuery from 'lib/api/useApiQuery';
import { publicClient } from 'lib/web3/client';
import { Link } from 'toolkit/chakra/link';
import { TableBody, TableCell, TableColumnHeader, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import { Tag } from 'toolkit/chakra/tag';
import TableScrollArea from 'ui/blocks/TableScrollArea';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import IconSvg from 'ui/shared/IconSvg';
import { EmptyState, Footnote, TableCard, TitleRow } from 'ui/shared/scan';

import { readChainLaunch } from './launch';
import type { ChainRecord } from './model';
import { chainListRow, parseChainsResponse, sortChains, statusLabel } from './model';

function chainRows(json: unknown) {
  return sortChains(parseChainsResponse(json));
}

function ChainRow({ chain }: { chain: ChainRecord }) {
  const launch = useQuery({
    queryKey: [ 'chainLaunch', chain.id ],
    queryFn: () => {
      if (!publicClient) throw new Error('Chain launch data is unavailable');
      return readChainLaunch(chain, publicClient);
    },
    enabled: paxeerX.isEnabled,
    retry: false,
  });
  const row = chainListRow(chain, launch.data?.tokenSymbol ?? null);

  return (
    <TableRow data-chain-id={ row.id }>
      <TableCell><Link href={ `/chains/${ row.id }` }>{ row.name }</Link></TableCell>
      <TableCell isNumeric>{ row.chain_id }</TableCell>
      <TableCell>{ row.launchSymbol || (launch.isError ? 'Unavailable' : '') }</TableCell>
      <TableCell><Text wordBreak="break-all">{ row.operator }</Text></TableCell>
      <TableCell><Tag variant="outlined">{ statusLabel(row.status) }</Tag></TableCell>
      <TableCell isNumeric>
        <Text>{ row.gas_allowance.toLocaleString() } gas</Text>
        <Text>{ row.byte_allowance.toLocaleString() } bytes</Text>
      </TableCell>
      <TableCell isNumeric>{ row.created_height }</TableCell>
    </TableRow>
  );
}

export function ChainsList() {
  const query = useApiQuery('general:paxeer_x_chains', {
    queryOptions: { select: chainRows, enabled: paxeerX.isEnabled },
  });

  return (
    <Flex direction="column" gap={ 4 }>
      <TitleRow kind="Chains" icon={ <IconSvg name="networks" boxSize={ 7 } color="accent"/> }/>
      <Flex as="nav" aria-label={ paxeerX.navigation.text } gap={ 4 } alignItems="center" flexWrap="wrap">
        <Text fontWeight="semibold">{ paxeerX.navigation.text }</Text>
        { paxeerX.navigation.items.map((item) => (
          <Link key={ item.href } href={ item.href }
            aria-current="page" display="inline-flex" alignItems="center">{ item.text }</Link>
        )) }
      </Flex>
      { query.isError && <DataFetchAlert/> }
      { query.isPending && <Text role="status">Loading chains…</Text> }
      { query.isSuccess && (
        <TableCard summary={ `${ query.data.length } chains` } note="Virtual chains, active first">
          { query.data.length === 0 ? (
            <EmptyState description="There are no virtual chains."/>
          ) : (
            <TableScrollArea label="Virtual chains" minTableWidth="960px">
              <TableRoot variant="scan" aria-label="Virtual chains">
                <TableHeader>
                  <TableRow>
                    <TableColumnHeader>Name</TableColumnHeader>
                    <TableColumnHeader isNumeric>Chain ID</TableColumnHeader>
                    <TableColumnHeader>Launch asset</TableColumnHeader>
                    <TableColumnHeader>Operator</TableColumnHeader>
                    <TableColumnHeader>Status</TableColumnHeader>
                    <TableColumnHeader isNumeric>Allowance</TableColumnHeader>
                    <TableColumnHeader isNumeric>Created height</TableColumnHeader>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  { query.data.map((chain) => <ChainRow key={ chain.id } chain={ chain }/>) }
                </TableBody>
              </TableRoot>
            </TableScrollArea>
          ) }
        </TableCard>
      ) }
      <Footnote>Virtual chains share network infrastructure and have their own operator and resource allowances.</Footnote>
    </Flex>
  );
}

export default ChainsList;
