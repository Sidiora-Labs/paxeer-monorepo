import React from 'react';

import type { TokenTransfer } from 'types/api/tokenTransfer';

import { AddressHighlightProvider } from 'lib/contexts/addressHighlight';
import { useMultichainContext } from 'lib/contexts/multichain';
import { getTokenTypeName, isConfidentialTokenType } from 'lib/token/tokenTypes';
import { Badge } from 'toolkit/chakra/badge';
import { TableBody, TableCell, TableColumnHeader, TableHeader, TableRow } from 'toolkit/chakra/table';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import NftEntity from 'ui/shared/entities/nft/NftEntity';
import TokenEntity from 'ui/shared/entities/token/TokenEntity';
import ChainIcon from 'ui/shared/externalChains/ChainIcon';
import type { QueryWithPagesResult } from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, ScanMethodChip } from 'ui/shared/scan';
import * as SocketNewItemsNotice from 'ui/shared/SocketNewItemsNotice';
import { getTokenTransferKey, getTokenTransferTypeText } from 'ui/shared/TokenTransfer/helpers';
import AssetValue from 'ui/shared/value/AssetValue';
import ConfidentialValue from 'ui/shared/value/ConfidentialValue';
import ActivityTable from 'ui/txs/ActivityTable';

import { ActivityCells, ActivityHeaders, RelatedTransaction } from './AddressActivityCells';
import type { Filters } from './useAddressTokenTransfersQuery';
import useAddressTokenTransfersSocket from './useAddressTokenTransfersSocket';

interface Props {
  query: QueryWithPagesResult<'general:address_token_transfers'>;
  filters: Filters;
  addressHash: string;
  items?: Array<TokenTransfer>;
  overloadCount?: number;
}

const AddressTransferTable = ({ query, filters, addressHash, items, overloadCount }: Props) => {
  const { isError, isPlaceholderData: loading, data, pagination } = query;
  const chain = useMultichainContext()?.chain;
  const { showSocketAlert, newItemsCount } = useAddressTokenTransfersSocket({
    filters, addressHash, data, overloadCount, enabled: pagination.page === 1,
  });

  if (isError) {
    return <DataFetchAlert/>;
  }
  if (!items?.length) {
    return <EmptyState description="There are no token transfers for this selection."/>;
  }

  return (
    <AddressHighlightProvider>
      <ActivityTable label="Token transfers" variant="scan" tableLayout="auto" minW="1250px" aria-busy={ loading }>
        <TableHeader>
          <TableRow>
            <TableColumnHeader aria-label="Preview" width="48px"/>
            <TableColumnHeader>Transaction hash</TableColumnHeader>
            <TableColumnHeader>Action</TableColumnHeader>
            <ActivityHeaders/>
            { chain && <TableColumnHeader>Chain</TableColumnHeader> }
            <TableColumnHeader isNumeric>Amount</TableColumnHeader>
            <TableColumnHeader>Token</TableColumnHeader>
          </TableRow>
        </TableHeader>
        <TableBody>
          { pagination.page === 1 && (
            <SocketNewItemsNotice.Desktop num={ newItemsCount } showErrorAlert={ showSocketAlert } type="token_transfer" isLoading={ loading }/>
          ) }
          { items.map((item, index) => {
            const { total, token, method } = item;
            const action = getTokenTransferTypeText(item.type);
            const value = total && 'value' in total ? total.value : null;
            return (
              <TableRow key={ getTokenTransferKey(item, loading ? index : undefined) }>
                <RelatedTransaction hash={ item.transaction_hash } loading={ loading }/>
                <TableCell maxW="160px">
                  <ScanMethodChip method={ method || action } isLoading={ loading }/>
                  { method && <Badge loading={ loading }>{ action }</Badge> }
                </TableCell>
                <ActivityCells
                  from={ item.from }
                  to={ item.to }
                  block={ item.block_number ? Number(item.block_number) : null }
                  timestamp={ item.timestamp }
                  address={ addressHash }
                  loading={ loading }
                />
                { chain && <TableCell><ChainIcon data={ chain } isLoading={ loading }/></TableCell> }
                <TableCell isNumeric>
                  { token && isConfidentialTokenType(token.type) && value === null ? <ConfidentialValue loading={ loading }/> : (
                    <AssetValue
                      amount={ value }
                      decimals={ total && 'decimals' in total ? total.decimals || '0' : '0' }
                      exchangeRate={ token?.exchange_rate }
                      loading={ loading }
                      layout="vertical"
                    />
                  ) }
                </TableCell>
                <TableCell maxW="200px">
                  { token && (
                    <>
                      <TokenEntity token={ token } noCopy isLoading={ loading }/>
                      <Badge loading={ loading }>{ getTokenTypeName(token.type, chain?.app_config) }</Badge>
                      { total && 'token_id' in total && total.token_id !== null && (
                        <NftEntity hash={ token.address_hash } id={ total.token_id } instance={ total.token_instance } isLoading={ loading }/>
                      ) }
                    </>
                  ) }
                </TableCell>
              </TableRow>
            );
          }) }
        </TableBody>
      </ActivityTable>
    </AddressHighlightProvider>
  );
};

export default React.memo(AddressTransferTable);
