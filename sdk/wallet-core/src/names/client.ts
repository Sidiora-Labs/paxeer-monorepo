/**
 * PNS — Paxeer Name Service library.
 *
 * ENS-compatible contracts deployed on Paxeer (chain 125).
 * TLD: .pax
 *
 * Combines on-chain contract calls (registration, renewal, transfer, set-primary)
 * with the BENS indexer API for read queries (owned names, domain detail, events).
 */

import { ethers } from 'ethers';
import { DEFAULT_NAMES_RESOLVER, PnsNotConfiguredError, type NamesConfig } from './config.js';
import {
  getNamesState,
  getRegistrationLimits,
  requireNameWrite,
  resolveNameAddress,
  resolvePrimaryName,
} from './native.js';

export interface NamesPorts {
  config(): NamesConfig;
  chainId: number;
  getProvider(): ethers.Provider;
  fetch?: typeof fetch;
}

// ── Contract addresses ──────────────────────────────────────────────────────

export function readPnsContracts(ports: NamesPorts) {
  const config = ports.config();
  if (!config.enabled) throw new PnsNotConfiguredError(config.missing, config.invalid);
  return config.contracts;
}

export function pnsConfigured(ports: NamesPorts): boolean {
  return ports.config().enabled;
}

export const PNS_TLD = 'pax';
export const REGISTRATION_DURATION_1Y = 365 * 24 * 60 * 60;

// BENS indexer base
const bensApi = (ports: NamesPorts) => ports.config().apiBase;

// ── ABIs (minimal, only what we need) ───────────────────────────────────────

const registrationTuple = {
  name: 'registration',
  type: 'tuple',
  components: [
    { name: 'label', type: 'string' },
    { name: 'owner', type: 'address' },
    { name: 'duration', type: 'uint256' },
    { name: 'secret', type: 'bytes32' },
    { name: 'resolver', type: 'address' },
    { name: 'data', type: 'bytes[]' },
    { name: 'reverseRecord', type: 'uint8' },
    { name: 'referrer', type: 'bytes32' },
  ],
} as const;

export const controllerAbi = [
  {
    name: 'rentPrice',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { name: 'label', type: 'string' },
      { name: 'duration', type: 'uint256' },
    ],
    outputs: [
      { name: 'base', type: 'uint256' },
      { name: 'premium', type: 'uint256' },
    ],
  },
  {
    name: 'available',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'label', type: 'string' }],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    name: 'makeCommitment',
    type: 'function',
    stateMutability: 'pure',
    inputs: [registrationTuple],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    name: 'commit',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'commitment', type: 'bytes32' }],
    outputs: [],
  },
  {
    name: 'register',
    type: 'function',
    stateMutability: 'payable',
    inputs: [registrationTuple],
    outputs: [],
  },
  {
    name: 'minCommitmentAge',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    name: 'renew',
    type: 'function',
    stateMutability: 'payable',
    inputs: [
      { name: 'label', type: 'string' },
      { name: 'duration', type: 'uint256' },
    ],
    outputs: [],
  },
];

export const resolverAbi = [
  'function setAddr(bytes32 node, address a)',
  'function addr(bytes32 node) view returns (address)',
  'function name(bytes32 node) view returns (string)',
  'function contenthash(bytes32 node) view returns (bytes)',
  'function setContenthash(bytes32 node, bytes hash)',
  'function text(bytes32 node, string key) view returns (string)',
  'function setText(bytes32 node, string key, string value)',
];

export const reverseRegistrarAbi = ['function setName(string name) returns (bytes32)'];

export const erc721Abi = [
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function safeTransferFrom(address from, address to, uint256 tokenId)',
  'function transferFrom(address from, address to, uint256 tokenId)',
];

// ── Contract helpers ────────────────────────────────────────────────────────

function getProvider(ports: NamesPorts) {
  return ports.getProvider();
}

function getController(ports: NamesPorts, signerOrProvider?: ethers.Signer | ethers.Provider) {
  const contracts = readPnsContracts(ports);
  return new ethers.Contract(
    contracts.controller,
    controllerAbi,
    signerOrProvider || getProvider(ports)
  );
}

