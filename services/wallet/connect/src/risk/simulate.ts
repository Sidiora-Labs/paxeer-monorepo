import { decodeErrorResult } from 'viem';
import type { Simulation } from './index.js';
import type { Transaction } from './requests.js';

export const RPC_TIMEOUT_MS = 3_000;
const address = /^0x[0-9a-f]{40}$/i;
const bytes = /^0x(?:[0-9a-f]{2})*$/i;
const quantity = /^0x(?:0|[1-9a-f][0-9a-f]*)$/i;

function prepareTransaction(input: Transaction, owner: string, chainId: number): Transaction {
  if (!address.test(owner) || (input.from !== undefined &&
    (typeof input.from !== 'string' || input.from.toLowerCase() !== owner.toLowerCase()))) {
    throw new Error('Transaction account does not match the active account.');
  }
  if (input.chainId !== undefined && BigInt(input.chainId as string) !== BigInt(chainId)) {
    throw new Error('Transaction chain does not match the requested chain.');
  }
  const tx: Transaction = { from: owner };
  if (input.to !== undefined && input.to !== null) {
    if (typeof input.to !== 'string' || !address.test(input.to)) throw new Error('Invalid transaction recipient.');
    tx.to = input.to;
  }
  const data = input.data ?? input.input;
  if (input.data !== undefined && input.input !== undefined && input.data !== input.input) {
    throw new Error('Conflicting transaction data.');
  }
  if (data !== undefined) {
    if (typeof data !== 'string' || !bytes.test(data)) throw new Error('Invalid transaction data.');
    tx.data = data;
  }
  if (!tx.to && !data) throw new Error('Transaction recipient or deployment data is required.');
  for (const key of ['value', 'gas', 'gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'nonce', 'type']) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !/^(?:0x[0-9a-f]+|[0-9]+)$/i.test(value)) {
      throw new Error('Invalid transaction quantity.');
    }
    const amount = BigInt(value);
    if (amount >= 1n << 256n) throw new Error('Invalid transaction quantity.');
    tx[key] = `0x${amount.toString(16)}`;
  }
  if (input.accessList !== undefined) {
    if (!Array.isArray(input.accessList) || !input.accessList.every(entry => entry &&
      typeof entry.address === 'string' && address.test(entry.address) && Array.isArray(entry.storageKeys) &&
      entry.storageKeys.every((key: unknown) => typeof key === 'string' && /^0x[0-9a-f]{64}$/i.test(key)))) {
      throw new Error('Invalid transaction access list.');
    }
    tx.accessList = input.accessList;
  }
  return tx;
}

function rpcError(error: { code?: unknown; data?: unknown; message?: unknown }): Error {
  if (typeof error.data === 'string' && bytes.test(error.data)) {
    try {
      const decoded = decodeErrorResult({ data: error.data as `0x${string}` });
      if (decoded.errorName === 'Error') {
        const reason = String(decoded.args[0]).replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 256);
        return new Error(reason ? `Transaction reverted: ${reason}` : 'Transaction reverted.');
      }
      if (decoded.errorName === 'Panic') return new Error('Transaction reverted with a panic.');
    } catch { /* Custom errors have no known ABI here. */ }
  }
  return new Error(error.code === 3 || (typeof error.message === 'string' && /revert/i.test(error.message))
    ? 'Transaction reverted.' : 'RPC request failed.');
}

export async function simulateTransaction(input: Transaction, options: {
  rpcUrl: string;
  owner: string;
  chainId: number;
  recipients?: readonly string[];
  timeoutMs?: number;
}): Promise<{ simulation: Simulation; contractTransfer: boolean }> {
  let tx: Transaction;
  try { tx = prepareTransaction(input, options.owner, options.chainId); }
  catch { return { simulation: { ok: false, gas: '0', revert_reason: 'Invalid transaction parameters.' }, contractTransfer: false }; }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? RPC_TIMEOUT_MS);
  let id = 0;
  async function rpc(method: string, params: unknown[]): Promise<unknown> {
    const requestId = ++id;
    let response: Response;
    try {
      response = await fetch(options.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }), signal: controller.signal,
        redirect: 'error' });
    } catch { throw new Error(controller.signal.aborted ? 'RPC request timed out.' : 'RPC request failed.'); }
    if (!response.ok) throw new Error('RPC request failed.');
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error(controller.signal.aborted ? 'RPC request timed out.' : 'Invalid RPC response.'); }
    if (!payload || payload.jsonrpc !== '2.0' || payload.id !== requestId) throw new Error('Invalid RPC response.');
    if (payload.error && typeof payload.error === 'object') throw rpcError(payload.error);
    if (!Object.hasOwn(payload, 'result')) throw new Error('Invalid RPC response.');
    return payload.result;
  }
  try {
    const chain = await rpc('eth_chainId', []);
    if (typeof chain !== 'string' || !quantity.test(chain) || BigInt(chain) !== BigInt(options.chainId)) {
      throw new Error('RPC chain does not match the requested chain.');
    }
    const results = await Promise.allSettled([
      rpc('eth_call', [tx, 'latest']).then(result => {
        if (typeof result !== 'string' || !bytes.test(result)) throw new Error('Invalid RPC call result.');
        return result;
      }),
      rpc('eth_estimateGas', [tx, 'latest']).then(result => {
        if (typeof result !== 'string' || !quantity.test(result) || BigInt(result) === 0n) throw new Error('Invalid RPC gas estimate.');
        return BigInt(result).toString();
      }),
      ...(options.recipients ?? []).map(recipient => rpc('eth_getCode', [recipient, 'latest']).then(result => {
        if (typeof result !== 'string' || !bytes.test(result)) throw new Error('Invalid RPC code result.');
        return result !== '0x';
      })),
    ]);
    const estimate = results[1]!;
    const gas = estimate.status === 'fulfilled' ? String(estimate.value) : '0';
    const failure = results.find(result => result.status === 'rejected');
    const contractTransfer = results.slice(2).some(result => result.status === 'fulfilled' && result.value === true);
    return { simulation: failure?.status === 'rejected'
      ? { ok: false, gas, revert_reason: (failure.reason as Error).message }
      : { ok: true, gas }, contractTransfer };
  } catch (error) {
    return { simulation: { ok: false, gas: '0', revert_reason: (error as Error).message }, contractTransfer: false };
  } finally { clearTimeout(timer); controller.abort(); }
}
