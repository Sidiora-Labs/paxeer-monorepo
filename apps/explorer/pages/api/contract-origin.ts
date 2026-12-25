import type { NextApiRequest, NextApiResponse } from 'next';

import { getIncipioContractOrigin, getIncipioPoolsServerState, type FirstSeenOrigin } from 'lib/address/incipioPools';
import {
  apiOrigin, isIncipioPoolsComplete,
  refreshIncipioPools, waitForInitialIncipioPools,
} from 'lib/address/incipioPoolsServer';

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const HASH_RE = /^0x[0-9a-f]{64}$/;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_FIRST_SEEN = 500;
const MAX_CONCURRENT_READS = 4;

type FirstTransaction = { hash: string; block: number; index?: number } | undefined;
type FirstEvent = { hash: string; block: number; index?: number } | undefined;

const parseNumber = (value: unknown, radix = 10) => {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
  if (typeof value !== 'string' || !value) return;
  const number = Number.parseInt(value, radix);
  return Number.isSafeInteger(number) && number >= 0 ? number : undefined;
};

const parseIndex = (value: unknown) => {
  if (typeof value === 'number') return parseNumber(value);
  if (typeof value === 'string') return parseNumber(value, value.startsWith('0x') ? 16 : 10);
};

const timeoutJson = async<T>(url: string): Promise<T> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`data service ${ response.status }`);
    return await response.json() as T;
  } finally {
    clearTimeout(timeout);
  }
};

async function readFirstTransaction(address: string): Promise<FirstTransaction> {
  const origin = apiOrigin();
  if (!origin) throw new Error('data service origin unavailable');
  const url = `${ origin.replace(/\/$/, '') }/api/v2/addresses/${ address }/transactions`;
  const requestUrl = new URL(url);
  requestUrl.searchParams.set('sort', 'block_number');
  requestUrl.searchParams.set('order', 'asc');
  const body = await timeoutJson<{ items?: unknown }>(requestUrl.toString());
  if (!Array.isArray(body.items)) throw new Error('invalid transactions response');
  const item = body.items[0];
  if (item === undefined) return;
  if (!item || typeof item !== 'object') throw new Error('invalid first transaction');
  const value = item as { hash?: unknown; block_number?: unknown; transaction_index?: unknown; transactionIndex?: unknown };
  const hash = typeof value.hash === 'string' ? value.hash.toLowerCase() : '';
  const block = parseNumber(value.block_number);
  if (!HASH_RE.test(hash) || block === undefined) throw new Error('invalid first transaction');
  return { hash, block, index: parseIndex(value.transaction_index ?? value.transactionIndex) };
}

async function readFirstEvent(address: string, toBlock: number | 'latest'): Promise<FirstEvent> {
  const origin = apiOrigin();
  if (!origin) throw new Error('data service origin unavailable');
  const url = new URL(`${ origin.replace(/\/$/, '') }/api`);
  url.searchParams.set('module', 'logs');
  url.searchParams.set('action', 'getLogs');
  url.searchParams.set('address', address);
  url.searchParams.set('fromBlock', '0');
  url.searchParams.set('toBlock', String(toBlock));
  const body = await timeoutJson<{ result?: unknown }>(url.toString());
  if (Array.isArray(body.result) && body.result.length === 0) return;
  if (body.result == null) throw new Error('logs read refused');
  if (!Array.isArray(body.result)) throw new Error('invalid logs response');
  const item = body.result[0];
  if (!item || typeof item !== 'object') throw new Error('invalid first event');
  const value = item as { transactionHash?: unknown; blockNumber?: unknown; transactionIndex?: unknown; transaction_index?: unknown };
  const hash = typeof value.transactionHash === 'string' ? value.transactionHash.toLowerCase() : '';
  const block = typeof value.blockNumber === 'string' && value.blockNumber.startsWith('0x') ? parseNumber(value.blockNumber, 16) : undefined;
  if (!HASH_RE.test(hash) || block === undefined) throw new Error('invalid first event');
  return { hash, block, index: parseIndex(value.transactionIndex ?? value.transaction_index) };
}

async function readFirstSeen(address: string): Promise<FirstSeenOrigin> {
  const transaction = await readFirstTransaction(address);
  const event = await readFirstEvent(address, transaction?.block ?? 'latest');
  let first: FirstTransaction | FirstEvent = transaction;
  if (!first || (event && (event.block < first.block || (event.block === first.block &&
    (first.index === undefined || event.index === undefined || event.index < first.index))))) first = event;
  if (!first) return { kind: 'unknown' };
  return { kind: 'first_seen', transactionHash: first.hash };
}

function cacheFirstSeen(address: string, value: FirstSeenOrigin) {
  const state = getIncipioPoolsServerState();
  state.firstSeen.delete(address);
  state.firstSeen.set(address, value);
  while (state.firstSeen.size > MAX_FIRST_SEEN) state.firstSeen.delete(state.firstSeen.keys().next().value as string);
}

async function getFirstSeen(address: string): Promise<FirstSeenOrigin> {
  const state = getIncipioPoolsServerState();
  const cached = state.firstSeen.get(address);
  if (cached) return cached;
  const current = state.firstSeenReads.get(address);
  if (current) return current;
  if (state.firstSeenActive >= MAX_CONCURRENT_READS) throw new Error('origin read capacity exceeded');
  state.firstSeenActive++;
  const promise = readFirstSeen(address).then(value => {
    if (value.kind === 'first_seen') cacheFirstSeen(address, value);
    return value;
  }).finally(() => {
    state.firstSeenActive--;
    state.firstSeenReads.delete(address);
  });
  state.firstSeenReads.set(address, promise);
  return promise;
}

function noStore(res: NextApiResponse, status: number) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({ error: 'contract origin unavailable' });
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method && req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }
  const value = Array.isArray(req.query.address) ? req.query.address[0] : req.query.address;
  if (typeof value !== 'string' || !ADDRESS_RE.test(value.toLowerCase())) return res.status(400).json({ error: 'invalid address' });
  const address = value.toLowerCase();

  void refreshIncipioPools();
  await waitForInitialIncipioPools();
  if (!isIncipioPoolsComplete()) return noStore(res, 503);

  const created = getIncipioContractOrigin(address);
  if (created) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ kind: 'created', ...created });
  }

  try {
    const result = await getFirstSeen(address);
    res.setHeader('Cache-Control', result.kind === 'unknown' ? 'public, max-age=60' : 'public, max-age=300');
    return res.status(200).json(result);
  } catch {
    return noStore(res, 503);
  }
}
