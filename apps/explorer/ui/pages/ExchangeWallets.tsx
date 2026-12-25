import { Box, Flex, HStack, Stack, Text } from '@chakra-ui/react';
import BigNumber from 'bignumber.js';
import React from 'react';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import { ADDRESS_REGISTRY, type AddressRegistryEntry } from 'lib/address/registry';
import useApiQuery from 'lib/api/useApiQuery';
import dayjs from 'lib/date/dayjs';
import { currencyUnits } from 'lib/units';
import { Image } from 'toolkit/chakra/image';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { TableBody, TableCell, TableColumnHeader, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import IconSvg from 'ui/shared/IconSvg';
import ListItemMobile from 'ui/shared/ListItemMobile/ListItemMobile';
import { EmptyState, Footnote, TableCard, TitleRow } from 'ui/shared/scan';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';
import SimpleValue from 'ui/shared/value/SimpleValue';

const EMPTY_VALUE = '—';

function shortenAddress(address: string) {
  return `${ address.slice(0, 8) }…${ address.slice(-6) }`;
}

function getBalance(value: string | null | undefined) {
  return value == null ? undefined : BigNumber(value).div(10 ** config.chain.currency.decimals).dp(8);
}

function capitalizeRole(role: string) {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function formatTokenCount(value: number | null | undefined) {
  if (value == null) return EMPTY_VALUE;
  return value === 51 ? '50+' : value.toLocaleString();
}

export function getLatestActivity(
  transactions: Array<{ timestamp: string | null; hash: string }> | undefined,
  transfers: Array<{ timestamp: string; transaction_hash: string | null }> | undefined,
) {
  const activity = [
    ...(transactions || [])
      .filter(item => item.timestamp)
      .map(item => ({ timestamp: item.timestamp as string, hash: item.hash })),
    ...(transfers || [])
      .filter(item => item.timestamp && item.transaction_hash)
      .map(item => ({ timestamp: item.timestamp, hash: item.transaction_hash as string })),
  ];
  return activity.sort((a, b) => dayjs(b.timestamp).valueOf() - dayjs(a.timestamp).valueOf())[0];
}

const LoadingValue = ({ width = '80px' }: { width?: string }) => (
  <Skeleton loading display="inline-block" w={ width } h="20px"/>
);

interface WalletRowProps {
  entry: AddressRegistryEntry;
  view?: 'table' | 'mobile';
}

export function ExchangeWalletRow({ entry, view = 'table' }: WalletRowProps) {
  const addressQuery = useApiQuery('general:address', { pathParams: { hash: entry.address } });
  const countersQuery = useApiQuery('general:address_tabs_counters', { pathParams: { hash: entry.address } });
  const transactionsQuery = useApiQuery('general:address_txs', { pathParams: { hash: entry.address } });
  const transfersQuery = useApiQuery('general:address_token_transfers', { pathParams: { hash: entry.address } });
  const latestActivity = getLatestActivity(transactionsQuery.data?.items, transfersQuery.data?.items);
  const activityIsLoading = transactionsQuery.isPending || transfersQuery.isPending;
  const activityIsFailed = transactionsQuery.isError || transfersQuery.isError;
  const balance = addressQuery.isSuccess ? getBalance(addressQuery.data.coin_balance) : undefined;
  let balanceContent: React.ReactNode = EMPTY_VALUE;
  if (addressQuery.isPending) balanceContent = <LoadingValue width="90px"/>;
  else if (!addressQuery.isError && balance) balanceContent = <SimpleValue value={ balance } accuracy={ 0 } textStyle="number"/>;
  let tokensContent: React.ReactNode = EMPTY_VALUE;
  if (countersQuery.isPending) tokensContent = <LoadingValue width="42px"/>;
  else if (!countersQuery.isError) tokensContent = formatTokenCount(countersQuery.data?.token_balances_count);
  let activityContent: React.ReactNode = EMPTY_VALUE;
  if (activityIsLoading) activityContent = <LoadingValue width="78px"/>;
  else if (!activityIsFailed && latestActivity) {
    activityContent = (
      <Link href={ route({ pathname: '/tx/[hash]', query: { hash: latestActivity.hash } }) }>
        <TimeWithTooltip timestamp={ latestActivity.timestamp }/>
      </Link>
    );
  }
  const addressContent = (
    <Flex alignItems="center" gap={ 1 } minW={ 0 }>
      <Link
        href={ route({ pathname: '/address/[hash]', query: { hash: entry.address } }) }
        title={ entry.address }
        truncate
      >
        { shortenAddress(entry.address) }
      </Link>
      <CopyToClipboard text={ entry.address } noTooltip/>
    </Flex>
  );
  const walletHeading = (
    <Flex alignItems="center" gap={ 2 } minW={ 0 }>
      <Image src={ entry.logo.mark } alt={ `${ entry.entity } logo` } boxSize="24px" flexShrink={ 0 }/>
      <Text fontWeight={ 600 } truncate>{ entry.entity }</Text>
    </Flex>
  );
  const renderField = (label: string, value: React.ReactNode, width?: string) => (
    <HStack gap={ 3 } justifyContent="space-between" w="100%" alignItems="center">
      <Text color="text.muted" fontWeight="medium" flexShrink={ 0 }>{ label }</Text>
      <Box textAlign="right" minW={ 0 }>{ value || <LoadingValue width={ width }/> }</Box>
    </HStack>
  );

  if (view === 'mobile') {
    return (
      <ListItemMobile>
        { walletHeading }
        { renderField('Wallet', <Text textAlign="right" truncate>{ entry.name }</Text>) }
        { renderField('Role', capitalizeRole(entry.role)) }
        { renderField('Address', addressContent) }
        { renderField(`Balance ${ currencyUnits.ether }`, balanceContent, '90px') }
        { renderField('Tokens held', tokensContent, '42px') }
        { renderField('Last activity', activityContent, '78px') }
      </ListItemMobile>
    );
  }

  return (
    <TableRow>
      <TableCell>{ walletHeading }</TableCell>
      <TableCell>
        <Stack gap={ 0 } minW={ 0 }>
          <Text truncate>{ entry.name }</Text>
          <Text color="text.secondary" fontSize="sm" truncate>{ capitalizeRole(entry.role) }</Text>
        </Stack>
      </TableCell>
      <TableCell>{ addressContent }</TableCell>
      <TableCell isNumeric>{ balanceContent }</TableCell>
      <TableCell isNumeric>{ tokensContent }</TableCell>
      <TableCell>{ activityContent }</TableCell>
    </TableRow>
  );
}

const ExchangeWallets = () => {
  const entries = ADDRESS_REGISTRY.filter(entry => entry.kind === 'exchange');

  return (
    <Stack gap={ 4 } minW={ 0 }>
      <TitleRow kind="Exchange wallets" icon={ <IconSvg name="profile" boxSize={ 6 }/> }/>
      <Text color="text.secondary">Wallets that exchanges use on Paxeer X Network.</Text>
      <TableCard summary={ `A total of ${ entries.length } ${ entries.length === 1 ? 'wallet' : 'wallets' } found` }>
        { entries.length ? (
          <>
            <Box hideBelow="lg">
              <TableRoot variant="scan" tableLayout="fixed" w="100%" aria-label="Exchange wallets">
                <TableHeader>
                  <TableRow>
                    <TableColumnHeader width="18%">Exchange</TableColumnHeader>
                    <TableColumnHeader width="22%">Wallet</TableColumnHeader>
                    <TableColumnHeader width="24%">Address</TableColumnHeader>
                    <TableColumnHeader width="14%" isNumeric>{ `Balance ${ currencyUnits.ether }` }</TableColumnHeader>
                    <TableColumnHeader width="10%" isNumeric>Tokens held</TableColumnHeader>
                    <TableColumnHeader width="12%">Last activity</TableColumnHeader>
                  </TableRow>
                </TableHeader>
                <TableBody>{ entries.map(entry => <ExchangeWalletRow key={ entry.address } entry={ entry } view="table"/>) }</TableBody>
              </TableRoot>
            </Box>
            <Box hideFrom="lg">
              { entries.map(entry => <ExchangeWalletRow key={ `${ entry.address }-mobile` } entry={ entry } view="mobile"/>) }
            </Box>
          </>
        ) : <EmptyState description="There are no exchange wallets."/> }
      </TableCard>
      <Footnote>Names are given by Paxeer Network and do not imply endorsement. Last activity is the newest transaction or token transfer.</Footnote>
    </Stack>
  );
};

export default ExchangeWallets;
