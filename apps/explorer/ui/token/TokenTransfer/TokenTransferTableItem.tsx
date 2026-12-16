import { Box } from '@chakra-ui/react';
import React from 'react';

import type { TokenInstance } from 'types/api/token';
import type { TokenTransfer } from 'types/api/tokenTransfer';
import type { ClusterChainConfig } from 'types/multichain';

import { hasTokenTransferValue, isConfidentialTokenType, NFT_TOKEN_TYPE_IDS } from 'lib/token/tokenTypes';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { TableCell, TableRow } from 'toolkit/chakra/table';
import AddressEntityWithTokenFilter from 'ui/shared/entities/address/AddressEntityWithTokenFilter';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import NftEntity from 'ui/shared/entities/nft/NftEntity';
import ChainIcon from 'ui/shared/externalChains/ChainIcon';
import { AddressCell, DirectionChip, HashCell, ScanMethodChip, ScanPreviewButton } from 'ui/shared/scan';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';
import AssetValue from 'ui/shared/value/AssetValue';
import ConfidentialTokenValue from 'ui/shared/value/ConfidentialTokenValue';
import ConfidentialValue from 'ui/shared/value/ConfidentialValue';
import TokenValue from 'ui/shared/value/TokenValue';

type Props = TokenTransfer & { allTokens?: boolean; tokenId?: string; isLoading?: boolean; instance?: TokenInstance; chainData?: ClusterChainConfig };

const TokenTransferTableItem = ({
  allTokens,
  block_number: block,
  token,
  total,
  transaction_hash: txHash,
  from,
  to,
  method,
  timestamp,
  tokenId,
  isLoading,
  instance,
  chainData,
}: Props) => {

  const party = (address: TokenTransfer['from']) => !allTokens && token?.symbol ? (
    <AddressEntityWithTokenFilter
      address={ address }
      tokenHash={ token.address_hash }
      tokenSymbol={ token.symbol }
      noIcon
      truncation="constant"
      isLoading={ isLoading }
      maxW="180px"
    />
  ) : <AddressCell address={ address } isLoading={ isLoading } chain={ chainData }/>;

  const hash = txHash ? <HashCell hash={ txHash } isLoading={ isLoading } chain={ chainData }/> : <Skeleton loading={ isLoading }>—</Skeleton>;
  const time = <TimeWithTooltip timestamp={ timestamp } enableIncrement isLoading={ isLoading }/>;
  const methodChip = method && <ScanMethodChip method={ method } isLoading={ isLoading }/>;

  const amount = (() => {
    if (!token) {
      return '—';
    }
    if (isConfidentialTokenType(token.type)) {
      return allTokens ? <ConfidentialTokenValue token={ token } loading={ isLoading }/> : <ConfidentialValue loading={ isLoading }/>;
    }
    if (!total || !('value' in total) || total.value === null) {
      return '—';
    }
    const props = { amount: total.value, decimals: total.decimals || '0', loading: isLoading, layout: 'vertical' as const };
    return allTokens ?
      <TokenValue { ...props } token={ token } tokenEntityProps={{ maxW: '110px', truncation: 'tail' }}/> :
      <AssetValue { ...props } exchangeRate={ token.exchange_rate }/>;
  })();

  return (
    <TableRow data-token-transfer-row>
      <TableCell>
        <ScanPreviewButton label="Preview transfer" isLoading={ isLoading }>
          <Box display="grid" gap={ 2 } w="260px" overflowWrap="anywhere">
            { hash }
            { methodChip }
            <Box>Block <BlockEntity number={ block } noIcon/></Box>
            { time }
            <Box>From { party(from) }</Box>
            <Box>To { party(to) }</Box>
            { total && 'token_id' in total && total.token_id !== null && <Box>Token ID { total.token_id }</Box> }
            { amount }
          </Box>
        </ScanPreviewButton>
      </TableCell>
      { chainData && <TableCell><ChainIcon data={ chainData } isLoading={ isLoading }/></TableCell> }
      <TableCell>{ hash }</TableCell>
      <TableCell maxW="160px">{ methodChip }</TableCell>
      <TableCell><BlockEntity number={ block } isLoading={ isLoading } noIcon/></TableCell>
      <TableCell whiteSpace="nowrap">{ time }</TableCell>
      <TableCell>{ party(from) }</TableCell>
      <TableCell><DirectionChip/></TableCell>
      <TableCell>{ party(to) }</TableCell>
      { (allTokens || (token && NFT_TOKEN_TYPE_IDS.includes(token.type))) && (
        <TableCell>
          { total && 'token_id' in total && token && total.token_id !== null ? (
            <NftEntity
              maxW="140px"
              hash={ token.address_hash }
              id={ total.token_id }
              instance={ instance || total.token_instance }
              noLink={ Boolean(tokenId && tokenId === total.token_id) }
              isLoading={ isLoading }
            />
          ) : '—'
          }
        </TableCell>
      ) }
      { (allTokens || (token && hasTokenTransferValue(token.type))) && <TableCell isNumeric>{ amount }</TableCell> }
    </TableRow>
  );
};

export default React.memo(TokenTransferTableItem);
