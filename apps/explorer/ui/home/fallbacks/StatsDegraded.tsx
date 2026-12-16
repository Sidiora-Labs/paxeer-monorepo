import { useQuery } from '@tanstack/react-query';
import BigNumber from 'bignumber.js';
import React from 'react';

import dayjs from 'lib/date/dayjs';
import { publicClient } from 'lib/web3/client';
import { GWEI } from 'ui/shared/value/utils';

import { useHomeRpcDataContext } from './rpcDataContext';

interface Props {
  children: (figures: { blockTime?: number; gasPrice?: string; loading: boolean }) => React.ReactNode;
}

const StatsDegraded = ({ children }: Props) => {
  const { blocks, isLoading, enable } = useHomeRpcDataContext();
  const gasPriceQuery = useQuery({
    queryKey: [ 'RPC', 'gas-price' ],
    queryFn: async() => publicClient ? publicClient.getGasPrice() : null,
    enabled: Boolean(publicClient),
  });

  React.useEffect(() => {
    enable(true, 'stats-widgets');
    return () => enable(false, 'stats-widgets');
  }, [ enable ]);

  const durations = blocks.slice(1).flatMap((block, index) => {
    if (blocks[index].height !== block.height + 1) return [];
    const duration = dayjs(blocks[index].timestamp).diff(dayjs(block.timestamp), 'millisecond') / 1000;
    return duration >= 0 ? [ duration ] : [];
  });
  const averageBlockTime = durations.length > 0 ? durations.reduce((sum, duration) => sum + duration, 0) / durations.length : undefined;
  const gasPrice = gasPriceQuery.data != null ? `${ new BigNumber(gasPriceQuery.data.toString()).div(GWEI).toFormat() } Gwei` : undefined;
  return children({ blockTime: averageBlockTime, gasPrice, loading: isLoading || gasPriceQuery.isLoading });
};

export default React.memo(StatsDegraded);
