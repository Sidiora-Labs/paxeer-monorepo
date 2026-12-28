import type { SpendReview } from './spend';
import { SpendRefusal, spendRefusal } from '@/core/wallet-sdk/spend-refusal';
import {
  decodeFunctionData, encodeFunctionData, erc20Abi, isAddress, isHash, keccak256,
  maxUint256, parseAbi, stringToHex, type Address, type Hex,
} from 'viem';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';
import type { SigningSession, TxRequest } from './sdk';

type Call = { to: Address; data: Hex };
type Pair = [Call, Call];
type Receipt = { transactionHash: Hex; blockHash: Hex; blockNumber: Hex; status: '0x0' | '0x1' };
type Batch = {
  id: string;
  calls: Pair;
  started: number;
  hashes: Hex[];
  receipts: Receipt[];
  status: number;
  dispatching: boolean;
  reviewFirst?: boolean;
};
type Signer = { address: Address; binding: SigningSession; review?: SpendReview };

// Only the embedded provider sends during a status read. A lookup for an
// extension (or an unrelated confirmation) must keep its normal timeout.
const dispatches = new Set<string>();
export function dispatchingPayment(id: string) { return dispatches.has(id); }
type Rpc = (method: string, params: unknown) => Promise<unknown>;

const router = parseAbi([
  'function buy(address,uint256,uint256,uint256)',
  'function sell(address,uint256,uint256,uint256)',
  'function swapTokenForToken(address,address,uint256,uint256,uint256)',
  'function createMarket(string,string,uint8,address)',
  'function multicall(bytes[])',
]);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const invalid = () => Object.assign(new Error('Expected a Paxeer spending grant followed by one router action.'), { code: -32602 });

export type ApprovalDeployment = Readonly<{ router: Address; spender: Address; usdl: Address }>;

function validate(calls: unknown, deployment: ApprovalDeployment): asserts calls is Pair {
  if (!Array.isArray(calls) || calls.length !== 2 || calls.some(call =>
    !call || Object.keys(call).some(key => key !== 'to' && key !== 'data') ||
    !isAddress(call.to, { strict: false }) || !/^0x(?:[\da-f]{2}){4,4096}$/i.test(call.data))) throw invalid();
  const [grant, action] = calls;
  const spender = deployment.spender;
  if (!same(action.to, deployment.router) || !same(grant.data, encodeFunctionData({
    abi: erc20Abi, functionName: 'approve', args: [spender, maxUint256],
  }))) throw invalid();
  const decoded = decodeFunctionData({ abi: router, data: action.data });
  if (decoded.functionName === 'swapTokenForToken') {
    if (!same(decoded.args[0], grant.to)) throw invalid();
  } else if (decoded.functionName !== 'sell' && !same(grant.to, deployment.usdl)) throw invalid();
  if (decoded.functionName === 'multicall') {
    const [inner] = decoded.args;
    if (inner.length !== 2 || decodeFunctionData({ abi: router, data: inner[0] }).functionName !== 'createMarket' ||
        decodeFunctionData({ abi: router, data: inner[1] }).functionName !== 'buy') throw invalid();
  }
}

function refused(error: unknown) {
  const e = error as { code?: number | string; status?: number };
  // The SDK can also raise SESSION_CHANGED *after* broadcast.
  return e?.code !== 'SESSION_CHANGED' && (e?.code === 4001 || [400, 401, 403, 422].includes(e?.status ?? 0));
}

// Serialize the check and durable reservation across tabs, including a reload
// racing a late SDK response. A missing response must never trigger another send.
let turn = Promise.resolve();
async function exclusive<T>(key: string, run: () => Promise<T>): Promise<T> {
  if (globalThis.navigator?.locks) return await navigator.locks.request(key, run);
  const next = turn.then(run);
  turn = next.then(() => {}, () => {});
  return next;
}

