import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/router';
import React from 'react';

import type { SocketMessage } from 'lib/socket/types';
import type { AddressBlocksValidatedResponse } from 'types/api/address';

import config from 'configs/app';
import { getResourceKey } from 'lib/api/useApiQuery';
import { mergeBlockCounts, shareBlockPage } from 'lib/block/blockCounts';
import useIsMounted from 'lib/hooks/useIsMounted';
import useSocketChannel from 'lib/socket/useSocketChannel';
import useSocketMessage from 'lib/socket/useSocketMessage';
import { currencyUnits } from 'lib/units';
import { BLOCK } from 'stubs/block';
import { generateListStub } from 'stubs/utils';
import { TableBody, TableColumnHeader, TableHeaderSticky, TableRoot, TableRow } from 'toolkit/chakra/table';
import AddressListCard from 'ui/address/AddressListCard';
import useNewBlockCount from 'ui/blocks/useNewBlockCount';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import * as SocketNewItemsNotice from 'ui/shared/SocketNewItemsNotice';
import TimeFormatToggle from 'ui/shared/time/TimeFormatToggle';

import AddressBlocksValidatedTableItem from './blocksValidated/AddressBlocksValidatedTableItem';

const OVERLOAD_COUNT = 75;

interface Props {
  shouldRender?: boolean;
  isQueryEnabled?: boolean;
}

const AddressBlocksValidated = ({ shouldRender = true, isQueryEnabled = true }: Props) => {
  const [ showSocketAlert, setShowSocketAlert ] = React.useState(false);

  const queryClient = useQueryClient();
  const router = useRouter();
  const isMounted = useIsMounted();

  const addressHash = String(router.query.hash);
  const { newItemsCount, countBlock } = useNewBlockCount(addressHash);
  const query = useQueryWithPages({
    resourceName: 'general:address_blocks_validated',
    pathParams: { hash: addressHash },
    options: {
      enabled: isQueryEnabled,
      structuralSharing: shareBlockPage,
      placeholderData: generateListStub<'general:address_blocks_validated'>(
        BLOCK,
        50,
        {
          next_page_params: {
            block_number: 9060562,
            items_count: 50,
          },
        },
      ),
    },
  });

  const handleSocketError = React.useCallback(() => {
    setShowSocketAlert(true);
  }, []);

  const handleNewSocketMessage: SocketMessage.NewBlock['handler'] = React.useCallback((payload) => {
    setShowSocketAlert(false);

    let shouldCount = false;
    queryClient.setQueryData(
      getResourceKey('general:address_blocks_validated', { pathParams: { hash: addressHash } }),
      (prevData: AddressBlocksValidatedResponse | undefined) => {
        if (!prevData) {
          return;
        }

        const block = payload.block;
        const index = prevData.items.findIndex(item => item.hash === block.hash || item.height === block.height);
        if (index !== -1) {
          const items = [ ...prevData.items ];
          items[index] = mergeBlockCounts(items[index], block);
          return { ...prevData, items };
        }

        if (prevData.items.length >= OVERLOAD_COUNT) {
          shouldCount = true;
          return prevData;
        }

        return { ...prevData, items: [ block, ...prevData.items ] };
      });

    if (shouldCount) {
      countBlock(payload.block.height);
    }
  }, [ addressHash, countBlock, queryClient ]);

  const channel = useSocketChannel({
    topic: `blocks:${ addressHash.toLowerCase() }`,
    onSocketClose: handleSocketError,
    onSocketError: handleSocketError,
    isDisabled: !addressHash || query.isPlaceholderData || query.pagination.page !== 1,
  });
  useSocketMessage({
    channel,
    event: 'new_block',
    handler: handleNewSocketMessage,
  });

  if (!isMounted || !shouldRender) {
    return null;
  }

  const content = query.data?.items ? (
    <TableRoot variant="scan" minW="760px" tableLayout="auto" aria-label="Blocks validated" aria-busy={ query.isPlaceholderData }>
      <TableHeaderSticky top={ 0 }>
        <TableRow>
          <TableColumnHeader>Block</TableColumnHeader>
          <TableColumnHeader>
            Timestamp
            <TimeFormatToggle/>
          </TableColumnHeader>
          <TableColumnHeader>Txn</TableColumnHeader>
          <TableColumnHeader>Gas used</TableColumnHeader>
          { !config.UI.views.block.hiddenFields?.total_reward && !config.features.rollup.isEnabled &&
            <TableColumnHeader isNumeric>Reward { currencyUnits.ether }</TableColumnHeader> }
        </TableRow>
      </TableHeaderSticky>
      <TableBody>
        <SocketNewItemsNotice.Desktop
          num={ newItemsCount }
          showErrorAlert={ showSocketAlert }
          type="block"
          isLoading={ query.isPlaceholderData }
        />
        { query.data.items.map((item, index) => (
          <AddressBlocksValidatedTableItem
            key={ item.height + (query.isPlaceholderData ? String(index) : '') }
            { ...item }
            page={ query.pagination.page }
            isLoading={ query.isPlaceholderData }
          />
        )) }
      </TableBody>
    </TableRoot>
  ) : null;

  return (
    <AddressListCard
      name="validated blocks"
      count={ query.data?.items.length }
      pagination={ query.pagination }
      isError={ query.isError }
    >
      { content }
    </AddressListCard>
  );
};

export default AddressBlocksValidated;
