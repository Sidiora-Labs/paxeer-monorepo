import { Flex, Text } from '@chakra-ui/react';
import React from 'react';

import type { PaxeerXIdentities } from 'types/api/paxeerX';

import { route } from 'nextjs/routes';

import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { TableBody, TableCell, TableColumnHeader, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import TableScrollArea from 'ui/blocks/TableScrollArea';
import useTablePage from 'ui/paxeerX/useTablePage';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import { EmptyState, formatScanTableCount, ScanPagination } from 'ui/shared/scan';

import AccountRowsSelect from './AccountRowsSelect';
import AccountTableCard from './AccountTableCard';
import { listIdentities } from './utils';

export interface Props {
  identities: PaxeerXIdentities;
  isLoading?: boolean;
}

const IdentityList = ({ identities, isLoading }: Props) => {
  const entries = listIdentities(identities).filter(({ kind }) => kind === 'evm' || kind === 'pax' || kind === 'did');

  const { rows, pageSize, pagination } = useTablePage(entries, isLoading);

  return (
    <AccountTableCard
      title={ formatScanTableCount({ kind: 'total', value: entries.length, itemsName: 'identities' }) }
      note="Every spelling of this account the node answers for"
      pagination={ <ScanPagination { ...pagination }/> }
      showRows={ <AccountRowsSelect { ...pageSize }/> }
    >
      { entries.length === 0 ? (
        <EmptyState description={ (
          <Text>This account has no Paxeer X identities yet.</Text>
        ) }/>
      ) : (
        <TableScrollArea label="Account identities" minTableWidth="720px">
          <TableRoot aria-label="Account identities" variant="scan" data-label="paxeer-x-identities">
            <TableHeader>
              <TableRow>
                <TableColumnHeader width="30%">Identity</TableColumnHeader>
                <TableColumnHeader width="70%">Value</TableColumnHeader>
              </TableRow>
            </TableHeader>
            <TableBody>
              { rows.map((entry) => (
                <TableRow key={ entry.kind } data-identity={ entry.kind }>
                  <TableCell verticalAlign="middle">
                    <Skeleton loading={ isLoading } fontWeight="semibold" display="inline-block">
                      { entry.label }
                    </Skeleton>
                  </TableCell>
                  <TableCell verticalAlign="middle">
                    <Flex columnGap={ 2 } alignItems="center" minW={ 0 }>
                      <Skeleton loading={ isLoading } overflow="hidden" minW={ 0 }>
                        { entry.kind === 'evm' ? (
                          <Link href={ route({ pathname: '/address/[hash]', query: { hash: entry.value } }) } wordBreak="break-all">
                            { entry.value }
                          </Link>
                        ) : (
                          <Text as="span" wordBreak="break-all" whiteSpace="normal">{ entry.value }</Text>
                        ) }
                      </Skeleton>
                      <CopyToClipboard text={ entry.value } isLoading={ isLoading }/>
                    </Flex>
                  </TableCell>
                </TableRow>
              )) }
            </TableBody>
          </TableRoot>
        </TableScrollArea>
      ) }
    </AccountTableCard>
  );
};

export default React.memo(IdentityList);
