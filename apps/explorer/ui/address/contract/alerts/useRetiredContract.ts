import { useQuery } from '@tanstack/react-query';
import type { Channel } from 'phoenix';
import React from 'react';

import type { SocketMessage } from 'lib/socket/types';

import config from 'configs/app';
import useSocketMessage from 'lib/socket/useSocketMessage';

import { getRetiredContractReplacement } from './retiredContract';

interface Params {
  addressHash: string | undefined;
  isChangedBytecode: boolean;
  channel?: Channel;
}

export default function useRetiredContract({ addressHash, isChangedBytecode, channel }: Params) {
  const [ changedAddress, setChangedAddress ] = React.useState<string>();
  const isChanged = isChangedBytecode || Boolean(addressHash && changedAddress === addressHash);

  const handleChangedBytecodeMessage: SocketMessage.AddressChangedBytecode['handler'] = React.useCallback(() => {
    setChangedAddress(addressHash);
  }, [ addressHash ]);

  useSocketMessage({ channel, event: 'changed_bytecode', handler: handleChangedBytecodeMessage });

  const query = useQuery<string | null>({
    queryKey: [ 'retired-contract', addressHash ],
    enabled: Boolean(addressHash && isChanged),
    retry: false,
    retryOnMount: false,
    throwOnError: false,
    staleTime: Infinity,
    queryFn: async() => {
      const api = config.apis.general;
      if (!api || !addressHash) {
        return null;
      }

      const response = await fetch(`${ api.endpoint }${ api.basePath ?? '' }/api/eth-rpc`, {
        method: 'POST',
        // Leave time to render the fallback within five seconds of starting the read.
        signal: AbortSignal.timeout(4000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getCode', params: [ addressHash, 'latest' ] }),
      });
      if (!response.ok) {
        throw new Error(`eth_getCode failed with status ${ response.status }`);
      }

      const result = await response.json() as { result?: unknown };
      return typeof result.result === 'string' ? getRetiredContractReplacement(result.result) ?? null : null;
    },
  });

  return { isChanged, replacement: query.data ?? undefined, isLoading: query.isLoading };
}
