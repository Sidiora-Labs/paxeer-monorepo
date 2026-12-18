import { Flex } from '@chakra-ui/react';
import React from 'react';

import type { TransactionsSortingField, TransactionsSortingValue } from 'types/api/transaction';

import config from 'configs/app';
import { AddressHighlightProvider } from 'lib/contexts/addressHighlight';
import { useMultichainContext } from 'lib/contexts/multichain';
import useInitialList from 'lib/hooks/useInitialList';
import { currencyUnits } from 'lib/units';
import { TableBody, TableCell, TableColumnHeader, TableColumnHeaderSortable, TableHeader, TableRow } from 'toolkit/chakra/table';
import BlockPendingUpdateHint from 'ui/shared/block/BlockPendingUpdateHint';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import EntityTag from 'ui/shared/EntityTags/EntityTag';
import ChainIcon from 'ui/shared/externalChains/ChainIcon';
import { HashCell, ScanMethodChip, ScanPreviewButton } from 'ui/shared/scan';
import getNextSortValue from 'ui/shared/sort/getNextSortValue';
import getSortParamsFromValue from 'ui/shared/sort/getSortParamsFromValue';
import StatusTag from 'ui/shared/statusTag/StatusTag';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';
import TxFee from 'ui/shared/tx/TxFee';
import TxWatchListTags from 'ui/shared/tx/TxWatchListTags';
import NativeCoinValue from 'ui/shared/value/NativeCoinValue';
import ActivityTable from 'ui/txs/ActivityTable';
import useDescribeTxs from 'ui/txs/noves/useDescribeTxs';
import TxsSocketNoticeTypeAddress from 'ui/txs/socket/TxsSocketNoticeTypeAddress';
import TxAdditionalInfoContent from 'ui/txs/TxAdditionalInfoContent';
import type { TransactionFeedItem } from 'ui/txs/TxPriceUpdate';
import { isPriceUpdate, PriceUpdateFromTo, priceUpdateHref, priceUpdateMethod } from 'ui/txs/TxPriceUpdate';
import TxTranslationType from 'ui/txs/TxTranslationType';
import TxType from 'ui/txs/TxType';

import { ActivityCells, ActivityHeaders } from './AddressActivityCells';
import type useAddressTxsQuery from './useAddressTxsQuery';

const SORT_SEQUENCE: Record<TransactionsSortingField, Array<TransactionsSortingValue>> = {
  value: [ 'value-desc', 'value-asc', 'default' ],
  fee: [ 'fee-desc', 'fee-asc', 'default' ],
  block_number: [ 'block_number-asc', 'default' ],
};

interface Props {
  address: string;
  local: ReturnType<typeof useAddressTxsQuery>;
  items: Array<TransactionFeedItem>;
}