export function labelToTokenId(label: string): bigint {
  return BigInt(ethers.keccak256(ethers.toUtf8Bytes(label)));
}

function randomSecret(): string {
  return ethers.hexlify(ethers.randomBytes(32));
}

// ── BENS API types ──────────────────────────────────────────────────────────

export interface PNSAddress {
  hash: string;
  ens_domain_name?: string;
}

export interface PNSDomain {
  id: string;
  name: string;
  resolved_address?: PNSAddress;
  owner?: PNSAddress;
  wrapped_owner?: PNSAddress;
  registration_date?: string;
  expiry_date?: string;
  protocol?: PNSProtocol;
}

export interface PNSDetailedDomain extends PNSDomain {
  tokens?: { id: string; contract_hash: string; type: string }[];
  registrant?: PNSAddress;
  other_addresses?: Record<string, string>;
  stored_offchain?: boolean;
  resolver_address?: PNSAddress;
}

export interface PNSDomainEvent {
  transaction_hash: string;
  timestamp: string;
  from_address?: PNSAddress;
  action?: string;
}

export interface PNSProtocol {
  id: string;
  short_name: string;
  title: string;
  description?: string;
  tld_list?: string[];
  icon_url?: string;
}

// ── BENS API fetch functions ────────────────────────────────────────────────

export interface PnsReadOptions {
  requireConfigured: boolean;
}

async function unconfiguredRead(response: Response, options: PnsReadOptions): Promise<boolean> {
  if (response.status !== 503) return false;
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('error' in body)) return false;
  const error = body.error;
  if (
    !error ||
    typeof error !== 'object' ||
    !('code' in error) ||
    error.code !== 'name_service_not_configured'
  )
    return false;
  if (options.requireConfigured) throw new PnsNotConfiguredError();
  return true;
}

export async function fetchOwnedDomains(
  ports: NamesPorts,
  address: string,
  options: PnsReadOptions = { requireConfigured: false }
): Promise<PNSDomain[]> {
  const params = new URLSearchParams({
    address,
    owned_by: 'true',
    only_active: 'true',
    sort: 'registration_date',
    order: 'DESC',
  });
  const res = await (ports.fetch ?? fetch)(`${bensApi(ports)}/api/v1/addresses:lookup?${params}`);
  if (!res.ok) {
    if (await unconfiguredRead(res, options)) return [];
    throw new Error('Names unavailable');
  }
  const data = await res.json();
  return data.items || [];
}

export async function fetchDomainDetail(
  ports: NamesPorts,
  name: string,
  options: PnsReadOptions = { requireConfigured: false }
): Promise<PNSDetailedDomain | null> {
  const res = await (ports.fetch ?? fetch)(
    `${bensApi(ports)}/api/v1/domains/${encodeURIComponent(name)}`
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    if (await unconfiguredRead(res, options)) return null;
    throw new Error('Name unavailable');
  }
  const data: unknown = await res.json();
  if (!data || typeof data !== 'object' || Array.isArray(data) || 'error' in data)
    throw new Error('Name unavailable');
  const address = 'resolved_address' in data ? data.resolved_address : undefined;
  if (
    address != null &&
    (typeof address !== 'object' ||
      !('hash' in address) ||
      typeof address.hash !== 'string' ||
      !ethers.isAddress(address.hash))
  )
    throw new Error('Name unavailable');
  return data as PNSDetailedDomain;
}

export async function fetchDomainEvents(
  ports: NamesPorts,
  name: string
): Promise<PNSDomainEvent[]> {
  if (!bensApi(ports)) return [];
  try {
    const res = await (ports.fetch ?? fetch)(
      `${bensApi(ports)}/api/v1/domains/${encodeURIComponent(name)}/events?order=DESC`
    );
    if (!res.ok) return [];
    const data = await res.json();
    return data.items || [];
  } catch {
    return [];
  }
}

