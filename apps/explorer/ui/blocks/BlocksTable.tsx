import { capitalize } from 'es-toolkit';
import React from 'react';

import type { Block } from 'types/api/block';
import type { ClusterChainConfig } from 'types/multichain';

import config from 'configs/app';
import { AddressHighlightProvider } from 'lib/contexts/addressHighlight';
import { useSettingsContext } from 'lib/contexts/settings';
import useInitialList from 'lib/hooks/useInitialList';
import getNetworkValidatorTitle from 'lib/networks/getNetworkValidatorTitle';
import { TableBody, TableColumnHeader, TableHeaderSticky, TableRoot, TableRow } from 'toolkit/chakra/table';
import BlocksTableItem from 'ui/blocks/BlocksTableItem';
import TableScrollArea from 'ui/blocks/TableScrollArea';
import * as SocketNewItemsNotice from 'ui/shared/SocketNewItemsNotice';
import TimeFormatToggle from 'ui/shared/time/TimeFormatToggle';

interface Props {
  data: Array<Block>;
  isLoading?: boolean;
  top: number;
  page: number;
  socketInfoNum?: number;
  showSocketErrorAlert?: boolean;
  showSocketInfo?: boolean;
  chainData?: ClusterChainConfig;
}

const BlocksTable = ({ data, isLoading, top, page, showSocketInfo, socketInfoNum, showSocketErrorAlert, chainData }: Props) => {
  const appConfig = chainData?.app_config ?? config;
  const currency = appConfig.chain.currency;
  const isRollup = appConfig.features.rollup.isEnabled;
  const initialList = useInitialList({
    data: data ?? [],
    idFn: (item) => item.hash,
    enabled: !isLoading,
  });

  const settings = useSettingsContext();
  const hidden = appConfig.UI.views.block.hiddenFields;

  return (
    <AddressHighlightProvider>
      <TableScrollArea label="Blocks">
        <TableRoot aria-label="Blocks" variant="scan" whiteSpace="nowrap">
          <TableHeaderSticky top={ top }>
            <TableRow>
              { chainData && <TableColumnHeader width="var(--chakra-spacing-9)"/> }
              <TableColumnHeader>Block</TableColumnHeader>
              <TableColumnHeader>{ settings?.timeFormat === 'absolute' ? 'Date' : 'Age' }<TimeFormatToggle/></TableColumnHeader>
              <TableColumnHeader isNumeric>Txn</TableColumnHeader>
              { !hidden?.miner && <TableColumnHeader>{ capitalize(getNetworkValidatorTitle()) }</TableColumnHeader> }
              <TableColumnHeader isNumeric>Gas Used</TableColumnHeader>
              <TableColumnHeader isNumeric>Gas Limit</TableColumnHeader>
              { !isRollup && !hidden?.base_fee && <TableColumnHeader isNumeric>Base Fee</TableColumnHeader> }
              { !isRollup && !hidden?.total_reward && <TableColumnHeader isNumeric>Reward { currency.symbol || 'ETH' }</TableColumnHeader> }
              { !isRollup && !hidden?.burnt_fees && <TableColumnHeader isNumeric>Burnt Fees { currency.symbol || 'ETH' }</TableColumnHeader> }
              <TableColumnHeader isNumeric>Size, bytes</TableColumnHeader>
            </TableRow>
          </TableHeaderSticky>
          <TableBody>
            { showSocketInfo && (
              <SocketNewItemsNotice.Desktop
                isPolling={ showSocketErrorAlert }
                showErrorAlert={ showSocketErrorAlert }
                num={ socketInfoNum }
                type="block"
                isLoading={ isLoading }
              />
            ) }
            { data.map((item, index) => (
              <BlocksTableItem
                key={ item.hash + (isLoading ? `${ index }_${ page }` : '') }
                data={ item }
                enableTimeIncrement={ page === 1 && !isLoading }
                isLoading={ isLoading }
                animation={ initialList.getAnimationProp(item) }
                chainData={ chainData }
                appConfig={ appConfig }
              />
            )) }
          </TableBody>
        </TableRoot>
      </TableScrollArea>
    </AddressHighlightProvider>
  );
};

export default BlocksTable;
