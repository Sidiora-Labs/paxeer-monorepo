import type { UseQueryOptions } from '@tanstack/react-query';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import type { ExternalChainExtended } from 'types/externalChains';

import { useMultichainContext } from 'lib/contexts/multichain';
import type { Params as FetchParams } from 'lib/hooks/useFetch';

import type { ResourceError, ResourceName, ResourcePathParams, ResourcePayload } from './resources';
import { initialHomeQuery } from './takeHomeRequest';
import useApiFetch from './useApiFetch';
import { getResourceStaleTime } from './useQueryClientConfig';

export interface Params<R extends ResourceName, E = unknown, D = ResourcePayload<R>> {
  pathParams?: ResourcePathParams<R>;
  queryParams?: Record<string, string | Array<string> | number | boolean | undefined | null>;
  fetchParams?: Pick<FetchParams, 'body' | 'method' | 'headers'>;
  queryOptions?: Partial<Omit<UseQueryOptions<ResourcePayload<R>, ResourceError<E>, D>, 'queryFn'>>;
  logError?: boolean;
  chain?: ExternalChainExtended;
}

export interface GetResourceKeyParams<R extends ResourceName, E = unknown, D = ResourcePayload<R>>
  extends Pick<Params<R, E, D>, 'pathParams' | 'queryParams'> {
  chainId?: string;
}

export function getResourceKey<R extends ResourceName>(resource: R, { pathParams, queryParams, chainId }: GetResourceKeyParams<R> = {}) {
  if (pathParams || queryParams) {
    return [ resource, chainId, { ...pathParams, ...queryParams } ].filter(Boolean);
  }

  return [ resource, chainId ].filter(Boolean);
}

export async function withTimeout<T>(signal: AbortSignal, timeoutMs: number, request: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  if (signal.aborted) {
    abort();
  } else {
    signal.addEventListener('abort', abort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs);
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export default function useApiQuery<R extends ResourceName, E = unknown, D = ResourcePayload<R>>(
  resource: R,
  { queryOptions, pathParams, queryParams, fetchParams, logError, chain: chainProp }: Params<R, E, D> = {},
) {
  const apiFetch = useApiFetch();
  const client = useQueryClient();
  const multichainContext = useMultichainContext();
  const chain = chainProp || multichainContext?.chain;

  const optionalService = resource.startsWith('stats:') || resource.startsWith('bens:') || resource.startsWith('visualize:') ||
    resource === 'general:contract_verification_config';

  return useQuery<ResourcePayload<R>, ResourceError<E>, D>({
    queryKey: queryOptions?.queryKey || getResourceKey(resource, { pathParams, queryParams, chainId: chain?.id }),
    queryFn: async({ signal }) => {
      // all errors and error typing is handled by react-query
      // so error response will never go to the data
      // that's why we are safe here to do type conversion "as Promise<ResourcePayload<R>>"
      const timeoutMs = resource.startsWith('visualize:') ? 30_000 : 8_000;
      const request = (requestSignal: AbortSignal) => apiFetch(resource, {
        pathParams, queryParams, chain, logError, fetchParams: { ...fetchParams, signal: requestSignal },
      }) as Promise<ResourcePayload<R>>;
      return optionalService ? withTimeout(signal, timeoutMs, request) : request(signal);
    },
    ...(!chain && !fetchParams && !queryParams && !pathParams && !queryOptions?.queryKey &&
      initialHomeQuery(resource, client, queryOptions?.enabled !== false)),
    // the stale time of the resource's class, which a caller's own queryOptions still overrides
    staleTime: getResourceStaleTime(resource),
    ...(optionalService && { retry: false }),
    ...queryOptions,
  });
}
