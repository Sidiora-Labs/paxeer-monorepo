import type { QueryClient } from '@tanstack/react-query';

import * as cookies from 'lib/cookies';

import buildUrl from './buildUrl';
import getResourceParams from './getResourceParams';
import type { ResourceName, ResourcePayload } from './resources';

declare global {
  interface Window {
    __homeRequests?: Map<string, { headers: Record<string, string>; data?: unknown; promise: Promise<unknown> }>;
  }
}

type BlockFields = { height?: unknown; hash?: unknown };
type TransactionFields = { hash?: unknown; from?: { hash?: unknown }; transaction_types?: unknown; fee?: { value?: unknown } };

function matches(name: ResourceName, data: unknown) {
  switch (name) {
    case 'general:stats':
      return data && typeof data === 'object' && 'total_blocks' in data && typeof data.total_blocks === 'string';
    case 'general:homepage_blocks':
      return Array.isArray(data) && (data as Array<BlockFields>).every(row => Number.isInteger(row?.height) && typeof row.hash === 'string');
    case 'general:homepage_txs':
      return Array.isArray(data) && (data as Array<TransactionFields>).every(row => typeof row?.hash === 'string' && typeof row.from?.hash === 'string' &&
        Array.isArray(row.transaction_types) && typeof row.fee?.value === 'string');
    default:
      return false;
  }
}

function getEntry(url: string, headers: HeadersInit, consume: boolean) {
  const pending = typeof window !== 'undefined' && window.__homeRequests;
  if (!pending) return;
  const entry = pending.get(url);
  if (!entry) return;
  if (consume) pending.delete(url);
  const actual = new Headers(headers);
  if (Object.keys(entry.headers).length !== Array.from(actual.keys()).length ||
    Object.entries(entry.headers).some(([ key, value ]) => actual.get(key) !== value)) return;

  return entry;
}

function homeEntry(name: ResourceName, consume: boolean) {
  if (typeof window === 'undefined' || !window.__homeRequests?.size ||
    ![ 'general:stats', 'general:homepage_blocks', 'general:homepage_txs' ].includes(name)) return;
  const url = buildUrl(name);
  if (cookies.get(cookies.NAMES.API_TEMP_TOKEN)) return;
  if (consume && window.__homeRequests.get(url)?.data === undefined) return;
  const headers = new Headers(getResourceParams(name).resource.headers);
  if (cookies.get(cookies.NAMES.SHOW_SCAM_TOKENS) === 'true') headers.set('show-scam-tokens', 'true');
  return getEntry(url, headers, consume);
}

// The frame can display the public rows while the full cards are loading.
// Leave the snapshot available for the query cache, including across a suspended render.
export function previewHomeRows<R extends 'general:homepage_blocks' | 'general:homepage_txs'>(name: R) {
  const entry = homeEntry(name, false);
  if (!entry) return;
  return {
    ready: entry.promise,
    read: () => matches(name, entry.data) ? entry.data as ResourcePayload<R> : undefined,
  };
}

// If parsing finished during startup, skip rendering the full list of placeholder entities.
export function initialHomeQuery<R extends ResourceName>(name: R, client?: QueryClient, enabled = true) {
  if (typeof window === 'undefined' || !window.__homeRequests?.size) return;
  // A passive reader can create an empty cache entry before the response arrives.
  // In that case initialData is ignored, so leave the response for the query function.
  if (client?.getQueryState([ name ])?.status === 'pending') return;
  const data = homeEntry(name, enabled)?.data;
  if (!matches(name, data)) return;

  // A slow first render can outlast the head's stale time before the observer subscribes.
  // Passive readers can seed the cache but leave this option for the first active observer too.
  return { initialData: () => data as ResourcePayload<R>, refetchOnMount: false };
}

export default function takeHomeRequest(name: ResourceName, url: string, headers: HeadersInit) {
  return getEntry(url, headers, true)?.promise.then(data => matches(name, data) ? data : undefined);
}
