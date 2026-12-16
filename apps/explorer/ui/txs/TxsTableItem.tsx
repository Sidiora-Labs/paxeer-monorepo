import { Flex, VStack } from '@chakra-ui/react';
import React from 'react';

import type { NovesDescribeTxsResponse } from 'types/api/noves';
import type { ClusterChainConfig } from 'types/multichain';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import { Link } from 'toolkit/chakra/link';
import { TableCell, TableRow } from 'toolkit/chakra/table';
import AddressFromTo from 'ui/shared/address/AddressFromTo';
import BlockPendingUpdateHint from 'ui/shared/block/BlockPendingUpdateHint';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import EntityTag from 'ui/shared/EntityTags/EntityTag';
import ChainIcon from 'ui/shared/externalChains/ChainIcon';
import { AddressCell, DirectionChip, HashCell, ScanMethodChip, ScanPreviewButton } from 'ui/shared/scan';
import StatusTag from 'ui/shared/statusTag/StatusTag';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';
import TxFee from 'ui/shared/tx/TxFee';
import TxWatchListTags from 'ui/shared/tx/TxWatchListTags';
import NativeCoinValue from 'ui/shared/value/NativeCoinValue';
import TxAdditionalInfo from 'ui/txs/TxAdditionalInfo';

import TxAdditionalInfoContent from './TxAdditionalInfoContent';
import type { TransactionFeedItem } from './TxPriceUpdate';
import { isPriceUpdate, PriceUpdateFromTo, priceUpdateHref, priceUpdateMethod } from './TxPriceUpdate';
import TxTranslationType from './TxTranslationType';
import TxType from './TxType';

const SELECTOR_LENGTH = 10;

type Props = {
  tx: TransactionFeedItem;
  showBlockInfo: boolean;
  currentAddress?: string;
  enableTimeIncrement?: boolean;
  isLoading?: boolean;
  animation?: string;
  chainData?: ClusterChainConfig;
  translationIsLoading?: boolean;
  translationData?: NovesDescribeTxsResponse;
  separateAddresses?: boolean;
  isMobile?: boolean;
};

