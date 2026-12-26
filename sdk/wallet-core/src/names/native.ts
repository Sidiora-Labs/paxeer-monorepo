import { ethers } from 'ethers';
import { DEFAULT_NAMES_RESOLVER, PnsNotConfiguredError } from './config.js';
import type { NamesPorts } from './client.js';

const messages = {
  EmergencyCouncilOnly: 'Only the emergency council can do this.',
  GovernanceOnly: 'Only governance can do this.',
  InvalidAuthority: 'The authority address is invalid.',
  Reentrancy: 'A nested write was refused.',
  ControllerOnly: 'Only an authorized controller can do this.',
  InvalidRegistration: 'Check the registration owner, term and reverse record.',
  Unavailable: 'This name is unavailable.',
  NonexistentToken: 'This name is unregistered or expired.',
  Unauthorised: 'This account does not have permission.',
  InvalidRecipient: 'This recipient cannot receive the name.',
  InvalidConfiguration: 'Names are not configured correctly on this network.',
  PaxContenthashForm: 'Use an empty record or a tagged 32-byte Paxeer site digest.',
  NodeFrozen: 'This site is frozen.',
  InvalidLabel: 'The name label is invalid.',
  NameUnavailable: 'This name is taken or reserved.',
  InvalidRecord: 'Check the record format, size and name depth.',
  CommitmentExists: 'This commitment already exists.',
  CommitmentTooNew: 'Wait for the minimum commitment age.',
  CommitmentExpired: 'The commitment expired. Commit again.',
  CommitmentMissing: 'There is no matching commitment.',
  InsufficientPayment: 'The registration payment is too low.',
  PaymentFailed: 'The fee or refund could not be transferred.',
  NamesPaused: 'Names are paused.',
} as const;

export type NameErrorCode = keyof typeof messages;
const selectors = new Map(
  (Object.keys(messages) as NameErrorCode[]).map((code) => [
    ethers.id(`${code}()`).slice(0, 10),
    code,
  ])
);

export function decodeNameError(error: unknown) {
  const seen = new Set<unknown>();
  function find(value: unknown): NameErrorCode | undefined {
    if (typeof value === 'string') return selectors.get(value.slice(0, 10).toLowerCase());
    if (typeof value !== 'object' || !value || seen.has(value)) return;
    seen.add(value);
    const fields = value as Record<string, unknown>;
    if (typeof fields.errorName === 'string' && Object.hasOwn(messages, fields.errorName))
      return fields.errorName as NameErrorCode;
    for (const key of ['data', 'error', 'info', 'cause', 'revert']) {
      const code = find(fields[key]);
      if (code) return code;
    }
  }
  const code = find(error);
  if (!code) return null;
  return {
    code,
    reason: messages[code],
    status: code === 'NamesPaused' ? 'paused' : 'reverted',
  } as const;
}

export type NamesState =
  | { status: 'active' }
  | { status: 'inactive' | 'paused' | 'resolver_elsewhere'; reason: string };

export class NameStateError extends Error {
  constructor(readonly state: Exclude<NamesState, { status: 'active' }>) {
    super(state.reason);
    this.name = 'NameStateError';
  }
}

export const nativeNamesAbi = [
  'function paused() view returns (bool)',
  'function resolver(bytes32) view returns (address)',
  'function minRegistrationDuration() view returns (uint256)',
  'function maxRegistrationDuration() view returns (uint256)',
  'function GRACE_PERIOD() view returns (uint256)',
  'function nameExpires(uint256) view returns (uint256)',
  'function setApprovalForAll(address operator,bool approved)',
  'function setRecordsApprovalForAll(address operator,bool approved)',
  'function isApprovedForAll(address owner,address operator) view returns (bool)',
  'function isRecordsApprovedForAll(address owner,address operator) view returns (bool)',
  'function addr(bytes32) view returns (address)',
  'function name(bytes32) view returns (string)',
  'function node(address) view returns (bytes32)',
  ...Object.keys(messages).map((name) => `error ${name}()`),
];
const iface = new ethers.Interface(nativeNamesAbi);
const inactive = { status: 'inactive', reason: 'No names on this network yet.' } as const;
const paused = { status: 'paused', reason: messages.NamesPaused } as const;
const elsewhere = {
  status: 'resolver_elsewhere',
  reason: 'This name uses another resolver.',
} as const;

