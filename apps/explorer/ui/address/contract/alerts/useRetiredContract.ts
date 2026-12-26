import { useQuery } from '@tanstack/react-query';
import type { Channel } from 'phoenix';
import React from 'react';

import type { SocketMessage } from 'lib/socket/types';

import config from 'configs/app';
import useSocketMessage from 'lib/socket/useSocketMessage';

import { parseRetiredContract } from './retiredContract';

interface Params {
  addressHash: string | undefined;
  isChangedBytecode: boolean;
  deployedBytecode?: string | null;
  channel?: Channel;
}

export default function useRetiredContract({ addressHash, isChangedBytecode, deployedBytecode, channel }: Params) {
  const stored = deployedBytecode ? parseRetiredContract(deployedBytecode) : undefined;
  const [ changedAddress, setChangedAddress ] = React.useState<string>();
  const isChanged = isChangedBytecode || Boolean(addressHash && changedAddress === addressHash);

  const handleChangedBytecodeMessage: SocketMessage.AddressChangedBytecode['handler'] = React.useCallback(() => {
    setChangedAddress(addressHash);
  }, [ addressHash ]);

  useSocketMessage({ channel, event: 'changed_bytecode', handler: handleChangedBytecodeMessage });

  const query = useQuery({
    queryKey: [ 'retired-contract', addressHash ],
    enabled: Boolean(addressHash && isChanged && !stored),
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
      return typeof result.result === 'string' ? parseRetiredContract(result.result) ?? null : null;
    },
  });

  const retired = stored ?? query.data;
  return { isChanged, isRetired: Boolean(retired), replacement: retired?.replacement, isLoading: !stored && query.isLoading };
}
