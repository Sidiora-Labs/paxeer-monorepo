import { Flex } from '@chakra-ui/react';
import BigNumber from 'bignumber.js';
import React from 'react';

import type { Block } from 'types/api/block';

import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tooltip } from 'toolkit/chakra/tooltip';
import GasUsedToTargetRatio from 'ui/shared/GasUsedToTargetRatio';
import Utilization from 'ui/shared/Utilization/Utilization';

interface Props {
  block: Block;
  loading?: boolean;
  compact?: boolean;
}

export default function BlockGasUsage({ block, loading, compact }: Props) {
  const used = block.gas_used != null ? BigNumber(block.gas_used) : undefined;
  const limit = BigNumber(block.gas_limit);
  const ratio = used && limit.gt(0) ? used.div(limit).toNumber() : undefined;

  return (
    <Flex align={ compact ? 'end' : 'center' } direction={ compact ? 'column' : 'row' } wrap="wrap" columnGap={ 3 } rowGap={ 0 }>
      <Skeleton loading={ loading } data-gas-used>{ used?.toFormat() ?? 'N/A' }</Skeleton>
      <Flex align="center" gap={ 2 } fontSize={ compact ? '12.5px' : undefined }>
        { ratio !== undefined && (
          <Tooltip content="Gas Used %" disabled={ loading }>
            <Utilization aria-label="Gas used" colorScheme="gray" value={ ratio } isLoading={ loading }/>
          </Tooltip>
        ) }
        { block.gas_target_percentage != null && (
          <Flex gap={ 1 } color="text.secondary">
            { !compact && 'Target' }
            <GasUsedToTargetRatio value={ block.gas_target_percentage } isLoading={ loading }/>
          </Flex>
        ) }
      </Flex>
    </Flex>
  );
}