const TxsTableItem = ({
  tx,
  showBlockInfo,
  currentAddress,
  enableTimeIncrement,
  isLoading,
  animation,
  chainData,
  translationIsLoading,
  translationData,
  separateAddresses,
  isMobile,
}: Props) => {
  const priceUpdate = isPriceUpdate(tx);
  const evmTx = priceUpdate ? undefined : tx;
  const dataTo = priceUpdate ? null : tx.to ?? tx.created_contract;
  const recipient = dataTo ? <AddressCell address={ dataTo } isLoading={ isLoading }/> : 'Contract creation';

  const protocolTag = evmTx?.to?.hash !== currentAddress && evmTx?.to?.metadata?.tags?.find(tag => tag.tagType === 'protocol');

  const evmMethod = evmTx?.method ?? (evmTx?.raw_input && evmTx.raw_input.length >= SELECTOR_LENGTH ? evmTx.raw_input.slice(0, SELECTOR_LENGTH) : undefined);
  const method = priceUpdate ? priceUpdateMethod(tx) : evmMethod;

  return (
    <TableRow
      key={ tx.hash }
      animation={ animation }
      css={ separateAddresses ? undefined : { '& button[aria-label=copy]': { ml: -1, mr: -2 } } }
    >
      <TableCell textAlign="center" px={ 2 }>
        { priceUpdate && separateAddresses && (
          <ScanPreviewButton label="Price update preview" isLoading={ isLoading }>
            <Link href={ priceUpdateHref(tx.hash) }>{ priceUpdateMethod(tx) }</Link>
            <AddressCell address={ tx.from }/>
          </ScanPreviewButton>
        ) }
        { !priceUpdate && isMobile && <TxAdditionalInfo tx={ tx } isMobile isLoading={ isLoading }/> }
        { !priceUpdate && !isMobile && (
          <ScanPreviewButton label="Transaction preview" isLoading={ isLoading }>
            <TxAdditionalInfoContent tx={ tx }/>
          </ScanPreviewButton>
        ) }
      </TableCell>
      { chainData && (
        <TableCell>
          <ChainIcon data={ chainData } isLoading={ isLoading } my="var(--chakra-spacing-0\.5)"/>
        </TableCell>
      ) }
      <TableCell pr={ 2 }>
        <Flex alignItems="center" columnGap={ 1 } lineHeight="var(--chakra-spacing-6)" fontWeight="medium">
          { tx.status !== undefined && tx.status !== 'ok' && (
            <StatusTag
              type={ tx.status === 'error' ? 'error' : 'pending' }
              text={ tx.status === 'error' ? 'Failed' : 'Pending' }
              errorText={ tx.status === 'error' ? tx.result : undefined }
              mode="compact"
              loading={ isLoading }
              flexShrink={ 0 }
            />
          ) }
          <HashCell
            hash={ tx.hash }
            href={ priceUpdate ? priceUpdateHref(tx.hash) : undefined }
            isLoading={ isLoading }
          />
        </Flex>
      </TableCell>
      <TableCell title={ method }>
        <VStack alignItems="flex-start" gap={ separateAddresses ? 1 : 2 }>
          { (() => {
            if (translationIsLoading || translationData) {
              return (
                <TxTranslationType
                  txTypes={ tx.transaction_types }
                  isLoading={ isLoading || translationIsLoading }
                  type={ translationData?.type }
                />
              );
            }

            if (method) {
              return <ScanMethodChip method={ method } isLoading={ isLoading }/>;
            }

            return <TxType types={ tx.transaction_types } isLoading={ isLoading }/>;
          })() }
          { protocolTag && <EntityTag data={ protocolTag } isLoading={ isLoading } maxW="100%" noColors/> }
          { !priceUpdate && <TxWatchListTags tx={ tx } isLoading={ isLoading }/> }
        </VStack>
      </TableCell>
      { showBlockInfo && (
        <TableCell isNumeric>
          <Flex alignItems="center" justifyContent="flex-end" gap={ 2 }>
            { tx.block_number && (
              <BlockEntity
                isLoading={ isLoading }
                number={ tx.block_number }
                noIcon
                textStyle="sm"
                fontWeight="medium"
              />
            ) }
            { evmTx?.is_pending_update && <BlockPendingUpdateHint view="tx"/> }
          </Flex>
        </TableCell>
      ) }
      <TableCell>
        <TimeWithTooltip
          timestamp={ tx.timestamp }
          enableIncrement={ enableTimeIncrement }
          isLoading={ isLoading }
          color="text.secondary"
        />
      </TableCell>
      { separateAddresses ? (
        <>
          <TableCell><AddressCell address={ tx.from } isLoading={ isLoading }/></TableCell>
          <TableCell px={ 2 }><DirectionChip/></TableCell>
          <TableCell>
            { priceUpdate ? <Link href={ route({ pathname: '/feed' }) }>Price feed</Link> : recipient }
          </TableCell>
        </>
      ) : (
        <TableCell css={{ '& [data-entity-kind=address]': { marginInline: 0 } }}>
          { priceUpdate ? (
            <PriceUpdateFromTo tx={ tx } current={ currentAddress } isLoading={ isLoading } mt="var(--chakra-spacing-0\.5)"/>
          ) : (
            <AddressFromTo
              from={ tx.from }
              to={ dataTo }
              current={ currentAddress }
              isLoading={ isLoading }
              mt="var(--chakra-spacing-0\.5)"
              mode="long"
            />
          ) }
        </TableCell>
      ) }
      { !config.UI.views.tx.hiddenFields?.value && (
        <TableCell isNumeric>
          { priceUpdate ? '-' : (
            <NativeCoinValue
              amount={ tx.value }
              noSymbol
              loading={ isLoading }
              exchangeRate={ tx.exchange_rate }
              historicalExchangeRate={ tx.historic_exchange_rate }
              layout="vertical"
              rowGap={ 0 }
            />
          ) }
        </TableCell>
      ) }
      { !config.UI.views.tx.hiddenFields?.tx_fee && (
        <TableCell isNumeric maxW="var(--chakra-spacing-56)" pr={ 5 }>
          { priceUpdate ? '-' : (
            <TxFee
              tx={ tx }
              accuracy={ 8 }
              loading={ isLoading }
              noSymbol={ !(tx.celo || tx.stability_fee) }
              layout="vertical"
              rowGap={ 0 }
            />
          ) }
        </TableCell>
      ) }
    </TableRow>
  );
};

export default React.memo(TxsTableItem);
