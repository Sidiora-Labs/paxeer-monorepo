import { Flex, Text, Box } from '@chakra-ui/react';
import BigNumber from 'bignumber.js';
import { capitalize } from 'es-toolkit';
import React from 'react';

import type { Block } from 'types/api/block';
import type { ClusterChainConfig } from 'types/multichain';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import getNetworkValidatorTitle from 'lib/networks/getNetworkValidatorTitle';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tooltip } from 'toolkit/chakra/tooltip';
import BlockGasUsed from 'ui/shared/block/BlockGasUsed';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import IconSvg from 'ui/shared/IconSvg';
import ListItemMobile from 'ui/shared/ListItemMobile/ListItemMobile';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';
import Utilization from 'ui/shared/Utilization/Utilization';
import NativeCoinValue from 'ui/shared/value/NativeCoinValue';
import SimpleValue from 'ui/shared/value/SimpleValue';

import { getBlockTotalReward, getBlockNativeValueProps } from './blockValues';

interface Props {
  data: Block;
  isLoading?: boolean;
  enableTimeIncrement?: boolean;
  animation?: string;
  chainData?: ClusterChainConfig;
}

const BlocksListItem = ({ data, isLoading, enableTimeIncrement, animation, chainData }: Props) => {
  const appConfig = chainData?.app_config ?? config;
  const currency = appConfig.chain.currency;
  const isRollup = appConfig.features.rollup.isEnabled;
  const totalReward = getBlockTotalReward(data, currency);
  const burntFees = BigNumber(data.burnt_fees || 0);
  const txFees = BigNumber(data.transaction_fees || 0);

  return (
    <ListItemMobile fontSize="small" lineHeight="small" rowGap={ 3 } key={ String(data.height) } animation={ animation } _motionReduce={{ animation: 'none' }}
      css={{ '& a': { display: 'inline-flex', alignItems: 'center' },
        '& a, & button': { _motionReduce: { transitionProperty: 'none' } } }}>
      <Flex justifyContent="space-between" alignItems="center" w="100%" flexWrap="wrap" gap={ 2 }>
        <Flex columnGap={ 2 } alignItems="center">
          <BlockEntity
            isLoading={ isLoading }
            number={ data.height }
            hash={ data.type !== 'block' ? data.hash : undefined }
            fontWeight="semibold"
            chain={ chainData }
            isPendingUpdate={ data.is_pending_update }
          />
          { data.celo?.l1_era_finalized_epoch_number && (
            <Tooltip content={ `Finalized epoch #${ data.celo.l1_era_finalized_epoch_number }` } disabled={ isLoading }>
              <IconSvg name="checkered_flag" boxSize={ 5 } p="var(--chakra-spacing-0\.25)" isLoading={ isLoading } flexShrink={ 0 }/>
            </Tooltip>
          ) }
        </Flex>
        <TimeWithTooltip
          timestamp={ data.timestamp }
          enableIncrement={ enableTimeIncrement }
          isLoading={ isLoading }
          color="text.secondary"
          fontWeight="normal"
          display="inline-block"
        />
      </Flex>
      { data.size && (
        <Flex columnGap={ 2 }>
          <Text fontWeight="medium">Size</Text>
          <Skeleton loading={ isLoading } textStyle="number" display="inline-block" color="text.secondary">
            <span>{ data.size?.toLocaleString() } bytes</span>
          </Skeleton>
        </Flex>
      ) }
      { !appConfig.UI.views.block.hiddenFields?.miner && (
        <Flex columnGap={ 2 } alignItems="center" w="100%">
          <Text fontWeight="medium">{ capitalize(getNetworkValidatorTitle()) }</Text>
          <AddressEntity
            address={ data.miner }
            isLoading={ isLoading }
            truncation="constant"
          />
        </Flex>
      ) }
      <Flex columnGap={ 2 } alignItems="center">
        <Text fontWeight="medium">Txn</Text>
        { data.transactions_count != null && data.transactions_count > 0 ? (
          <Skeleton loading={ isLoading } textStyle="number" display="inline-block">
            <Link
              href={ route({ pathname: '/block/[height_or_hash]', query: { height_or_hash: String(data.height), tab: 'txs' } }, { chain: chainData }) }
              data-touch-inline
              css={{ '--touch-line-size': 'var(--chakra-line-heights-small)' }}
            >
              { data.transactions_count }
            </Link>
          </Skeleton>
        ) :
          <Text color="text.secondary" textStyle="number">{ data.transactions_count ?? '—' }</Text>
        }
      </Flex>
      <Box>
        <Text fontWeight="medium">Gas used</Text>
        <Flex mt={ 2 } flexWrap="wrap" rowGap={ 2 } minW={ 0 }>
          <Skeleton loading={ isLoading } textStyle="number" display="inline-block" color="text.secondary" mr={ 4 }>
            <span>{ BigNumber(data.gas_used || 0).toFormat() }</span>
          </Skeleton>
          <BlockGasUsed
            gasUsed={ data.gas_used || undefined }
            gasLimit={ data.gas_limit }
            isLoading={ isLoading }
            gasTarget={ data.gas_target_percentage || undefined }
          />
        </Flex>
      </Box>
      { !isRollup && !appConfig.UI.views.block.hiddenFields?.total_reward && (
        <Flex columnGap={ 2 }>
          <Text fontWeight="medium">Reward { currency.symbol || 'ETH' }</Text>
          <SimpleValue textStyle="number" value={ totalReward } loading={ isLoading } color="text.secondary"/>
        </Flex>
      ) }
      { !isRollup && !appConfig.UI.views.block.hiddenFields?.burnt_fees && (
        <Box>
          <Text fontWeight="medium">Burnt fees</Text>
          <Flex columnGap={ 4 } mt={ 2 } flexWrap="wrap" rowGap={ 2 }>
            <NativeCoinValue
              { ...getBlockNativeValueProps(currency, data.burnt_fees) }
              textStyle="number"
              amount={ data.burnt_fees }
              noSymbol
              startElement={ <IconSvg name="flame" mr={ 2 } boxSize={ 5 } color="text.secondary" isLoading={ isLoading }/> }
              loading={ isLoading }
              display="flex"
              color="text.secondary"
            />
            <Utilization value={ burntFees.div(txFees).toNumber() } isLoading={ isLoading }
              css={{ '& .chakra-skeleton': { color: 'positive' }, '& .chakra-skeleton > div > div': { bg: 'positive' } }}/>
          </Flex>
        </Box>
      ) }
      { !isRollup && !appConfig.UI.views.block.hiddenFields?.base_fee && data.base_fee_per_gas && (
        <Flex columnGap={ 2 }>
          <Text fontWeight="medium">Base fee</Text>
          <NativeCoinValue
            { ...getBlockNativeValueProps(currency, data.base_fee_per_gas, 'wei', 4) }
            textStyle="number"
            amount={ data.base_fee_per_gas }
            loading={ isLoading }
            gweiThreshold={ 4 }
            units="wei"
            color="text.secondary"
          />
        </Flex>
      ) }
    </ListItemMobile>
  );
};

export default BlocksListItem;
