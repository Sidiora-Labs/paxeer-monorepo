import { useQuery } from '@tanstack/react-query';

import useApiQuery from 'lib/api/useApiQuery';

import { parseBlockHeight } from './blockHeight';
import useBlockRpcClient from './useBlockRpcClient';

export default function useLatestBlockQuery(loadFromRpc = false) {
  const { rpcClient, chainId } = useBlockRpcClient();
  // Search only observes the header, live home list and block fallback caches.
  const stats = useApiQuery('general:stats', {
    queryOptions: { enabled: false, select: data => data.total_blocks },
  });
  const blocks = useApiQuery('general:homepage_blocks', {
    queryOptions: { enabled: false, select: data => data[0]?.height },
  });
  const latest = useQuery({
    queryKey: [ 'RPC', 'block', chainId, 'latest' ],
    queryFn: async() => rpcClient ? rpcClient.getBlock({ blockTag: 'latest' }) : null,
    enabled: loadFromRpc && rpcClient !== undefined,
  });

  const height = [ stats.data, blocks.data, latest.data?.number ].map(parseBlockHeight)
    .reduce((max, value) => value !== undefined && (max === undefined || value > max) ? value : max, undefined);

  return { height, rpcClient, chainId, isFetching: latest.isFetching };
}
