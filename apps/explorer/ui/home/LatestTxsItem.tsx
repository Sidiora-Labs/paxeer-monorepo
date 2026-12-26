import { Box, Flex, HStack, Text } from '@chakra-ui/react';
import React from 'react';

import type { PriceUpdateItem } from 'types/api/paxeerXFeed';
import type { Transaction } from 'types/api/transaction';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import { Badge } from 'toolkit/chakra/badge';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { TableCell, TableRow } from 'toolkit/chakra/table';
import { Tooltip } from 'toolkit/chakra/tooltip';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import TxEntity from 'ui/shared/entities/tx/TxEntity';
import EntityTag from 'ui/shared/EntityTags/EntityTag';
import ScanMethodChip from 'ui/shared/scan/ScanMethodChip';
import TxStatus from 'ui/shared/statusTag/TxStatus';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';
import TxFee from 'ui/shared/tx/TxFee';
import TxWatchListTags from 'ui/shared/tx/TxWatchListTags';
import NativeCoinValue from 'ui/shared/value/NativeCoinValue';
import TxAdditionalInfo from 'ui/txs/TxAdditionalInfo';
import { isPriceUpdate, priceUpdateHref, priceUpdateKind, priceUpdateMarkets } from 'ui/txs/TxPriceUpdate';
import TxType from 'ui/txs/TxType';

import HomeAge from './HomeAge';
import HomeRow from './HomeRow';
import { homePill } from './homeStyles';

type Props = {
  home?: boolean;
  tx: Transaction | PriceUpdateItem;
  isLoading?: boolean;
};

export const isPriceUpdateItem = (tx: Transaction | PriceUpdateItem): tx is PriceUpdateItem => isPriceUpdate(tx);

export const PriceUpdateWatchListTags = ({ from, isLoading }: {
  from: React.ComponentProps<typeof AddressEntity>['address'];
  isLoading?: boolean;
}) => {
  const tags = (from.watchlist_names || []).filter(Boolean);

  if (tags.length === 0) {
    return null;
  }

  return (
    <Flex columnGap={ 2 } rowGap={ 2 } flexWrap="wrap" overflow="hidden" maxW="100%">
      { tags.map((tag) => (
        <Badge key={ tag.label } loading={ isLoading } truncated maxW={{ base: 'var(--chakra-spacing-30)', lg: '100%' }} colorPalette="gray">
          { tag.display_name }
        </Badge>
      )) }
    </Flex>
  );
};

const typeStyle = { ...homePill, fontWeight: 'medium', fontSize: '10.5px', py: 0, px: 1 } as const;

