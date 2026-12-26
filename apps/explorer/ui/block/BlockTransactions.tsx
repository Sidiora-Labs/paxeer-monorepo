import { Flex, VStack } from '@chakra-ui/react';
import React from 'react';

import type { TransactionsSortingField, TransactionsSortingValue } from 'types/api/transaction';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import { AddressHighlightProvider } from 'lib/contexts/addressHighlight';
import { useMultichainContext } from 'lib/contexts/multichain';
import { useSettingsContext } from 'lib/contexts/settings';
import { currencyUnits } from 'lib/units';
import { Link } from 'toolkit/chakra/link';
import { TableBody, TableCell, TableColumnHeader, TableColumnHeaderSortable, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import TableScrollArea from 'ui/blocks/TableScrollArea';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import EntityTag from 'ui/shared/EntityTags/EntityTag';
import ChainIcon from 'ui/shared/externalChains/ChainIcon';
import type { QueryWithPagesResult } from 'ui/shared/pagination/useQueryWithPages';
import { AddressCell, DirectionChip, EmptyState, formatScanTableCount, HashCell, ScanMethodChip, ScanPreviewButton, TableCard } from 'ui/shared/scan';
import getNextSortValue from 'ui/shared/sort/getNextSortValue';
import StatusTag from 'ui/shared/statusTag/StatusTag';
import TimeFormatToggle from 'ui/shared/time/TimeFormatToggle';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';
import TxFee from 'ui/shared/tx/TxFee';
import TxWatchListTags from 'ui/shared/tx/TxWatchListTags';
import NativeCoinValue from 'ui/shared/value/NativeCoinValue';
import useDescribeTxs from 'ui/txs/noves/useDescribeTxs';
import TxAdditionalInfoContent from 'ui/txs/TxAdditionalInfoContent';
import { isPriceUpdate, priceUpdateHref, priceUpdateMethod } from 'ui/txs/TxPriceUpdate';
import TxTranslationType from 'ui/txs/TxTranslationType';
import TxType from 'ui/txs/TxType';
import useTxsSort from 'ui/txs/useTxsSort';

import useBlockRows from './useBlockRows';

const sequence: Record<TransactionsSortingField, Array<TransactionsSortingValue>> = {
  value: [ 'value-desc', 'value-asc', 'default' ],
  fee: [ 'fee-desc', 'fee-asc', 'default' ],
  block_number: [ 'block_number-asc', 'default' ],
};

interface Props {
  query: QueryWithPagesResult<'general:block_txs'>;
  total?: number | null;
}

export default function BlockTransactions({ query, total }: Props) {
  const context = useMultichainContext();
  const settings = useSettingsContext();
  const { data, sorting, setSortByValue, isPlaceholderData: loading } = useTxsSort(query);
  const { rows, pageSize, pagination } = useBlockRows(data?.items ?? [], query.pagination, total ?? undefined);
  const translations = useDescribeTxs(rows, undefined, loading);
  const hidden = config.UI.views.tx.hiddenFields;
  const feeUnit = hidden?.fee_currency || config.chain.hasMultipleGasCurrencies ? '' : ' ' + currencyUnits.ether;
  const onSort = React.useCallback((field: TransactionsSortingField) => {
    setSortByValue(getNextSortValue(sequence, field)(sorting));
  }, [ setSortByValue, sorting ]);

  return (
    <TableCard
      summary={ total == null ? '—' : formatScanTableCount({ kind: 'total', value: total, itemsName: 'transactions' }) }
      pageSize={ pageSize }
      pagination={ pagination }
    >
      { query.isError && <DataFetchAlert/> }
      { !query.isError && !rows.length && <EmptyState description="There are no transactions in this block."/> }
      { !query.isError && rows.length > 0 && (
        <AddressHighlightProvider>
          <TableScrollArea label="Transactions">
            <TableRoot aria-label="Transactions" variant="scan" whiteSpace="nowrap">
              <TableHeader>
                <TableRow>
                  <TableColumnHeader aria-label="Preview"/>
                  { context?.chain && <TableColumnHeader aria-label="Chain"/> }
                  <TableColumnHeader>Transaction hash</TableColumnHeader>
                  <TableColumnHeader>Action</TableColumnHeader>
                  <TableColumnHeader>Block</TableColumnHeader>
                  <TableColumnHeader>{ settings?.timeFormat === 'absolute' ? 'Date' : 'Age' }<TimeFormatToggle/></TableColumnHeader>
                  <TableColumnHeader>From</TableColumnHeader>
                  <TableColumnHeader/>
                  <TableColumnHeader>To</TableColumnHeader>
                  { !hidden?.value && (
                    <TableColumnHeaderSortable isNumeric sortField="value" sortValue={ sorting } onSortToggle={ onSort }>
                      Amount { currencyUnits.ether }
                    </TableColumnHeaderSortable>
                  ) }
                  { !hidden?.tx_fee && (
                    <TableColumnHeaderSortable isNumeric sortField="fee" sortValue={ sorting } onSortToggle={ onSort }>
                      Txn fee{ feeUnit }
                    </TableColumnHeaderSortable>
                  ) }
                </TableRow>
              </TableHeader>
              <TableBody>
                { rows.map((tx, index) => {
                  const update = isPriceUpdate(tx);
                  const to = tx.to ?? tx.created_contract;
                  const protocol = tx.to?.metadata?.tags?.find(tag => tag.tagType === 'protocol');
                  const translation = translations?.data?.find(({ txHash }) => txHash.toLowerCase() === tx.hash.toLowerCase());
                  const selector = tx.raw_input && tx.raw_input.length >= 10 ? tx.raw_input.slice(0, 10) : undefined;
                  const method = update ? priceUpdateMethod(tx) : tx.method ?? selector;
                  const action = method ? <ScanMethodChip method={ method } isLoading={ loading }/> :
                    <TxType types={ tx.transaction_types } isLoading={ loading }/>;
                  const recipient = to ? <AddressCell address={ to } isLoading={ loading }/> : '—';

                  return (
                    <TableRow key={ loading ? index : tx.hash }>
                      <TableCell>
                        <ScanPreviewButton label="Transaction preview" isLoading={ loading }>
                          { update ? priceUpdateMethod(tx) : <TxAdditionalInfoContent tx={ tx }/> }
                        </ScanPreviewButton>
                      </TableCell>
                      { context?.chain && <TableCell><ChainIcon data={ context.chain } isLoading={ loading }/></TableCell> }
                      <TableCell>
                        <Flex align="center" gap={ 1 }>
                          { tx.status !== undefined && tx.status !== 'ok' && (
                            <StatusTag mode="compact" type={ tx.status === 'error' ? 'error' : 'pending' }
                              text={ tx.status === 'error' ? 'Failed' : 'Pending' } errorText={ tx.result } loading={ loading }/>
                          ) }
                          <HashCell hash={ tx.hash } href={ update ? priceUpdateHref(tx.hash) : undefined } isLoading={ loading }/>
                        </Flex>
                      </TableCell>
                      <TableCell title={ method }>
                        <VStack align="start" gap={ 1 }>
                          { translation || translations?.isLoading ?
                            <TxTranslationType txTypes={ tx.transaction_types } type={ translation?.type } isLoading={ loading || translations?.isLoading }/> :
                            action }
                          { protocol && <EntityTag data={ protocol } isLoading={ loading } noColors/> }
                          { !update && <TxWatchListTags tx={ tx } isLoading={ loading }/> }
                        </VStack>
                      </TableCell>
                      <TableCell>
                        { tx.block_number != null && <BlockEntity number={ tx.block_number } noIcon isLoading={ loading }/> }
                      </TableCell>
                      <TableCell><TimeWithTooltip timestamp={ tx.timestamp } isLoading={ loading } color="text.secondary"/></TableCell>
                      <TableCell><AddressCell address={ tx.from } isLoading={ loading }/></TableCell>
                      <TableCell px={ 0 }><DirectionChip/></TableCell>
                      <TableCell>
                        { update ? <Link href={ route({ pathname: '/feed' }, context) }>Price feed</Link> :
                          recipient }
                      </TableCell>
                      { !hidden?.value && (
                        <TableCell isNumeric>
                          { update ? '-' : (
                            <NativeCoinValue amount={ tx.value } noSymbol loading={ loading } exchangeRate={ tx.exchange_rate }
                              historicalExchangeRate={ tx.historic_exchange_rate } layout="vertical" rowGap={ 0 }/>
                          ) }
                        </TableCell>
                      ) }
                      { !hidden?.tx_fee && (
                        <TableCell isNumeric>
                          { update ? '-' : (
                            <TxFee tx={ tx } accuracy={ 8 } loading={ loading } noSymbol={ !(tx.celo || tx.stability_fee) }
                              layout="vertical" rowGap={ 0 }/>
                          ) }
                        </TableCell>
                      ) }
                    </TableRow>
                  );
                }) }
              </TableBody>
            </TableRoot>
          </TableScrollArea>
        </AddressHighlightProvider>
      ) }
    </TableCard>
  );
}
