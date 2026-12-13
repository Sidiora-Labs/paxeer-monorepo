import {
  concatHex, decodeAbiParameters, encodeAbiParameters, getAddress, hexToBigInt,
  numberToHex, parseAbiParameters, zeroAddress, type Address, type Hash, type PublicClient,
} from 'viem';
import { EvidenceIntegrityError, type TradeContext } from './domain';
import type { TradeDeployment } from './providers';
import { inspectionCode } from './trade-inspection-code';

const inputs = parseAbiParameters('address, address, address, address[], address, address, uint256, bool, address, bytes');
export const inspectionResult = parseAbiParameters(
  '(uint256 chainId, uint256 height, bytes32[] hashes, bool registered, address owner, address token, uint256 tokenSize, uint8 decimals, uint8 usdlDecimals, address optical, bytes32 opticalHash, bytes[6] limits, uint256 allowance, uint256 balance, uint256 output)',
);
const labels = [
  'Cooldown (seconds)', 'Max wallet (bps)', 'Max buy at launch (bps)',
  'Launch protection (blocks)', 'Buy tax (bps)', 'Sell tax (bps)',
];

export const implementationSlot =
  '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc' as const;

// The EVM cannot SLOAD another contract's ERC-1967 slot. Prepare these
// proofs during review and accept them only at the simulated height.
export async function verifySlots(client: PublicClient, deployment: TradeDeployment, blockNumber: bigint) {
  await Promise.all(deployment.pins.map(async pin => {
    if (!pin.implementation) return;
    const slot = await client.getStorageAt({ address: pin.address, blockNumber, slot: implementationSlot });
    if (!slot || slot.slice(-40).toLowerCase() !== pin.implementation.slice(2).toLowerCase())
      throw new EvidenceIntegrityError('deployment_implementation_mismatch');
  }));
}

export async function inspectTrade(
  client: PublicClient,
  deployment: TradeDeployment,
  pool: Address,
  order?: { blockNumber: bigint } | {
    context: TradeContext;
    simulation: { to: Address; data: Hash };
    slots?: { height: bigint; verified: Promise<boolean> };
  },
) {
  const { registry, usdl, pins, quoter, spender } = deployment;
  const proxies = pins.filter(pin => pin.implementation);
  const targets = [...pins.map(pin => pin.address), ...proxies.map(pin => pin.implementation!)];
  const press = order && 'context' in order ? order : undefined;
  const pinned = order && 'blockNumber' in order ? order.blockNumber : undefined;
  const sender = press && getAddress(press.context.sender);
  const data = concatHex([inspectionCode, encodeAbiParameters(inputs, [
    registry, pool, usdl, targets, quoter, deployment.callerPayment ? zeroAddress : spender,
    press?.context.inputRaw ?? 0n, press?.context.isBuy ?? false,
    press?.simulation.to ?? zeroAddress, press?.simulation.data ?? '0x',
  ])]);
  const prepared = press?.slots;
  const [response] = await Promise.all([
    sender ? client.request({
      method: 'eth_call',
      params: [{ from: sender, to: sender, data: '0x' }, 'latest', { [sender]: { code: data } }],
    }, { retryCount: 0, dedupe: false }) : client.request({
      method: 'eth_call',
      params: [{ data }, pinned === undefined ? 'latest' : numberToHex(pinned)],
    }, { retryCount: 0, dedupe: false }),
    pinned !== undefined && verifySlots(client, deployment, pinned),
  ]);
  const [result] = decodeAbiParameters(inspectionResult, response);
  const { chainId, height, hashes, registered, owner, token, tokenSize, decimals, usdlDecimals, optical, opticalHash, limits } = result;
  if (chainId !== 125n) throw new EvidenceIntegrityError('wrong_chain');
  if (pinned !== undefined && pinned !== height) throw new EvidenceIntegrityError('wrong_inspection_block');
  if (pins.some((pin, index) => hashes[index] !== pin.runtimeHash))
    throw new EvidenceIntegrityError('deployment_code_mismatch');
  if (proxies.some((pin, index) => !pin.implementationHash || hashes[pins.length + index] !== pin.implementationHash))
    throw new EvidenceIntegrityError('deployment_implementation_code_mismatch');
  if (!registered || owner !== getAddress(pool)) throw new Error('unregistered_pool_token');
  if (!tokenSize || usdlDecimals !== 6 || decimals > 77) throw new Error('invalid_asset_identity');
  if (pinned === undefined && !(prepared?.height === height && await prepared.verified))
    await verifySlots(client, deployment, height);
  return {
    token, optical, decimals, usdlDecimals, blockNumber: height,
    poolId: `0x${pool.slice(2).toLowerCase().padStart(64, '0')}` as Hash,
    opticalRevision: optical === zeroAddress ? 'none' : opticalHash,
    restrictions: optical === zeroAddress ? ['No trading limits'] : labels.map((label, i) =>
      `${label}: ${limits[i] === '0x' ? 'unknown' : hexToBigInt(limits[i])}`),
    allowance: result.allowance, balance: result.balance, output: result.output,
  };
}
