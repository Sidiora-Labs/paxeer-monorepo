import {
  concatHex, decodeAbiParameters, encodeAbiParameters, getAddress, hexToBigInt,
  numberToHex, parseAbiParameters, zeroAddress, type Address, type Hash, type PublicClient,
} from 'viem';
import { PAXEER_BLOCK_MS } from '@/core/chain-timing';
import { EvidenceIntegrityError, type TradeContext } from './domain';
import type { TradeDeployment } from './providers';
import { inspectionCode } from './trade-inspection-code';

const inputs = parseAbiParameters('address, address, address, address[], address, address, uint256, bool, address, bytes, address, bytes, uint256');
export const inspectionResult = parseAbiParameters(
  '(uint256 chainId, uint256 height, bytes32[] hashes, bool registered, address owner, address token, uint256 tokenSize, uint8 decimals, uint8 usdlDecimals, address optical, bytes32 opticalHash, bytes[6] limits, uint256 allowance, uint256 balance, uint256 output, uint256 actionGas, uint256 nextGas)',
);
const labels = [
  'Cooldown (seconds)', 'Max wallet (bps)', 'Max buy at launch (bps)',
  'Launch protection (blocks)', 'Buy tax (bps)', 'Sell tax (bps)',
];

export const implementationSlot =
  '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc' as const;

export function assertImplementation(slot: Hash | undefined, expected: Address) {
  if (!slot || slot.slice(-40).toLowerCase() !== expected.slice(2).toLowerCase())
    throw new EvidenceIntegrityError('deployment_implementation_mismatch');
}

// Legacy nodes read each ERC-1967 slot at the exact simulated height.
export async function verifySlots(client: PublicClient, deployment: TradeDeployment, blockNumber: bigint) {
  await Promise.all(deployment.pins.map(async pin => {
    if (!pin.implementation) return;
    const slot = await client.getStorageAt({ address: pin.address, blockNumber, slot: implementationSlot });
    assertImplementation(slot, pin.implementation);
  }));
}

// Scoped viem clients share the transport, even across panel remounts.
const withoutOverrides = new WeakSet<PublicClient['transport']>();

// Read NUMBER and the implementation word in the same EVM execution.
// Overriding just code preserves the proxy's storage, as in ReviewBalances.
const slotAtHead = concatHex(['0x436000527f', implementationSlot, '0x5460205260406000f3']);

export async function reviewSlots(client: PublicClient, deployment: TradeDeployment) {
  if (withoutOverrides.has(client.transport)) return;
  const heights = await Promise.all(deployment.pins.filter(pin => pin.implementation).map(async pin => {
    const result = await client.request({
      method: 'eth_call',
      params: [{ to: pin.address }, 'latest', { [pin.address]: { code: slotAtHead } }],
    }, { retryCount: 0, dedupe: false });
    const [height, slot] = decodeAbiParameters(parseAbiParameters('uint256,bytes32'), result);
    assertImplementation(slot, pin.implementation!);
    return height;
  }));
  return heights.every(height => height === heights[0]) ? heights[0] : undefined;
}

export function unsupportedOverride(error: unknown) {
  // Only inspect RPC errors. The outer viem message includes request details.
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    const { code, message } = cause as Error & { code?: number };
    if (code === 3 || /revert/i.test(message)) return false;
    if (code === -32601 || code === -32004) return true;
    if (code !== undefined && /state[ _-]?overrides?|too many (?:arguments|parameters)|(?:third|3rd) (?:argument|parameter)|(?:argument|parameter) (?:2|3)\b|expected (?:at most )?2 (?:arguments|parameters)/i.test(message))
      return true;
  }
  return false;
}

// Allow the next head and its parallel reads to finish (two block intervals).
export function freshProof(sampledAt?: number) {
  return sampledAt !== undefined && Date.now() - sampledAt <= 2 * PAXEER_BLOCK_MS;
}

export class ReviewUnsupported extends Error {}

