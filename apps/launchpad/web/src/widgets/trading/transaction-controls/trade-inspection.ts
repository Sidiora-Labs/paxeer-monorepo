import {
  concatHex, decodeAbiParameters, encodeAbiParameters, getAddress, hexToBigInt,
  numberToHex, parseAbiParameters, zeroAddress, type Address, type Hash, type PublicClient,
} from 'viem';
import { EvidenceIntegrityError, type TradeContext } from './domain';
import type { TradeDeployment } from './providers';
import { inspectionCode } from './trade-inspection-code';

const inputs = parseAbiParameters('address, address, address, address[], address, address, uint256, bool');
export const inspectionResult = parseAbiParameters(
  '(uint256 chainId, uint256 height, bytes32[] hashes, bool registered, address owner, address token, uint256 tokenSize, uint8 decimals, uint8 usdlDecimals, address optical, bytes32 opticalHash, bytes[6] limits, uint256 allowance, uint256 balance, uint256 output)',
);
const labels = [
  'Cooldown (seconds)', 'Max wallet (bps)', 'Max buy at launch (bps)',
  'Launch protection (blocks)', 'Buy tax (bps)', 'Sell tax (bps)',
];

export const implementationSlot =
  '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc' as const;

export async function inspectTrade(
  client: PublicClient,
  deployment: TradeDeployment,
  pool: Address,
  order?: { context?: TradeContext; blockNumber: bigint },
) {
  const { registry, usdl, pins, quoter, spender } = deployment;
  const proxies = pins.filter(pin => pin.implementation);
  const targets = [...pins.map(pin => pin.address), ...proxies.map(pin => pin.implementation!)];
  const data = concatHex([inspectionCode, encodeAbiParameters(inputs, [
    registry, pool, usdl, targets, quoter, deployment.callerPayment ? zeroAddress : spender,
    order?.context?.inputRaw ?? 0n, order?.context?.isBuy ?? false,
  ])]);
  // EXTCODEHASH covers runtime and implementation code. The EVM cannot
  // SLOAD another contract's ERC-1967 slot, so read it at the same height.
  const slots = (blockNumber: bigint) => Promise.all(proxies.map(async pin => {
    const slot = await client.getStorageAt({ address: pin.address, blockNumber, slot: implementationSlot });
    if (!slot || slot.slice(-40).toLowerCase() !== pin.implementation!.slice(2).toLowerCase())
      throw new EvidenceIntegrityError('deployment_implementation_mismatch');
  }));
  const [response] = await Promise.all([
    client.request({
      method: 'eth_call',
      params: [
        { data, ...(order?.context && { from: getAddress(order.context.sender) }) },
        order ? numberToHex(order.blockNumber) : 'latest',
      ],
    }, { retryCount: 0, dedupe: false }),
    order && slots(order.blockNumber),
  ]);
  const [result] = decodeAbiParameters(inspectionResult, response);
  const { chainId, height, hashes, registered, owner, token, tokenSize, decimals, usdlDecimals, optical, opticalHash, limits } = result;
  if (chainId !== 125n) throw new EvidenceIntegrityError('wrong_chain');
  if (order && order.blockNumber !== height) throw new EvidenceIntegrityError('wrong_inspection_block');
  if (pins.some((pin, index) => hashes[index] !== pin.runtimeHash))
    throw new EvidenceIntegrityError('deployment_code_mismatch');
  if (proxies.some((pin, index) => !pin.implementationHash || hashes[pins.length + index] !== pin.implementationHash))
    throw new EvidenceIntegrityError('deployment_implementation_code_mismatch');
  if (!registered || owner !== getAddress(pool)) throw new Error('unregistered_pool_token');
  if (!tokenSize || usdlDecimals !== 6 || decimals > 77) throw new Error('invalid_asset_identity');
  if (!order) await slots(height);
  return {
    token, optical, decimals, usdlDecimals, blockNumber: height,
    poolId: `0x${pool.slice(2).toLowerCase().padStart(64, '0')}` as Hash,
    opticalRevision: optical === zeroAddress ? 'none' : opticalHash,
    restrictions: optical === zeroAddress ? ['No trading limits'] : labels.map((label, i) =>
      `${label}: ${limits[i] === '0x' ? 'unknown' : hexToBigInt(limits[i])}`),
    allowance: result.allowance, balance: result.balance, output: result.output,
  };
}