export default function AddressTxsTable({ address, local, items }: Props) {
  const { query, sort, setSort } = local;
  const loading = query.isPlaceholderData;
  const translations = useDescribeTxs(items, address, loading);
  const chain = useMultichainContext()?.chain;
  const initialList = useInitialList({ data: items, idFn: (tx) => tx.hash, enabled: !loading });
  const hidden = config.UI.views.tx.hiddenFields;
  const feeUnit = hidden?.fee_currency || config.chain.hasMultipleGasCurrencies ? '' : ' ' + currencyUnits.ether;
  const toggle = React.useCallback((field: TransactionsSortingField) => {
    const next = getNextSortValue<TransactionsSortingField, TransactionsSortingValue>(SORT_SEQUENCE, field)(sort);
    setSort(next);
    query.onSortingChange(getSortParamsFromValue(next));
  }, [ query, sort, setSort ]);
  const priceOnly = items.length > 0 && items.every(isPriceUpdate);
  const sortable = (field: TransactionsSortingField, title: string) => priceOnly ? <TableColumnHeader>{ title }</TableColumnHeader> : (
    <TableColumnHeaderSortable sortField={ field } sortValue={ sort } onSortToggle={ toggle } isNumeric={ field !== 'block_number' }>
      { title }
    </TableColumnHeaderSortable>
  );

  return (
    <AddressHighlightProvider>
      <ActivityTable label="Transactions" variant="scan" minW="1220px" tableLayout="auto" aria-busy={ loading }>
        <TableHeader>
          <TableRow>
            <TableColumnHeader width="48px" aria-label="Preview"/>
            { chain && <TableColumnHeader aria-label="Chain"/> }
            <TableColumnHeader>Transaction hash</TableColumnHeader>
            <TableColumnHeader>Method</TableColumnHeader>
            <ActivityHeaders block={ sortable('block_number', 'Block') }/>
            { !hidden?.value && sortable('value', 'Amount ' + currencyUnits.ether) }
            { !hidden?.tx_fee && sortable('fee', 'Txn fee' + feeUnit) }
          </TableRow>
        </TableHeader>
        <TableBody>
          <TxsSocketNoticeTypeAddress
            place="table"
            isLoading={ loading }
            columnCount={ 8 + Number(Boolean(chain)) + Number(!hidden?.value) + Number(!hidden?.tx_fee) }
          />
          { items.map((tx, index) => {
            const translation = translations?.data?.find(item => item.txHash.toLowerCase() === tx.hash.toLowerCase());
            const price = isPriceUpdate(tx);
            const method = price ? priceUpdateMethod(tx) : tx.method || (tx.raw_input?.length >= 10 && tx.raw_input.slice(0, 10));
            const action = method ? <ScanMethodChip method={ method } isLoading={ loading }/> :
              <TxType types={ [ ...tx.transaction_types ] } isLoading={ loading }/>;
            const protocol = tx.to?.hash !== address && tx.to?.metadata?.tags?.find(tag => tag.tagType === 'protocol');
            return (
              <TableRow key={ loading ? index : tx.hash } animation={ initialList.getAnimationProp(tx) }>
                <TableCell>
                  { !price && (
                    <ScanPreviewButton label="Transaction preview" isLoading={ loading }>
                      <TxAdditionalInfoContent tx={ tx }/>
                    </ScanPreviewButton>
                  ) }
                </TableCell>
                { chain && <TableCell><ChainIcon data={ chain } isLoading={ loading }/></TableCell> }
                <TableCell>
                  <Flex align="center" gap={ 1 }>
                    { tx.status !== undefined && tx.status !== 'ok' && (
                      <StatusTag
                        type={ tx.status === 'error' ? 'error' : 'pending' }
                        text={ tx.status === 'error' ? 'Failed' : 'Pending' }
                        errorText={ tx.status === 'error' ? tx.result : undefined }
                        mode="compact"
                        loading={ loading }
                      />
                    ) }
                    <HashCell hash={ tx.hash } href={ price ? priceUpdateHref(tx.hash) : undefined } isLoading={ loading }/>
                  </Flex>
                </TableCell>
                <TableCell maxW="156px" title={ method || undefined }>
                  { translation || translations?.isLoading ?
                    <TxTranslationType txTypes={ tx.transaction_types } type={ translation?.type } isLoading={ loading || translations?.isLoading }/> :
                    action }
                  { protocol && <EntityTag data={ protocol } isLoading={ loading } noColors/> }
                  { !price && <TxWatchListTags tx={ tx } isLoading={ loading }/> }
                </TableCell>
                { price ? (
                  <>
                    <TableCell><BlockEntity number={ tx.block_number } noIcon isLoading={ loading }/></TableCell>
                    <TableCell><TimeWithTooltip timestamp={ tx.timestamp } enableIncrement isLoading={ loading }/></TableCell>
                    <TableCell colSpan={ 3 }><PriceUpdateFromTo tx={ tx } current={ address } isLoading={ loading }/></TableCell>
                  </>
                ) : (
                  <ActivityCells
                    from={ tx.from }
                    to={ tx.to ?? tx.created_contract }
                    address={ address }
                    block={ tx.block_number }
                    blockHint={ tx.is_pending_update && <BlockPendingUpdateHint view="tx"/> }
                    timestamp={ tx.timestamp }
                    loading={ loading }
                  />
                ) }
                { !hidden?.value && (
                  <TableCell isNumeric>
                    { !price && (
                      <NativeCoinValue
                        amount={ tx.value }
                        noSymbol
                        loading={ loading }
                        exchangeRate={ tx.exchange_rate }
                        historicalExchangeRate={ tx.historic_exchange_rate }
                        layout="vertical"
                        rowGap={ 0 }
                      />
                    ) }
                  </TableCell>
                ) }
                { !hidden?.tx_fee && (
                  <TableCell isNumeric>
                    { !price && (
                      <TxFee tx={ tx } accuracy={ 8 } loading={ loading } noSymbol={ !(tx.celo || tx.stability_fee) } layout="vertical" rowGap={ 0 }/>
                    ) }
                  </TableCell>
                ) }
              </TableRow>
            );
          }) }
        </TableBody>
      </ActivityTable>
    </AddressHighlightProvider>
  );
}