export function approvalBatches(
  rpc: Rpc,
  send: (tx: TxRequest, address: Address, binding: SigningSession, review?: SpendReview) => Promise<Hex>,
  deployment: ApprovalDeployment = {
    router: CORE_DEPLOYMENT.router, spender: CORE_DEPLOYMENT.launchpadPrecompile, usdl: CORE_DEPLOYMENT.usdl,
  },
) {
  const live = new Map<string, Signer>();
  const keyFor = ({ address, binding }: Signer) =>
    'paxeer:125:batch:' + keccak256(stringToHex(JSON.stringify([binding.userId, address])));
  const commitment = (key: string, batch: Batch) =>
    keccak256(stringToHex(JSON.stringify([key, batch.id, batch.started, batch.calls, ...(batch.reviewFirst ? [true] : [])])));
  function save(key: string, batch: Batch) {
    localStorage.setItem(key + ':' + batch.id, JSON.stringify(batch));
  }
  function release(key: string, batch: Batch) {
    live.delete(batch.id);
    try {
      if (localStorage.getItem(key) === batch.id && sessionStorage.getItem(key) === commitment(key, batch))
        sessionStorage.removeItem(key);
    } catch { /* Cleanup cannot change a terminal wallet result. */ }
  }
  function load(key: string, id: string): Batch {
    const batch = JSON.parse(localStorage.getItem(key + ':' + id) ?? 'null');
    if (!batch || batch.id !== id || !Array.isArray(batch.hashes) || !batch.hashes.every(isHash) ||
        !Array.isArray(batch.receipts) || batch.hashes.length > 2 || batch.receipts.length > batch.hashes.length)
      throw new Error('Unknown wallet batch.');
    validate(batch.calls, deployment);
    return batch;
  }
  async function dispatch(key: string, batch: Batch, signer: Signer) {
    signer.binding.assertCurrent();
    const call = batch.calls[batch.hashes.length];
    batch.dispatching = true;
    save(key, batch);
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const binding: SigningSession = {
      ...signer.binding,
      assertCurrent() {
        signal.throwIfAborted();
        signer.binding.assertCurrent();
      },
      batch: {
        signal,
        waitingForUser(waiting) {
          clearTimeout(timer);
          if (!waiting && !signal.aborted)
            timer = setTimeout(() => controller.abort(new Error('Wallet answer lost.')), 60000);
        },
      },
    };
    dispatches.add(batch.id);
    try {
      if (batch.reviewFirst && !signer.review) throw new SpendRefusal('Review the payment again.');
      // The same deadline covers the nonce wait and fetch. Race the signal
      // as well, since a stalled wallet may never reach or honor fetch.
      const timeout = new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      binding.batch!.waitingForUser(false);
      batch.hashes.push(await Promise.race([
        send({ to: call.to, data: call.data, chainId: 125 }, signer.address, binding, signer.review),
        timeout,
      ]));
    } catch (error) {
      const spend = spendRefusal(error);
      if (signal.aborted) throw error; // Keep the durable reservation, never replay.
      if (!spend && !refused(error)) return; // Ambiguous submission stays reserved.
      batch.status = batch.hashes.length ? 600 : 400;
      if (spend) {
        batch.dispatching = false;
        try { save(key, batch); } catch { /* The prior reservation still prevents replay. */ }
        release(key, batch);
        throw error;
      }
    } finally {
      clearTimeout(timer);
      dispatches.delete(batch.id);
    }
    batch.dispatching = false;
    save(key, batch);
  }
  async function start(calls: unknown, signer: Signer) {
    validate(calls, deployment);
    const key = keyFor(signer);
    return exclusive(key, async () => {
      signer.binding.assertCurrent();
      const prior = localStorage.getItem(key);
      if (prior) {
        const previous = load(key, prior);
        if (previous.status === 100) {
          if (!signer.review && !previous.reviewFirst && JSON.stringify(previous.calls) === JSON.stringify(calls)) return { id: prior };
          throw new Error('Check the pending wallet batch before placing another order.');
        }
      }
      const id = 'paxeer-' + crypto.randomUUID();
      const batch: Batch = { id, calls, started: Date.now(), hashes: [], receipts: [], status: 100, dispatching: false, reviewFirst: !!signer.review };
      sessionStorage.setItem(key, commitment(key, batch));
      save(key, batch);
      localStorage.setItem(key, id);
      live.set(id, signer);
      await dispatch(key, batch, signer);
      return { id };
    });
  }
  async function advance(key: string, batch: Batch, signer: Signer) {
    if (batch.dispatching || batch.status !== 100) return;
    const hash = batch.hashes[batch.receipts.length];
    if (!hash) return;
    const receipt = await rpc('eth_getTransactionReceipt', [hash]) as Receipt | null;
    if (!receipt || !isHash(receipt.blockHash) || !/^0x[\da-f]+$/i.test(receipt.blockNumber) ||
        receipt.transactionHash !== hash || !['0x0', '0x1'].includes(receipt.status)) return;
    const first = batch.receipts.length === 0;
    if (first && receipt.status === '0x1') {
      const grant = batch.calls[0];
      const [tx, block, allowance] = await Promise.all([
        rpc('eth_getTransactionByHash', [hash]) as Promise<{from: string; to: string; input: string; hash: Hex; chainId: Hex}>,
        rpc('eth_getBlockByNumber', [receipt.blockNumber, false]) as Promise<{hash: Hex}>,
        rpc('eth_call', [{ to: grant.to, data: encodeFunctionData({ abi: erc20Abi, functionName: 'allowance',
          args: [signer.address, deployment.spender] }) }, receipt.blockNumber]),
      ]);
      if (block?.hash !== receipt.blockHash || tx?.hash !== hash || Number(tx.chainId) !== 125 ||
          !same(tx.from, signer.address) || !same(tx.to, grant.to) || !same(tx.input, grant.data)) return;
      if (typeof allowance !== 'string' || BigInt(allowance) !== maxUint256) batch.status = 500;
    }
    batch.receipts.push(receipt);
    if (receipt.status === '0x0') batch.status = first ? 500 : 600;
    else if (!first) batch.status = 200;
    else if (batch.status === 100) {
      // Only the originating tab may continue a recent, unchanged intent.
      // A different tab can observe it, never authorize the second send.
      if (sessionStorage.getItem(key) !== commitment(key, batch)) return;
      if (Date.now() - batch.started >= 30000 || Date.now() < batch.started) batch.status = 600;
      else {
        await dispatch(key, batch, signer);
        return;
      }
    }
    save(key, batch);
  }
  async function status(id: unknown, current: () => Promise<Signer>) {
    if (typeof id !== 'string' || !/^paxeer-[\da-f-]{36}$/.test(id)) throw invalid();
    const signer = live.get(id) ?? await current();
    const key = keyFor(signer);
    return exclusive(key, async () => {
      signer.binding.assertCurrent();
      const batch = load(key, id);
      await advance(key, batch, signer);
      signer.binding.assertCurrent();
      if (batch.status !== 100) release(key, batch);
      return { version: '2.0.0', id, chainId: '0x7d', atomic: false, status: batch.status, receipts: batch.receipts };
    });
  }
  return { start, status };
}