export async function fetchAddressName(
  ports: NamesPorts,
  address: string,
  options: PnsReadOptions = { requireConfigured: false }
): Promise<PNSDetailedDomain | null> {
  const res = await (ports.fetch ?? fetch)(`${bensApi(ports)}/api/v1/addresses/${address}`);
  if (res.status === 404) return null;
  if (!res.ok) {
    if (await unconfiguredRead(res, options)) return null;
    throw new Error('Primary name unavailable');
  }
  const data = await res.json();
  return data.domain || null;
}

export async function lookupDomain(ports: NamesPorts, name: string): Promise<PNSDomain[]> {
  if (!bensApi(ports)) return [];
  const params = new URLSearchParams({ name, only_active: 'true' });
  const res = await (ports.fetch ?? fetch)(`${bensApi(ports)}/api/v1/domains:lookup?${params}`);
  if (!res.ok) {
    if (await unconfiguredRead(res, { requireConfigured: false })) return [];
    throw new Error('Name lookup unavailable');
  }
  const data = await res.json();
  return data.items || [];
}

// ── On-chain read functions ─────────────────────────────────────────────────

export interface PriceResult {
  base: bigint;
  premium: bigint;
  total: bigint;
}

export async function checkAvailability(ports: NamesPorts, label: string): Promise<boolean> {
  const controller = getController(ports);
  if ((await getNamesState(ports)).status !== 'active') return false;
  return controller.getFunction('available')(label);
}

export async function getRentPrice(
  ports: NamesPorts,
  label: string,
  durationSeconds: number
): Promise<PriceResult> {
  const controller = getController(ports);
  const [base, premium] = await controller.getFunction('rentPrice')(label, BigInt(durationSeconds));
  return { base, premium, total: base + premium };
}

export async function getMinCommitmentAge(ports: NamesPorts): Promise<number> {
  const controller = getController(ports);
  const age = await controller.getFunction('minCommitmentAge')();
  return Number(age);
}

export const PAXEER_CONTENTHASH_TAG = 0x70617831;

export async function getWebsite(
  ports: NamesPorts,
  label: string
): Promise<{ digest: string } | null> {
  const contracts = readPnsContracts(ports);
  const provider = getProvider(ports);
  const node = ethers.namehash(`${label}.${PNS_TLD}`);
  const state = await getNamesState(ports, provider, node);
  if (state.status === 'inactive' || state.status === 'resolver_elsewhere') return null;
  const resolver = new ethers.Contract(contracts.publicResolver, resolverAbi, provider);
  const hash: string = await resolver.getFunction('contenthash')(node);
  if (!/^0x[0-9a-fA-F]{72}$/.test(hash)) return null;
  if (hash.slice(2, 10).toLowerCase() !== PAXEER_CONTENTHASH_TAG.toString(16)) return null;
  return { digest: `0x${hash.slice(10).toLowerCase()}` };
}

export async function setWebsite(
  ports: NamesPorts,
  signer: ethers.Signer,
  label: string,
  digestHex: string
): Promise<string> {
  const contracts = readPnsContracts(ports);
  if (!/^0x[0-9a-fA-F]{64}$/.test(digestHex)) {
    throw new TypeError('Contenthash digest must be a 32-byte 0x-hex string');
  }
  await requireNameWrite(ports, signer.provider ?? getProvider(ports), {
    node: ethers.namehash(`${label}.${PNS_TLD}`),
  });
  const resolver = new ethers.Contract(contracts.publicResolver, resolverAbi, signer);
  const hash = `0x${PAXEER_CONTENTHASH_TAG.toString(16)}${digestHex.slice(2).toLowerCase()}`;
  const tx = await resolver.getFunction('setContenthash')(
    ethers.namehash(`${label}.${PNS_TLD}`),
    hash
  );
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Set website transaction reverted');
  return tx.hash;
}

export function websiteUrl(ports: NamesPorts, label: string): string | null {
  const shellDomain = ports.config().shellDomain;
  if (!shellDomain || !isValidLabel(label)) return null;
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/i.test(shellDomain))
    return null;
  return `https://${label}.${PNS_TLD}.${shellDomain.toLowerCase()}/`;
}

