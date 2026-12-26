import { hexToBytes } from '@noble/hashes/utils.js';
import { ChainIdError, HeaderError, checkChainId } from './header.js';
import type { HeaderSource } from './resolve.js';

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_HEIGHT = (1n << 63n) - 1n;

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new HeaderError('Expected an EVM RPC object');
  return value as Record<string, unknown>;
}

function quantity(value: unknown, max: bigint): bigint {
  if (typeof value !== 'string' || !/^0x[1-9a-fA-F][0-9a-fA-F]{0,15}$/.test(value))
    throw new HeaderError('Expected a positive EVM hex quantity');
  const n = BigInt(value);
  if (n > max) throw new HeaderError('EVM quantity out of range');
  return n;
}

async function readJson(response: Response) {
  if (!response.ok) throw new HeaderError(`EVM header RPC HTTP status ${response.status}`);
  if (!response.body) throw new HeaderError('Missing EVM header response');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let data = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > MAX_BYTES) {
      await reader.cancel();
      throw new HeaderError('EVM header response too large');
    }
    data += decoder.decode(value, { stream: true });
  }
  return record(JSON.parse(data + decoder.decode()));
}

/** Trust an independent Paxeer EVM endpoint for the tip, state roots and time. */
export function evmHeaders(
  url: string,
  { chainId, evmChainId = 125 }: { chainId: string; evmChainId?: number | bigint }
): Required<HeaderSource> {
  checkChainId(chainId, chainId);
  if (
    !(typeof evmChainId === 'bigint' || Number.isSafeInteger(evmChainId)) ||
    evmChainId <= 0 || evmChainId > MAX_HEIGHT
  ) throw new ChainIdError();
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:')
    throw new HeaderError('Expected an HTTP or HTTPS header RPC');

  const latest = Symbol('latest');
  async function read(height: bigint | typeof latest, signal?: AbortSignal) {
    if (height !== latest && (typeof height !== 'bigint' || height <= 0n || height > MAX_HEIGHT))
      throw new HeaderError('Invalid header height');
    const controller = new AbortController();
    const request = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(new HeaderError('EVM header timed out')), 15_000);
    async function rpc(method: string, params: unknown[] = []) {
      const response = await fetch(url, {
        method: 'POST',
        cache: 'no-store',
        redirect: 'error',
        signal: request,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const reply = await readJson(response);
      if (reply.jsonrpc !== '2.0' || reply.id !== 1 || 'error' in reply || !('result' in reply))
        throw new HeaderError(`Invalid ${method} response`);
      return reply.result;
    }
    try {
      request.throwIfAborted();
      const blockAt = (h: bigint) => rpc('eth_getBlockByNumber', [`0x${h.toString(16)}`, false]);
      const [network, value] = await Promise.all([
        rpc('eth_chainId'),
        height === latest ? rpc('eth_blockNumber') : blockAt(height),
      ]);
      if (quantity(network, MAX_HEIGHT) !== BigInt(evmChainId)) throw new ChainIdError();
      const target = height === latest ? quantity(value, MAX_HEIGHT) : height;
      const block = record(height === latest ? await blockAt(target) : value);
      if (quantity(block.number, MAX_HEIGHT) !== target)
        throw new HeaderError('EVM RPC returned the wrong header height');
      const root = block.stateRoot;
      if (typeof root !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(root) || /^0x0+$/.test(root))
        throw new HeaderError('Expected a nonzero 32-byte stateRoot');
      // Unix seconds, allowing five minutes for local clock skew.
      const time = quantity(block.timestamp, BigInt(Math.floor(Date.now() / 1000) + 300));
      return { height: target, appHash: hexToBytes(root.slice(2)), time };
    } catch (error) {
      request.throwIfAborted();
      if (error instanceof HeaderError) throw error;
      throw new HeaderError('Cannot read EVM header', error);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  return {
    chainId,
    rpc: { origin: endpoint.origin, kind: 'evm' },
    async latestCommit(signal) {
      const { height, appHash } = await read(latest, signal);
      return { height, appHash };
    },
    async appHashAt(height, signal) {
      return (await read(height, signal)).appHash;
    },
    async timeAt(height, signal) {
      return (await read(height, signal)).time;
    },
  };
}
