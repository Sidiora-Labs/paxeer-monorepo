import { Flex } from '@chakra-ui/react';
import BigNumber from 'bignumber.js';
import React from 'react';

import type { Block } from 'types/api/block';
import type { ClusterChainConfig } from 'types/multichain';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { TableCell, TableRow } from 'toolkit/chakra/table';
import { Tooltip } from 'toolkit/chakra/tooltip';
import BlockGasUsage from 'ui/block/BlockGasUsage';
import BlockPendingUpdateHint from 'ui/shared/block/BlockPendingUpdateHint';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import ChainIcon from 'ui/shared/externalChains/ChainIcon';
import IconSvg from 'ui/shared/IconSvg';
import { AddressCell } from 'ui/shared/scan';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';
import Utilization from 'ui/shared/Utilization/Utilization';
import NativeCoinValue from 'ui/shared/value/NativeCoinValue';
import SimpleValue from 'ui/shared/value/SimpleValue';

import { getBlockTotalReward, getBlockNativeValueProps } from './blockValues';

interface Props {
  data: Block;
  isLoading?: boolean;
  animation?: string;
  enableTimeIncrement?: boolean;
  chainData?: ClusterChainConfig;
  appConfig?: typeof config;
}

const BlocksTableItem = ({ data, isLoading, enableTimeIncrement, animation, chainData, appConfig: appConfigProp }: Props) => {
  const appConfig = appConfigProp ?? chainData?.app_config ?? config;
  const currency = appConfig.chain.currency;
  const isRollup = appConfig.features.rollup.isEnabled;
  const totalReward = getBlockTotalReward(data, currency);
  const burntFees = BigNumber(data.burnt_fees || 0);
  const txFees = BigNumber(data.transaction_fees || 0);

  return (
    <TableRow animation={ animation }>
      { chainData && (
        <TableCell>
          <ChainIcon data={ chainData } isLoading={ isLoading }/>
        </TableCell>
      ) }
      <TableCell >
        <Flex columnGap={ 2 } alignItems="center" mb={ 0 }>
          { data.celo?.l1_era_finalized_epoch_number && (
            <Tooltip content={ `Finalized epoch #${ data.celo.l1_era_finalized_epoch_number }` }>
              <IconSvg name="checkered_flag" boxSize={ 5 } p="var(--chakra-spacing-0\.25)" isLoading={ isLoading } flexShrink={ 0 }/>
            </Tooltip>
          ) }
          { data.is_pending_update && <BlockPendingUpdateHint/> }
          <Tooltip disabled={ data.type !== 'reorg' } content="Chain reorganizations">
            <span>
              <BlockEntity
                isLoading={ isLoading }
                number={ data.height }
                hash={ data.type !== 'block' ? data.hash : undefined }
                chain={ chainData }
                noIcon
                fontWeight="semibold"
              />
            </span>
          </Tooltip>
        </Flex>
      </TableCell>
      <TableCell>
        <TimeWithTooltip
          timestamp={ data.timestamp }
          enableIncrement={ enableTimeIncrement }
          isLoading={ isLoading }
          color="text.secondary"
          fontWeight="normal"
          display="inline-block"
        />
      </TableCell>
      <TableCell isNumeric >
        { data.transactions_count != null && data.transactions_count > 0 ? (
          <Skeleton loading={ isLoading } display="inline-block">
            <Link data-touch-inline href={ route({
              pathname: '/block/[height_or_hash]',
              query: { height_or_hash: String(data.height), tab: 'txs' },
            }, { chain: chainData }) }>
              { data.transactions_count }
            </Link>
          </Skeleton>
        ) : data.transactions_count ?? '—' }
      </TableCell>
      { !appConfig.UI.views.block.hiddenFields?.miner && (
        <TableCell >
          <AddressCell
            address={ data.miner }
            isLoading={ isLoading }
            chain={ chainData }
            truncation="constant"
          />
        </TableCell>
      ) }
      <TableCell isNumeric>
        <BlockGasUsage block={ data } loading={ isLoading } compact/>
      </TableCell>
      <TableCell isNumeric>
        <Skeleton loading={ isLoading } display="inline-block">{ BigNumber(data.gas_limit).toFormat() }</Skeleton>
      </TableCell>
      { !isRollup && !appConfig.UI.views.block.hiddenFields?.base_fee && (
        <TableCell isNumeric>
          { data.base_fee_per_gas ? (
            <NativeCoinValue
              { ...getBlockNativeValueProps(currency, data.base_fee_per_gas, 'wei', 4) }
              amount={ data.base_fee_per_gas }
              loading={ isLoading }
              gweiThreshold={ 4 }
              units="wei"
            />
          ) : 'N/A' }
        </TableCell>
      ) }
      { !isRollup && !appConfig.UI.views.block.hiddenFields?.total_reward && (
        <TableCell isNumeric>
          <SimpleValue value={ totalReward } loading={ isLoading }/>
        </TableCell>
      ) }
      { !isRollup && !appConfig.UI.views.block.hiddenFields?.burnt_fees && (
        <TableCell isNumeric>
          <NativeCoinValue
            { ...getBlockNativeValueProps(currency, data.burnt_fees) }
            amount={ data.burnt_fees }
            noSymbol
            startElement={ <IconSvg name="flame" mr={ 2 } boxSize={ 5 } color="text.secondary" isLoading={ isLoading }/> }
            loading={ isLoading }
            display="flex"
            justifyContent="flex-end"
          />
          <Tooltip content="Burnt fees / Txn fees * 100%" disabled={ isLoading }>
            <Utilization
              css={{
                '& .chakra-skeleton': { color: 'positive' },
                '& .chakra-skeleton > div > div': { bg: 'positive' },
              }}
              mt={ 0 }
              w="min-content"
              value={ txFees.gt(0) ? burntFees.div(txFees).toNumber() : 0 }
              isLoading={ isLoading }
            />
          </Tooltip>
        </TableCell>
      ) }
      <TableCell isNumeric>
        <Skeleton loading={ isLoading } display="inline-block">
          { data.size?.toLocaleString() || 'N/A' }
        </Skeleton>
      </TableCell>
    </TableRow>
  );
};

export default React.memo(BlocksTableItem);