const LatestTxsItem = ({ tx, isLoading, home }: Props) => {
  const priceUpdate = isPriceUpdateItem(tx);
  const evmTx = priceUpdate ? undefined : tx;
  const dataTo = evmTx?.to ? evmTx.to : evmTx?.created_contract;

  const protocolTag = evmTx?.to?.metadata?.tags?.find(tag => tag.tagType === 'protocol');

  let recipient = <Text color="text.muted">—</Text>;
  if (priceUpdate) {
    recipient = <Link data-touch-inline href={ route({ pathname: '/feed' }) } loading={ isLoading } textStyle="small" whiteSpace="nowrap">Price feed</Link>;
  } else if (dataTo) {
    recipient = <AddressEntity address={ dataTo } isLoading={ isLoading } noIcon truncation="constant" truncateName={ home }/>;
  }

  const additionalTags = (
    <>
      { tx.status !== 'ok' && (
        <TxStatus status={ tx.status } errorText={ tx.status === 'error' ? tx.result : undefined } isLoading={ isLoading } flexShrink={ 0 }/>
      ) }
      { evmTx ? <TxWatchListTags tx={ evmTx } isLoading={ isLoading }/> : <PriceUpdateWatchListTags from={ tx.from } isLoading={ isLoading }/> }
      { protocolTag && <EntityTag data={ protocolTag } isLoading={ isLoading } minW="0" noColors/> }
    </>
  );

  const primary = (
    <>
      <Flex alignItems="center" gap={ 1 } minW={ 0 }>
        <Tooltip content={ tx.hash } disabled={ !home || isLoading }>
          <Box minW={ 0 }>
            <TxEntity isLoading={ isLoading } hash={ tx.hash } href={ priceUpdate ? priceUpdateHref(tx.hash) : undefined }
              noIcon text={ home ? tx.hash.slice(0, 12) + '…' : undefined } truncation={ home ? 'none' : 'dynamic' }/>
          </Box>
        </Tooltip>
        { evmTx && <TxAdditionalInfo tx={ evmTx } isLoading={ isLoading } flexShrink={ 0 }/> }
      </Flex>
      <Flex alignItems="center" columnGap={ 1 } rowGap={ 1 } minW={ 0 } flexWrap="wrap">
        { home ? <HomeAge timestamp={ tx.timestamp } isLoading={ isLoading }/> : (
          <TimeWithTooltip timestamp={ tx.timestamp } enableIncrement={ !isLoading } timeFormat="relative"
            isLoading={ isLoading } color="text.secondary" textStyle="small" flexShrink={ 0 }/>
        ) }
        <HStack gap={ 1 } minW={ 0 } maxW="100%" flexWrap="wrap" data-label="tx-tags"
          _empty={{ display: 'none' }}>
          { priceUpdate && !home ? (
            <Box flexShrink={ 0 }><ScanMethodChip method={ priceUpdateKind } isLoading={ isLoading }/></Box>
          ) : (
            <TxType types={ priceUpdate ? [ 'price_update' ] : [ ...tx.transaction_types ] } isLoading={ isLoading } flexShrink={ 0 }
              { ...(home ? typeStyle : {}) }/>
          ) }
          { !home && additionalTags }
        </HStack>
      </Flex>
      { home && (
        <Flex gap={ 1 } flexWrap="wrap" _empty={{ display: 'none' }} css={{ '& .chakra-badge': typeStyle }}>
          { additionalTags }
        </Flex>
      ) }
    </>
  );

  const parties = (
    <>
      <Flex alignItems="center" columnGap={ 1 } minW={ 0 }>
        <Text textStyle="small" color="text.muted">From</Text>
        <AddressEntity address={ home ? { hash: tx.from.hash } : tx.from } isLoading={ isLoading }
          noIcon truncation="constant" truncateName={ home }/>
      </Flex>
      <Flex alignItems="center" columnGap={ 1 } minW={ 0 }>
        <Text textStyle="small" color="text.muted">To</Text>
        { recipient }
      </Flex>
    </>
  );

  const value = (
    <>
      { !config.UI.views.tx.hiddenFields?.value && (
        <Box whiteSpace="nowrap" { ...(home ? homePill : {}) }>
          { evmTx ? <NativeCoinValue amount={ evmTx.value } accuracy={ 5 } loading={ isLoading }/> : priceUpdateMarkets(tx) }
        </Box>
      ) }
      { !config.UI.views.tx.hiddenFields?.tx_fee && (
        <Skeleton loading={ isLoading } display="flex" justifyContent="flex-end" whiteSpace="pre" fontSize="12px" color="text.muted">
          <Text as="span">Fee </Text>
          { evmTx ? <TxFee tx={ evmTx } accuracy={ 5 } noUsd/> : '—' }
        </Skeleton>
      ) }
    </>
  );

  if (home) {
    return (
      <HomeRow transaction={ tx.hash } isLoading={ isLoading }>
        <Box gridArea="primary">{ primary }</Box>
        <Box
          gridArea="details"
          data-label="tx-parties"
          css={{
            '& [data-entity-kind="address"]': { minWidth: 0, overflowX: 'clip' },
            '& [data-entity-content]': { truncate: true },
            '@container (max-width: 300px)': {
              '& [data-entity-kind="address"]:has(> img)': { gap: '2px', px: '2px' },
            },
          }}
        >
          { parties }
        </Box>
        <Flex direction="column" gridArea="value" alignItems="flex-end" minW="max-content" data-label="tx-value">{ value }</Flex>
      </HomeRow>
    );
  }

  return (
    <TableRow data-latest-tx={ tx.hash }>
      <TableCell>{ primary }</TableCell>
      <TableCell data-label="tx-parties">{ parties }</TableCell>
      <TableCell isNumeric data-label="tx-value">{ value }</TableCell>
    </TableRow>
  );
};

export default React.memo(LatestTxsItem);
