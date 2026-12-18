import { SimpleGrid } from '@chakra-ui/react';
import { upperFirst } from 'es-toolkit';
import React from 'react';

import useApiQuery from 'lib/api/useApiQuery';
import { formatCount } from 'lib/formatMarket';
import getNetworkUtilizationParams from 'lib/networks/getNetworkUtilizationParams';
import { HOMEPAGE_STATS } from 'stubs/stats';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tooltip } from 'toolkit/chakra/tooltip';
import { StatCard } from 'ui/shared/scan';
import { consensusHeight } from 'ui/shared/scan/statsSnapshot';

import { getNetworkUtilizationColor } from './networkUtilizationColors';

const BlocksTabSlot = ({ height = 0 }: { height?: number }) => {
  const { data, isPlaceholderData } = useApiQuery('general:stats', { queryOptions: { placeholderData: HOMEPAGE_STATS } });
  const utilization = data?.network_utilization_percentage;
  const { load } = getNetworkUtilizationParams(utilization ?? 0);

  return (
    <SimpleGrid columns={{ base: 1, lg: 3 }} gap={ 3 } mt={ 4 }>
      { utilization != null && (
        <StatCard
          label="Network utilization (last 50 blocks)"
          value={ (
            <Tooltip content={ `${ upperFirst(load) } load` }>
              <Skeleton display="inline-block" color={ isPlaceholderData ? undefined : getNetworkUtilizationColor(load) } loading={ isPlaceholderData }>
                <span>{ utilization.toFixed(2) }%</span>
              </Skeleton>
            </Tooltip>
          ) }
        />
      ) }
      { data?.average_block_time != null && (
        <StatCard label="Average block time" value={ <Skeleton loading={ isPlaceholderData }>{ data.average_block_time / 1000 }s</Skeleton> }/>
      ) }
      { data?.total_blocks != null && (
        <StatCard
          label="Total blocks"
          value={ <Skeleton loading={ isPlaceholderData }>{ formatCount(consensusHeight(data.total_blocks, height)) }</Skeleton> }
        />
      ) }
    </SimpleGrid>
  );
};

export default BlocksTabSlot;
