import { Box, Flex } from '@chakra-ui/react';
import React from 'react';

import type { Block } from 'types/api/block';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import getBlockTotalReward from 'lib/block/getBlockTotalReward';
import { currencyUnits } from 'lib/units';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tooltip } from 'toolkit/chakra/tooltip';
import { thinsp } from 'toolkit/utils/htmlEntities';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import HashStringShorten from 'ui/shared/HashStringShorten';
import IconSvg from 'ui/shared/IconSvg';
import SimpleValue from 'ui/shared/value/SimpleValue';

import HomeAge from './HomeAge';
import HomeRow from './HomeRow';
import { homePill } from './homeStyles';

type Props = {
  block: Block;
  duration?: number;
  isLoading?: boolean;
};

const hasReward = !config.features.rollup.isEnabled && !config.UI.views.block.hiddenFields?.total_reward;

const LatestBlocksItem = ({ block, duration, isLoading }: Props) => {
  const totalReward = getBlockTotalReward(block);
  const durationText = duration === undefined ? '' : ` in ${ duration < 1 ? '<1' : duration } ${ duration > 1 ? 'secs' : 'sec' }`;

  return (
    <HomeRow block={ block.height } isLoading={ isLoading }>
      <Box gridArea="primary" data-label="block-height">
        <BlockEntity isLoading={ isLoading } number={ block.height } noIcon tailLength={ 2 } fontWeight="medium"/>
        <HomeAge timestamp={ block.timestamp } isLoading={ isLoading }/>
      </Box>
      <Box gridArea="details" data-label="block-validator">
        <Flex alignItems="center" columnGap={ 1 } minW={ 0 }>
          <Box flexShrink={ 0 }>Validated By</Box>
          { block.miner ? <AddressEntity address={{ hash: block.miner.hash }} isLoading={ isLoading } noIcon truncation="constant"/> : '—' }
        </Flex>
        <Skeleton loading={ isLoading } color="text.muted" fontSize="13px" w="fit-content">
          { isLoading ? <Box h="21px" w="98px"/> : (
            <span>
              { block.transactions_count == null ? '—' : (
                <>{ block.transactions_count } { block.transactions_count === 1 ? 'txn' : 'txns' }{ durationText }</>
              ) }
            </span>
          ) }
        </Skeleton>
      </Box>
      <Flex gridArea="value" direction="column" alignItems="flex-end" gap="2px">
        { hasReward && (
          <Skeleton data-label="block-reward" loading={ isLoading } { ...homePill }>
            { block.rewards != null ? (
              <SimpleValue value={ totalReward } loading={ isLoading } endElement={ `${ thinsp }${ currencyUnits.ether }` }/>
            ) : '—' }
          </Skeleton>
        ) }
        <Flex data-label="block-hash" alignItems="center" maxW="100%" className="group" fontSize="12px">
          { block.celo?.l1_era_finalized_epoch_number && (
            <Tooltip content={ `Finalized epoch #${ block.celo.l1_era_finalized_epoch_number }` }>
              <IconSvg name="checkered_flag" boxSize={ 4 } isLoading={ isLoading }/>
            </Tooltip>
          ) }
          <Link data-touch-inline href={ route({ pathname: '/block/[height_or_hash]', query: { height_or_hash: block.hash } }) }
            loading={ isLoading } minW={ 0 } aria-label={ `Block hash ${ block.hash }` }>
            <HashStringShorten hash={ block.hash } maxSymbols={ 10 }/>
          </Link>
          <CopyToClipboard text={ block.hash } isLoading={ isLoading } boxSize={ 4 }/>
        </Flex>
      </Flex>
    </HomeRow>
  );
};

// The list hands its rows back through the React Query cache, which rebuilds the array positionally, so a
// block that only moved one place down arrives as an equal object under a new identity. The row compares the
// fields it renders instead of the object, so a flush that adds one block renders that one row.
const rewardsKey = (block: Block) => block.rewards?.map(({ type, reward }) => `${ type }:${ reward }`).join(',') ?? '';

const areRowPropsEqual = (prev: Props, next: Props) => (
  prev.isLoading === next.isLoading &&
  prev.block.miner?.hash === next.block.miner?.hash &&
  prev.duration === next.duration &&
  prev.block.height === next.block.height &&
  prev.block.hash === next.block.hash &&
  prev.block.timestamp === next.block.timestamp &&
  prev.block.transactions_count === next.block.transactions_count &&
  prev.block.celo?.l1_era_finalized_epoch_number === next.block.celo?.l1_era_finalized_epoch_number &&
  rewardsKey(prev.block) === rewardsKey(next.block)
);

export default React.memo(LatestBlocksItem, areRowPropsEqual);