// ── Registration (commit-reveal) ────────────────────────────────────────────

export interface RegistrationParams {
  label: string;
  owner: string;
  durationSeconds: number;
}

export interface CommitResult {
  commitmentHash: string;
  secret: string;
  txHash: string;
  registration: RegistrationTuple;
}

export interface RegistrationTuple {
  label: string;
  owner: string;
  duration: bigint;
  secret: string;
  resolver: string;
  data: string[];
  reverseRecord: number;
  referrer: string;
  _array: any[];
}

export async function commitName(
  ports: NamesPorts,
  signer: ethers.Signer,
  params: RegistrationParams
): Promise<CommitResult> {
  const contracts = readPnsContracts(ports);
  const controller = getController(ports, signer);
  const secret = randomSecret();
  const node = ethers.namehash(`${params.label}.${PNS_TLD}`);
  await requireNameWrite(ports, signer.provider ?? getProvider(ports), {
    duration: BigInt(params.durationSeconds),
  });
  const reverseRecord =
    (await signer.getAddress()).toLowerCase() === params.owner.toLowerCase() ? 1 : 0;
  const ZERO_BYTES32 = ethers.ZeroHash;

  const resolverIface = new ethers.Interface(resolverAbi);
  const addrData = resolverIface.encodeFunctionData('setAddr', [node, params.owner]);

  const regArray = [
    params.label,
    params.owner,
    BigInt(params.durationSeconds),
    secret,
    contracts.publicResolver,
    [addrData],
    reverseRecord,
    ZERO_BYTES32,
  ];

  const registration: RegistrationTuple = {
    label: params.label,
    owner: params.owner,
    duration: BigInt(params.durationSeconds),
    secret,
    resolver: contracts.publicResolver,
    data: [addrData],
    reverseRecord,
    referrer: ZERO_BYTES32,
    _array: regArray,
  };

  const commitmentHash = await controller.getFunction('makeCommitment')(regArray);

  const tx = await controller.getFunction('commit')(commitmentHash, { gasLimit: 200000 });
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Commit transaction reverted');

  return {
    commitmentHash,
    secret,
    txHash: tx.hash,
    registration,
  };
}

export async function registerName(
  ports: NamesPorts,
  signer: ethers.Signer,
  registration: RegistrationTuple,
  price: PriceResult
): Promise<string> {
  const controller = getController(ports, signer);
  const args = structuredClone(registration._array);
  if (BigInt(args[6]) !== 0n && (await signer.getAddress()).toLowerCase() !== args[1].toLowerCase())
    throw new Error('A reverse record requires the signer to be the owner.');
  await requireNameWrite(ports, signer.provider ?? getProvider(ports), {
    duration: BigInt(args[2]),
  });
  const value = (price.total * BigInt(110)) / BigInt(100);

  const tx = await controller.getFunction('register')(args, {
    value,
    gasLimit: 500000,
  });
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Register transaction reverted');
  return tx.hash;
}

// ── Renewal ─────────────────────────────────────────────────────────────────

export async function renewName(
  ports: NamesPorts,
  signer: ethers.Signer,
  label: string,
  durationSeconds: number
): Promise<string> {
  const controller = getController(ports, signer);
  await requireNameWrite(ports, signer.provider ?? getProvider(ports), {
    duration: BigInt(durationSeconds),
    renewal: label,
  });
  const price = await getRentPrice(ports, label, durationSeconds);
  const value = (price.total * BigInt(110)) / BigInt(100);

  const tx = await controller.getFunction('renew')(label, BigInt(durationSeconds), { value });
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Renew transaction reverted');
  return tx.hash;
}

// ── Transfer (ERC-721) ──────────────────────────────────────────────────────

