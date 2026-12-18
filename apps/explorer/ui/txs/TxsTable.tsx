import { Flex } from '@chakra-ui/react';
import React from 'react';

import type { TxsSocketType } from './socket/types';
import type { TransactionsSortingField, TransactionsSortingValue } from 'types/api/transaction';

import config from 'configs/app';
import { AddressHighlightProvider } from 'lib/contexts/addressHighlight';
import { useMultichainContext } from 'lib/contexts/multichain';
import { useSettingsContext } from 'lib/contexts/settings';
import useInitialList from 'lib/hooks/useInitialList';
import useIsMobile from 'lib/hooks/useIsMobile';
import useLazyRenderedList from 'lib/hooks/useLazyRenderedList';
import { currencyUnits } from 'lib/units';
import { TableBody, TableColumnHeader, TableColumnHeaderSortable, TableHeader, TableRow } from 'toolkit/chakra/table';
import { LIST_TABLE_STYLES } from 'ui/shared/Page/ListPage';
import TimeFormatToggle from 'ui/shared/time/TimeFormatToggle';
import ActivityTable, { ActivityTableHeader as TableHeaderSticky } from 'ui/txs/ActivityTable';

import type { TxsTranslationQuery } from './noves/useDescribeTxs';
import TxsSocketNotice from './socket/TxsSocketNotice';
import type { TransactionFeedItem } from './TxPriceUpdate';
import TxsTableItem from './TxsTableItem';

type Props = {
  separateAddresses?: boolean;
  txs: Array<TransactionFeedItem>;
  sort: TransactionsSortingValue;
  onSortToggle?: (field: TransactionsSortingField) => void;
  top: number;
  showBlockInfo: boolean;
  socketType?: TxsSocketType;
  currentAddress?: string;
  enableTimeIncrement?: boolean;
  isLoading?: boolean;
  stickyHeader?: boolean;
  translationQuery?: TxsTranslationQuery;
};