function controller(ports: NamesPorts) {
  const config = ports.config();
  if (!config.enabled) throw new PnsNotConfiguredError(config.missing, config.invalid);
  return config.contracts.controller;
}

async function read(provider: ethers.Provider, to: string, method: string, args: unknown[] = []) {
  const value = await provider.call({ to, data: iface.encodeFunctionData(method, args) });
  if (value === '0x') throw new NameStateError(inactive);
  return iface.decodeFunctionResult(method, value)[0];
}

export async function getNamesState(
  ports: NamesPorts,
  provider = ports.getProvider(),
  node?: string
): Promise<NamesState> {
  const to = controller(ports);
  if (to !== DEFAULT_NAMES_RESOLVER) return { status: 'active' };
  try {
    const isPaused = await read(provider, to, 'paused');
    if (node) {
      const resolver: string = await read(provider, to, 'resolver', [node]);
      if (resolver !== ethers.ZeroAddress && resolver.toLowerCase() !== to) return elsewhere;
    }
    return isPaused ? paused : { status: 'active' };
  } catch (error) {
    if (error instanceof NameStateError) return error.state;
    if (decodeNameError(error)?.code === 'NamesPaused') return paused;
    throw error;
  }
}

export async function getRegistrationLimits(ports: NamesPorts, provider = ports.getProvider()) {
  const to = controller(ports);
  const [min, max]: [bigint, bigint] = await Promise.all([
    read(provider, to, 'minRegistrationDuration'),
    read(provider, to, 'maxRegistrationDuration'),
  ]);
  if (!min || max < min) throw new RangeError(messages.InvalidConfiguration);
  return { min, max };
}

export async function requireNameWrite(
  ports: NamesPorts,
  provider: ethers.Provider,
  options: { node?: string; duration?: bigint; renewal?: string } = {}
) {
  const to = controller(ports);
  if (to !== DEFAULT_NAMES_RESOLVER) return;
  const state = await getNamesState(ports, provider, options.node);
  if (state.status !== 'active') throw new NameStateError(state);
  const { duration, renewal } = options;
  if (duration === undefined) return;
  const { min, max } = await getRegistrationLimits(ports, provider);
  if (duration < min || duration > max)
    throw new RangeError(`Choose a term between ${min} and ${max} seconds.`);
  if (renewal) {
    const [expiry, grace, block] = await Promise.all([
      read(provider, to, 'nameExpires', [ethers.id(renewal)]),
      read(provider, to, 'GRACE_PERIOD'),
      provider.getBlock('latest'),
    ]);
    if (!block) throw new Error('Cannot read the current block time.');
    const now = BigInt(block.timestamp);
    if (!expiry || expiry + grace < now)
      throw new Error('This name is not registered any more. Register it again.');
    if (expiry + duration <= now || expiry + duration > now + max)
      throw new RangeError('Renewal must end after this block and within the maximum term.');
  }
}

export async function resolveNameAddress(ports: NamesPorts, name: string): Promise<string | null> {
  const provider = ports.getProvider();
  const node = ethers.namehash(name);
  const state = await getNamesState(ports, provider, node);
  if (state.status === 'inactive' || state.status === 'resolver_elsewhere') return null;
  const config = ports.config();
  if (!config.enabled) throw new PnsNotConfiguredError(config.missing, config.invalid);
  const address: string = await read(provider, config.contracts.publicResolver, 'addr', [node]);
  return address === ethers.ZeroAddress ? null : address;
}

export async function resolvePrimaryName(
  ports: NamesPorts,
  address: string
): Promise<string | null> {
  const provider = ports.getProvider();
  const to = controller(ports);
  if (to !== DEFAULT_NAMES_RESOLVER) return null;
  if ((await getNamesState(ports, provider)).status === 'inactive') return null;
  const node = await read(provider, to, 'node', [address]);
  const state = await getNamesState(ports, provider, node);
  if (state.status === 'resolver_elsewhere' || state.status === 'inactive') return null;
  const name: string = await read(provider, to, 'name', [node]);
  if (!name.endsWith('.pax')) return null;
  const forward = await resolveNameAddress(ports, name);
  return forward?.toLowerCase() === address.toLowerCase() ? name : null;
}