export async function transferName(
  ports: NamesPorts,
  signer: ethers.Signer,
  domain: PNSDetailedDomain,
  to: string
): Promise<string> {
  readPnsContracts(ports);
  const token = domain.tokens?.find((t) => t.type === 'NATIVE_DOMAIN_TOKEN');
  if (!token) throw new Error('No transferable token found for this domain');

  if (
    readPnsContracts(ports).controller === DEFAULT_NAMES_RESOLVER &&
    token.contract_hash.toLowerCase() !== DEFAULT_NAMES_RESOLVER
  )
    throw new Error('Unexpected name token contract.');
  await requireNameWrite(ports, signer.provider ?? getProvider(ports));
  const nft = new ethers.Contract(token.contract_hash, erc721Abi, signer);
  const from = await signer.getAddress();
  const tx = await nft.getFunction('transferFrom')(from, to, BigInt(token.id));
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Transfer transaction reverted');
  return tx.hash;
}

// ── Set primary name (reverse record) ───────────────────────────────────────

export async function setPrimaryName(
  ports: NamesPorts,
  signer: ethers.Signer,
  fullName: string
): Promise<string> {
  const contracts = readPnsContracts(ports);
  await requireNameWrite(ports, signer.provider ?? getProvider(ports), {
    node: ethers.namehash(fullName),
  });
  const reverseReg = new ethers.Contract(contracts.reverseRegistrar, reverseRegistrarAbi, signer);
  const tx = await reverseReg.getFunction('setName')(fullName);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Set primary name transaction reverted');
  return tx.hash;
}

// ── Format helpers ──────────────────────────────────────────────────────────

export function formatPaxPrice(wei: bigint): string {
  if (wei === 0n) return '0';
  const val = Number(wei) / 1e18;
  if (val < 0.001) return '< 0.001';
  if (val < 1) return val.toFixed(4);
  if (val < 100) return val.toFixed(3);
  return val.toFixed(2);
}

export function isValidLabel(label: string): boolean {
  if (!label || label.length < 3) return false;
  if (label.length > 63) return false;
  return /^[a-z0-9-]+$/.test(label);
}

export function formatExpiry(iso: string | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'Unknown';
  const now = Date.now();
  const diff = d.getTime() - now;
  if (diff < 0) return 'Expired';
  const days = Math.floor(diff / 86_400_000);
  if (days > 365) return `${Math.floor(days / 365)}y ${days % 365}d`;
  if (days > 30) return `${Math.floor(days / 30)}mo ${days % 30}d`;
  return `${days}d`;
}

export function shortenAddr(addr: string): string {
  if (!addr || addr.length < 10) return addr || '';
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function createNamesClient(ports: NamesPorts) {
  const lookup = lookupDomain.bind(null, ports);
  const register = registerName.bind(null, ports);
  const renew = renewName.bind(null, ports);
  const transfer = transferName.bind(null, ports);
  const setPrimary = setPrimaryName.bind(null, ports);
  return {
    lookup,
    register,
    renew,
    transfer,
    setPrimary,
    readPnsContracts: readPnsContracts.bind(null, ports),
    pnsConfigured: pnsConfigured.bind(null, ports),
    fetchOwnedDomains: fetchOwnedDomains.bind(null, ports),
    fetchDomainDetail: fetchDomainDetail.bind(null, ports),
    fetchDomainEvents: fetchDomainEvents.bind(null, ports),
    fetchAddressName: fetchAddressName.bind(null, ports),
    lookupDomain: lookup,
    getNamesState: getNamesState.bind(null, ports),
    getRegistrationLimits: getRegistrationLimits.bind(null, ports),
    resolveNameAddress: resolveNameAddress.bind(null, ports),
    resolvePrimaryName: resolvePrimaryName.bind(null, ports),
    checkAvailability: checkAvailability.bind(null, ports),
    getRentPrice: getRentPrice.bind(null, ports),
    getMinCommitmentAge: getMinCommitmentAge.bind(null, ports),
    getWebsite: getWebsite.bind(null, ports),
    setWebsite: setWebsite.bind(null, ports),
    websiteUrl: websiteUrl.bind(null, ports),
    commitName: commitName.bind(null, ports),
    registerName: register,
    renewName: renew,
    transferName: transfer,
    setPrimaryName: setPrimary,
  };
}