const TxsTable = ({
  separateAddresses,
  txs,
  sort,
  onSortToggle,
  top,
  showBlockInfo,
  socketType,
  currentAddress,
  enableTimeIncrement,
  isLoading,
  stickyHeader = true,
  translationQuery,
}: Props) => {
  const { cutRef, renderedItemsNum } = useLazyRenderedList(txs, !isLoading);
  const initialList = useInitialList({
    data: txs ?? [],
    idFn: (item) => item.hash,
    enabled: !isLoading,
  });
  const multichainContext = useMultichainContext();
  const chainData = multichainContext?.chain;
  const settings = useSettingsContext();
  const isMobile = useIsMobile();

  const feeCurrency = config.UI.views.tx.hiddenFields?.fee_currency || config.chain.hasMultipleGasCurrencies ?
    '' :
    ' ' + currencyUnits.ether;

  const TableHeaderComponent = stickyHeader ? TableHeaderSticky : TableHeader;

  const showValue = !config.UI.views.tx.hiddenFields?.value;
  const showFee = !config.UI.views.tx.hiddenFields?.tx_fee;

  const columnCount = 5 + Number(Boolean(chainData)) + Number(showBlockInfo) + Number(showValue) + Number(showFee);

  const fixedColumnsWidth = 3 + 10 + 14 + 8 + (chainData ? 2 : 0) + (showBlockInfo ? 7 : 0) + (showValue ? 7 : 0) + (showFee ? 7.5 : 0);
  const minTableWidth = `${ fixedColumnsWidth + 19.5 }rem`;

  return (
    <AddressHighlightProvider>
      <ActivityTable
        label="Transactions"
        variant="scan"
        css={{
          ...LIST_TABLE_STYLES,
          '& thead th': { whiteSpace: 'nowrap', verticalAlign: 'middle' },
        }}
        minWidth={{ base: minTableWidth, lg: minTableWidth }}
      >
        <TableHeaderComponent top={ stickyHeader ? top : undefined }>
          <TableRow>
            <TableColumnHeader aria-label="Transaction preview" width="var(--chakra-spacing-12)"></TableColumnHeader>
            { chainData && <TableColumnHeader aria-label="Network" width="var(--chakra-spacing-8)"></TableColumnHeader> }
            <TableColumnHeader width="var(--chakra-spacing-40)">{ separateAddresses ? 'Txn Hash' : 'Transaction hash' }</TableColumnHeader>
            <TableColumnHeader width={ separateAddresses ? '11rem' : '14rem' }>{ separateAddresses ? 'Method' : 'Action' }</TableColumnHeader>
            { showBlockInfo && (
              onSortToggle ? (
                <TableColumnHeaderSortable
                  width="var(--chakra-spacing-28)"
                  isNumeric
                  sortField="block_number"
                  sortValue={ sort }
                  onSortToggle={ onSortToggle }
                >
                  Block
                </TableColumnHeaderSortable>
              ) : (
                <TableColumnHeader width="var(--chakra-spacing-28)" isNumeric>Block</TableColumnHeader>
              )
            ) }
            <TableColumnHeader width="var(--chakra-spacing-32)">
              <Flex flexDirection="row" alignItems="center" flexWrap="nowrap" whiteSpace="nowrap">
                { separateAddresses && settings?.timeFormat === 'absolute' ? 'Date' : 'Age' }
                <TimeFormatToggle flexShrink={ 0 }/>
              </Flex>
            </TableColumnHeader>
            { separateAddresses ? (
              <>
                <TableColumnHeader>From</TableColumnHeader>
                <TableColumnHeader aria-label="Direction" width="38px"/>
                <TableColumnHeader>To</TableColumnHeader>
              </>
            ) : <TableColumnHeader>From / To</TableColumnHeader> }
            { showValue && (
              onSortToggle ? (
                <TableColumnHeaderSortable
                  width="var(--chakra-spacing-28)"
                  isNumeric
                  sortField="value"
                  sortValue={ sort }
                  onSortToggle={ onSortToggle }
                >
                  { `Amount ${ currencyUnits.ether }` }
                </TableColumnHeaderSortable>
              ) : (
                <TableColumnHeader width="var(--chakra-spacing-28)" isNumeric>Amount</TableColumnHeader>
              )
            ) }
            { showFee && (
              onSortToggle ? (
                <TableColumnHeaderSortable
                  width="7.5rem"
                  isNumeric
                  pr={ 5 }
                  sortField="fee"
                  sortValue={ sort }
                  onSortToggle={ onSortToggle }
                >
                  { `${ separateAddresses ? 'Txn Fee' : 'Txn fee' }${ feeCurrency }` }
                </TableColumnHeaderSortable>
              ) : (
                <TableColumnHeader width="7.5rem" isNumeric pr={ 5 }>Txn fee</TableColumnHeader>
              )
            ) }
          </TableRow>
        </TableHeaderComponent>
        <TableBody>
          { socketType && <TxsSocketNotice type={ socketType } place="table" isLoading={ isLoading } columnCount={ columnCount }/> }
          { txs.slice(0, renderedItemsNum).map((item, index) => {
            return (
              <TxsTableItem
                key={ item.hash + (isLoading ? index : '') }
                tx={ item }
                showBlockInfo={ showBlockInfo }
                currentAddress={ currentAddress }
                enableTimeIncrement={ enableTimeIncrement }
                isLoading={ isLoading }
                animation={ initialList.getAnimationProp(item) }
                chainData={ chainData }
                translationIsLoading={ translationQuery?.isLoading }
                translationData={ translationQuery?.data?.find(({ txHash }) => txHash.toLowerCase() === item.hash.toLowerCase()) }
                isMobile={ isMobile && !separateAddresses }
                separateAddresses={ separateAddresses }
              />
            );
          }) }
          { renderedItemsNum < txs.length && <TableRow ref={ cutRef }/> }
        </TableBody>
      </ActivityTable>
    </AddressHighlightProvider>
  );
};

export default React.memo(TxsTable);