export async function inspectTrade(
  client: PublicClient,
  deployment: TradeDeployment,
  pool: Address,
  order?: { blockNumber: bigint } | {
    context: TradeContext;
    simulation: { to: Address; data: Hash };
    reviewBps?: number;
    next?: { to: Address; data: Hash };
    hasVerifiedSlots?: (height: bigint) => boolean | Promise<boolean>;
    slots?: { height: bigint; verified: Promise<boolean>; sampledAt?: number };
  },
  staticRead?: { response?: Hash },
) {
  const { registry, usdl, pins, quoter, spender } = deployment;
  const proxies = pins.filter(pin => pin.implementation);
  const targets = [...pins.map(pin => pin.address), ...proxies.map(pin => pin.implementation!)];
  const press = order && 'context' in order ? order : undefined;
  const pinned = order && 'blockNumber' in order ? order.blockNumber : undefined;
  const sender = press && getAddress(press.context.sender);
  const data = (simulate: boolean) => concatHex([inspectionCode, encodeAbiParameters(inputs, [
    registry, pool, usdl, targets, quoter, deployment.callerPayment ? zeroAddress : spender,
    press?.context.inputRaw ?? 0n, press?.context.isBuy ?? false,
    simulate && press ? press.simulation.to : zeroAddress,
    simulate && press ? press.simulation.data : '0x',
    simulate && press?.next ? press.next.to : zeroAddress,
    simulate && press?.next ? press.next.data : '0x',
    BigInt(press?.reviewBps ?? 0),
  ])]);
  const prepared = press?.slots;
  // Pin only a live head observation. Never infer freshness from quote age.
  let block = pinned ?? (prepared && freshProof(prepared.sampledAt) ? prepared.height : undefined);
  const options = { retryCount: 0, dedupe: false };
  const read = async () => {
    if (sender && press) {
      if (!withoutOverrides.has(client.transport)) {
        try {
          return await client.request({
            method: 'eth_call',
            params: [{ from: sender, to: sender, data: '0x' },
              block === undefined ? 'latest' : numberToHex(block), { [sender]: { code: data(true) } }],
          }, options);
        } catch (error) {
          if (!unsupportedOverride(error)) throw error;
          withoutOverrides.add(client.transport);
        }
      }
      if (press.reviewBps) throw new ReviewUnsupported();
      // Legacy nodes run the constructor reads and exact call independently.
      block ??= await client.getBlockNumber({ cacheTime: 0 });
      const tag = numberToHex(block);
      const [response] = await Promise.all([
        client.request({ method: 'eth_call', params: [{ from: sender, data: data(false) }, tag] }, options),
        client.request({ method: 'eth_call', params: [{ from: sender, ...press.simulation }, tag] }, options),
      ]);
      return response;
    }
    if (!order && staticRead?.response) return staticRead.response;
    const [response] = await Promise.all([
      client.request({
        method: 'eth_call',
        params: [{ data: data(false) }, pinned === undefined ? 'latest' : numberToHex(pinned)],
      }, options),
      pinned !== undefined && verifySlots(client, deployment, pinned),
    ]);
    if (!order && staticRead) staticRead.response = response;
    return response;
  };
  let verifiedHeight = pinned;
  const decode = (data: Hash) => press?.reviewBps
    ? decodeAbiParameters([...inspectionResult, ...parseAbiParameters('uint256,uint256')] as const, data)
    : [decodeAbiParameters(inspectionResult, data)[0], 0n, 0n] as const;
  let [result, fee, impact] = decode(await read());
  // Discard a sender simulation that raced ahead of our sampled head. Retry
  // once pinned to the observed successor, still requiring matching slots.
  if (press?.slots && block === press.slots.height && result.chainId === 125n && result.height === block + 1n) {
    block = result.height;
    const [response] = await Promise.all([read(), verifySlots(client, deployment, block)]);
    verifiedHeight = block;
    [result, fee, impact] = decode(response);
  }
  const { chainId, height, hashes, registered, owner, token, tokenSize, decimals, usdlDecimals, optical, opticalHash, limits } = result;
  if (chainId !== 125n) throw new EvidenceIntegrityError('wrong_chain');
  if (block !== undefined && block !== height) throw new EvidenceIntegrityError('wrong_inspection_block');
  if (pins.some((pin, index) => hashes[index] !== pin.runtimeHash))
    throw new EvidenceIntegrityError('deployment_code_mismatch');
  if (proxies.some((pin, index) => !pin.implementationHash || hashes[pins.length + index] !== pin.implementationHash))
    throw new EvidenceIntegrityError('deployment_implementation_code_mismatch');
  if (!registered || owner !== getAddress(pool)) throw new Error('unregistered_pool_token');
  if (!tokenSize || usdlDecimals !== 6 || decimals > 77) throw new Error('invalid_asset_identity');
  if (verifiedHeight !== height && !(await press?.hasVerifiedSlots?.(height)) && !(prepared?.height === height && await prepared.verified))
    await verifySlots(client, deployment, height);
  return {
    fee, impact, actionGas: result.actionGas, nextGas: result.nextGas,
    token, optical, decimals, usdlDecimals, blockNumber: height,
    poolId: `0x${pool.slice(2).toLowerCase().padStart(64, '0')}` as Hash,
    opticalRevision: optical === zeroAddress ? 'none' : opticalHash,
    restrictions: optical === zeroAddress ? ['No trading limits'] : labels.map((label, i) =>
      `${label}: ${limits[i] === '0x' ? 'unknown' : hexToBigInt(limits[i])}`),
    allowance: result.allowance, balance: result.balance, output: result.output,
  };
}
