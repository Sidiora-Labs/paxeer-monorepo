import BigNumber from 'bignumber.js';
import React from 'react';

import type { TokenHolder, TokenInfo } from 'types/api/token';

import { hasTokenIds, isConfidentialTokenType } from 'lib/token/tokenTypes';
import { TableCell, TableRow } from 'toolkit/chakra/table';
import { TruncatedText } from 'toolkit/components/truncation/TruncatedText';
import { AddressCell } from 'ui/shared/scan';
import Utilization from 'ui/shared/Utilization/Utilization';
import AssetValue from 'ui/shared/value/AssetValue';
import ConfidentialValue from 'ui/shared/value/ConfidentialValue';
import { TokenFiatValue } from 'ui/tokens/TokensTableItem';

type Props = {
  holder: TokenHolder;
  rank?: number;
  token: TokenInfo;
  isLoading?: boolean;
};

const TokenHoldersTableItem = ({ holder, token, rank, isLoading }: Props) => {
  const decimals = Number(token.decimals);
  const value = token.exchange_rate && token.decimals && Number.isSafeInteger(decimals) && decimals >= 0 && !isConfidentialTokenType(token.type) ?
    BigNumber(holder.value).shiftedBy(-decimals).times(token.exchange_rate) : undefined;

  return (
    <TableRow data-token-holders-row>
      <TableCell>{ !isLoading && rank }</TableCell>
      <TableCell verticalAlign="middle">
        <AddressCell
          address={ holder.address }
          isLoading={ isLoading }
        />
      </TableCell>
      { hasTokenIds(token.type) && (
        <TableCell verticalAlign="middle">
          { 'token_id' in holder ? <TruncatedText text={ holder.token_id } loading={ isLoading } w="100%"/> : '—' }
        </TableCell>
      ) }
      <TableCell verticalAlign="middle" isNumeric>
        { isConfidentialTokenType(token.type) ? (
          <ConfidentialValue loading={ isLoading } wordBreak="break-word"/>
        ) : (
          <AssetValue
            amount={ holder.value }
            decimals={ token.decimals ?? '0' }
            loading={ isLoading }
          />
        ) }
      </TableCell>
      { token.total_supply && token.type !== 'ERC-404' && !isConfidentialTokenType(token.type) && (
        <TableCell verticalAlign="middle" isNumeric>
          <Utilization
            value={ BigNumber(holder.value).div(BigNumber(token.total_supply)).dp(4).toNumber() }
            colorScheme="green"
            display="inline-flex"
            isLoading={ isLoading }
          />
        </TableCell>
      ) }
      <TableCell isNumeric>
        <TokenFiatValue value={ value?.isFinite() ? value : undefined } isLoading={ isLoading }/>
      </TableCell>
    </TableRow>
  );
};

export default React.memo(TokenHoldersTableItem);
