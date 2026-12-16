import React from 'react';

import type { TokenInfo, TokenInstance } from 'types/api/token';
import type { TokenTransfer } from 'types/api/tokenTransfer';
import type { ClusterChainConfig } from 'types/multichain';

import { AddressHighlightProvider } from 'lib/contexts/addressHighlight';
import { useMultichainContext } from 'lib/contexts/multichain';
import { useSettingsContext } from 'lib/contexts/settings';
import { hasTokenTransferValue, NFT_TOKEN_TYPE_IDS } from 'lib/token/tokenTypes';
import { TableBody, TableColumnHeader, TableHeaderSticky, TableRoot, TableRow } from 'toolkit/chakra/table';
import * as SocketNewItemsNotice from 'ui/shared/SocketNewItemsNotice';
import TimeFormatToggle from 'ui/shared/time/TimeFormatToggle';
import { ResponsiveTableRegion } from 'ui/token/ResponsiveTableRegion';
import TokenTransferTableItem from 'ui/token/TokenTransfer/TokenTransferTableItem';

interface Props {
  data: Array<TokenTransfer>;
  top: number;
  showSocketInfo: boolean;
  showSocketErrorAlert?: boolean;
  socketInfoNum?: number;
  tokenId?: string;
  isLoading?: boolean;
  token?: TokenInfo;
  chainData?: ClusterChainConfig;
  instance?: TokenInstance;
}

const TABLE_MIN_WIDTH = '1120px';

const TokenTransferTable = ({
  data, top, showSocketInfo, showSocketErrorAlert, socketInfoNum, tokenId, isLoading, token, instance, chainData: chain,
}: Props) => {
  const multichainContext = useMultichainContext();
  const chainData = chain ?? multichainContext?.chain;
  const settings = useSettingsContext();

  return (
    <AddressHighlightProvider>
      <ResponsiveTableRegion label="Token transfers" minWidth={ TABLE_MIN_WIDTH }>
        <TableRoot variant="scan" tableLayout="auto" minW={ TABLE_MIN_WIDTH } data-token-transfer-table>
          <TableHeaderSticky top={ top }>
            <TableRow>
              <TableColumnHeader width="56px" aria-label="Preview"/>
              { chainData && <TableColumnHeader width="42px" aria-label="Chain"/> }
              <TableColumnHeader>Txn hash</TableColumnHeader>
              <TableColumnHeader>Method</TableColumnHeader>
              <TableColumnHeader>Block</TableColumnHeader>
              <TableColumnHeader whiteSpace="nowrap">
                { settings?.timeFormat === 'absolute' ? 'Date' : 'Age' }
                <TimeFormatToggle/>
              </TableColumnHeader>
              <TableColumnHeader>From</TableColumnHeader>
              <TableColumnHeader width="40px" aria-label="Direction"/>
              <TableColumnHeader>To</TableColumnHeader>
              { (!token || NFT_TOKEN_TYPE_IDS.includes(token.type)) && <TableColumnHeader>Token ID</TableColumnHeader> }
              { (!token || hasTokenTransferValue(token.type)) && (
                <TableColumnHeader isNumeric>Amount{ token?.symbol && ' ' + token.symbol }</TableColumnHeader>
              ) }
            </TableRow>
          </TableHeaderSticky>
          <TableBody>
            { showSocketInfo && (
              <SocketNewItemsNotice.Desktop
                showErrorAlert={ showSocketErrorAlert }
                num={ socketInfoNum }
                type="token_transfer"
                isLoading={ isLoading }
              />
            ) }
            { data.map((item, index) => (
              <TokenTransferTableItem
                key={ item.transaction_hash + item.block_hash + item.log_index + '_' + index }
                { ...item }
                allTokens={ !token }
                token={ item.token ?? token ?? null }
                tokenId={ tokenId }
                instance={ instance }
                isLoading={ isLoading }
                chainData={ chainData }
              />
            )) }
          </TableBody>
        </TableRoot>
      </ResponsiveTableRegion>
    </AddressHighlightProvider>
  );
};

export default React.memo(TokenTransferTable);
