import { ethers } from 'ethers';
import { DEFAULT_NAMES_RESOLVER } from './config.js';
import { nativeNamesAbi, requireNameWrite } from './native.js';
import {
  controllerAbi,
  erc721Abi,
  resolverAbi,
  reverseRegistrarAbi,
  readPnsContracts,
  PNS_TLD,
  PAXEER_CONTENTHASH_TAG,
  type PNSDetailedDomain,
  type PriceResult,
  type NamesPorts,
} from './client.js';

const commitmentAbi = [
  ...controllerAbi,
  'function commitments(bytes32) view returns (uint256)',
  'function maxCommitmentAge() view returns (uint256)',
];
const controllerInterface = new ethers.Interface(controllerAbi);
const resolverInterface = new ethers.Interface(resolverAbi);
const builds = new WeakSet<object>();

type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

export type NameBuildStaleCause =
  | 'account'
  | 'chain'
  | 'nonce'
  | 'price'
  | 'owner'
  | 'record'
  | 'availability'
  | 'commitment';

export class NameBuildStaleError extends Error {
  constructor(override readonly cause: NameBuildStaleCause) {
    super(`Name build is stale: ${cause}`);
    this.name = 'NameBuildStaleError';
  }
}

type Hex = `0x${string}`;

export type NameTransaction = Readonly<{
  to: Hex;
  data: Hex;
  value: bigint;
  chainId: number;
  nonce: number;
  gas?: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
}>;

export type NameRegistration = DeepReadonly<{
  label: string;
  owner: string;
  duration: bigint;
  secret: string;
  resolver: string;
  data: string[];
  reverseRecord: 1;
  referrer: string;
  controller: string;
  chainId: number;
  commitment: string;
  callData: string;
  value: bigint;
}>;

type BuildBase = {
  account: string;
  chainId: number;
  transaction: NameTransaction;
};

export type NameSingleBuild = DeepReadonly<
  BuildBase &
    (
      | {
          operation: 'renew';
          inputs: { label: string; durationSeconds: number };
          facts: { price: PriceResult };
        }
      | {
          operation: 'approval' | 'recordsApproval';
          inputs: { operator: string; approved: boolean };
          notice: string;
          facts: Record<string, never>;
        }
      | {
          operation: 'transfer';
          notice: string;
          inputs: { domain: PNSDetailedDomain; newOwner: string; tokenId: bigint };
          facts: { owner: string };
        }
      | {
          operation: 'website';
          inputs: { label: string; digest: string; node: string };
          facts: { record: string };
        }
      | { operation: 'primary'; inputs: { fullName: string }; facts: Record<string, never> }
      | {
          operation: 'register';
          inputs: NameRegistration;
          facts: {
            price: PriceResult;
            available: true;
            committedAt: bigint;
            minCommitmentAge: bigint;
            maxCommitmentAge: bigint;
          };
        }
    )
>;

export type NameRegistrationBuild = DeepReadonly<
  BuildBase & {
    operation: 'commit';
    inputs: { label: string; durationSeconds: number };
    facts: {
      price: PriceResult;
      available: true;
      minCommitmentAge: bigint;
      maxCommitmentAge: bigint;
    };
    registration: NameRegistration;
    transactions: [NameTransaction, Omit<NameTransaction, 'nonce'>];
  }
>;

export type NameBuild = NameSingleBuild | NameRegistrationBuild;

export type NameRegistrationOutcome =
  | { readonly status: 'ready'; readonly build: NameSingleBuild }
  | { readonly status: 'blocked'; readonly cause: 'availability' | 'price' | 'commitment' }
  | { readonly status: 'waiting'; readonly cause: 'commitment'; readonly secondsRemaining: bigint };

function freeze<T>(value: T): DeepReadonly<T> {
  if (typeof value === 'object' && value !== null) {
    for (const member of Object.values(value)) freeze(member);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
}

function remember<T extends NameBuild>(build: T): T {
  freeze(build);
  builds.add(build);
  return build;
}

function assertBuilt(build: NameBuild): void {
  if (!builds.has(build)) throw new TypeError('Expected a name build returned by this module');
}

async function assertChain(ports: NamesPorts, provider: ethers.Provider): Promise<void> {
  if ((await provider.getNetwork()).chainId !== BigInt(ports.chainId))
    throw new NameBuildStaleError('chain');
}

async function nameNonce(provider: ethers.Provider, account: string) {
  try {
    return await provider.getTransactionCount(account, 'pending');
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('pending served by sequencer'))
      throw error;
    return provider.getTransactionCount(account, 'latest');
  }
}

function controller(provider: ethers.Provider, address: string) {
  return new ethers.Contract(address, commitmentAbi, provider);
}

async function priceOf(
  contract: ethers.Contract,
  label: string,
  duration: bigint
): Promise<PriceResult> {
  const [base, premium] = (await contract.getFunction('rentPrice')(label, duration)) as [
    bigint,
    bigint,
  ];
  return { base, premium, total: base + premium };
}

const coveredValue = (price: PriceResult) => (price.total * 110n) / 100n;

function transaction(
  ports: NamesPorts,
  to: string,
  data: string,
  value: bigint,
  nonce: number,
  gas?: bigint
): NameTransaction {
  return {
    to: to as Hex,
    data: data as Hex,
    value,
    chainId: ports.chainId,
    nonce,
    ...(gas === undefined ? {} : { gas }),
  };
}

export async function buildRenewName(
  ports: NamesPorts,
  provider: ethers.Provider,
  account: string,
  label: string,
  durationSeconds: number
): Promise<NameSingleBuild> {
  const contracts = readPnsContracts(ports);
  await assertChain(ports, provider);
  await requireNameWrite(ports, provider, {
    duration: BigInt(durationSeconds),
    renewal: label,
  });
  const price = await priceOf(
    controller(provider, contracts.controller),
    label,
    BigInt(durationSeconds)
  );
  const nonce = await nameNonce(provider, account);
  return remember({
    operation: 'renew',
    account,
    chainId: ports.chainId,
    inputs: { label, durationSeconds },
    facts: { price },
    transaction: transaction(
      ports,
      contracts.controller,
      controllerInterface.encodeFunctionData('renew', [label, BigInt(durationSeconds)]),
      coveredValue(price),
      nonce
    ),
  });
}

export async function buildTransferName(
  ports: NamesPorts,
  provider: ethers.Provider,
  account: string,
  domain: PNSDetailedDomain,
  newOwner: string
): Promise<NameSingleBuild> {
  readPnsContracts(ports);
  const token = domain.tokens?.find((entry) => entry.type === 'NATIVE_DOMAIN_TOKEN');
  if (!token) throw new Error('No transferable token found for this domain');
  await assertChain(ports, provider);
  if (
    readPnsContracts(ports).controller === DEFAULT_NAMES_RESOLVER &&
    token.contract_hash.toLowerCase() !== DEFAULT_NAMES_RESOLVER
  )
    throw new Error('Unexpected name token contract.');
  await requireNameWrite(ports, provider);
  const tokenId = BigInt(token.id);
  const nft = new ethers.Contract(token.contract_hash, erc721Abi, provider);
  const owner: string = await nft.getFunction('ownerOf')(tokenId);
  if (owner.toLowerCase() !== account.toLowerCase()) throw new NameBuildStaleError('owner');
  const nonce = await nameNonce(provider, account);
  return remember({
    operation: 'transfer',
    notice: 'Transferring this name clears its records and ends its subnames.',
    account,
    chainId: ports.chainId,
    inputs: { domain: structuredClone(domain), newOwner, tokenId },
    facts: { owner },
    transaction: transaction(
      ports,
      token.contract_hash,
      nft.interface.encodeFunctionData('transferFrom', [account, newOwner, tokenId]),
      0n,
      nonce
    ),
  });
}

export async function buildSetWebsite(
  ports: NamesPorts,
  provider: ethers.Provider,
  account: string,
  label: string,
  digest: string
): Promise<NameSingleBuild> {
  const contracts = readPnsContracts(ports);
  if (!/^0x[0-9a-fA-F]{64}$/.test(digest))
    throw new TypeError('Contenthash digest must be a 32-byte 0x-hex string');
  await assertChain(ports, provider);
  const node = ethers.namehash(`${label}.${PNS_TLD}`);
  await requireNameWrite(ports, provider, { node });
  const resolver = new ethers.Contract(contracts.publicResolver, resolverAbi, provider);
  const record: string = await resolver.getFunction('contenthash')(node);
  const nonce = await nameNonce(provider, account);
  const hash = `0x${PAXEER_CONTENTHASH_TAG.toString(16)}${digest.slice(2).toLowerCase()}`;
  return remember({
    operation: 'website',
    account,
    chainId: ports.chainId,
    inputs: { label, digest, node },
    facts: { record },
    transaction: transaction(
      ports,
      contracts.publicResolver,
      resolverInterface.encodeFunctionData('setContenthash', [node, hash]),
      0n,
      nonce
    ),
  });
}

export async function buildSetPrimaryName(
  ports: NamesPorts,
  provider: ethers.Provider,
  account: string,
  fullName: string
): Promise<NameSingleBuild> {
  const contracts = readPnsContracts(ports);
  await assertChain(ports, provider);
  await requireNameWrite(ports, provider, { node: ethers.namehash(fullName) });
  const nonce = await nameNonce(provider, account);
  return remember({
    operation: 'primary',
    account,
    chainId: ports.chainId,
    inputs: { fullName },
    facts: {},
    transaction: transaction(
      ports,
      contracts.reverseRegistrar,
      new ethers.Interface(reverseRegistrarAbi).encodeFunctionData('setName', [fullName]),
      0n,
      nonce
    ),
  });
}

function tuple(registration: Omit<NameRegistration, 'commitment' | 'callData' | 'value'>) {
  return [
    registration.label,
    registration.owner,
    registration.duration,
    registration.secret,
    registration.resolver,
    registration.data,
    registration.reverseRecord,
    registration.referrer,
  ];
}

export async function buildRegisterName(
  ports: NamesPorts,
  provider: ethers.Provider,
  account: string,
  label: string,
  durationSeconds: number
): Promise<NameRegistrationBuild> {
  const contracts = readPnsContracts(ports);
  await assertChain(ports, provider);
  await requireNameWrite(ports, provider, {
    duration: BigInt(durationSeconds),
  });
  const contract = controller(provider, contracts.controller);
  if (!(await contract.getFunction('available')(label)))
    throw new NameBuildStaleError('availability');
  const [price, minCommitmentAge, maxCommitmentAge, nonce] = await Promise.all([
    priceOf(contract, label, BigInt(durationSeconds)),
    contract.getFunction('minCommitmentAge')() as Promise<bigint>,
    contract.getFunction('maxCommitmentAge')() as Promise<bigint>,
    nameNonce(provider, account),
  ]);
  const parameters = {
    label,
    owner: account,
    duration: BigInt(durationSeconds),
    secret: ethers.hexlify(ethers.randomBytes(32)),
    resolver: contracts.publicResolver,
    data: [
      resolverInterface.encodeFunctionData('setAddr', [
        ethers.namehash(`${label}.${PNS_TLD}`),
        account,
      ]),
    ],
    reverseRecord: 1 as const,
    referrer: ethers.ZeroHash,
    controller: contracts.controller,
    chainId: ports.chainId,
  };
  const commitment: string = await contract.getFunction('makeCommitment')(tuple(parameters));
  const registration: NameRegistration = {
    ...parameters,
    commitment,
    callData: controllerInterface.encodeFunctionData('register', [tuple(parameters)]),
    value: coveredValue(price),
  };
  const commit = transaction(
    ports,
    contracts.controller,
    controllerInterface.encodeFunctionData('commit', [commitment]),
    0n,
    nonce,
    200000n
  );
  return remember({
    operation: 'commit',
    account,
    chainId: ports.chainId,
    inputs: { label, durationSeconds },
    facts: { price, available: true, minCommitmentAge, maxCommitmentAge },
    registration,
    transaction: commit,
    transactions: [
      commit,
      {
        to: contracts.controller as Hex,
        data: registration.callData as Hex,
        value: registration.value,
        gas: 500000n,
        chainId: ports.chainId,
      },
    ],
  });
}

function validateRegistration(ports: NamesPorts, account: string, value: NameRegistration): void {
  const contracts = readPnsContracts(ports);
  const invalid = () => new TypeError('Invalid name registration');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const keys = [
    'label',
    'owner',
    'duration',
    'secret',
    'resolver',
    'data',
    'reverseRecord',
    'referrer',
    'controller',
    'chainId',
    'commitment',
    'callData',
    'value',
  ];
  if (
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key)) ||
    typeof value.label !== 'string' ||
    typeof value.owner !== 'string' ||
    !ethers.isAddress(value.owner) ||
    value.owner.toLowerCase() !== account.toLowerCase() ||
    typeof value.duration !== 'bigint' ||
    value.duration < 0n ||
    value.duration >= 2n ** 256n ||
    typeof value.secret !== 'string' ||
    !ethers.isHexString(value.secret, 32) ||
    value.resolver !== contracts.publicResolver ||
    value.controller !== contracts.controller ||
    value.chainId !== ports.chainId ||
    !Array.isArray(value.data) ||
    value.data.length !== 1 ||
    value.reverseRecord !== 1 ||
    value.referrer !== ethers.ZeroHash ||
    typeof value.commitment !== 'string' ||
    !ethers.isHexString(value.commitment, 32) ||
    typeof value.callData !== 'string' ||
    typeof value.value !== 'bigint' ||
    value.value < 0n ||
    value.value >= 2n ** 256n
  )
    throw invalid();
  const expectedAddr = resolverInterface.encodeFunctionData('setAddr', [
    ethers.namehash(`${value.label}.${PNS_TLD}`),
    value.owner,
  ]);
  if (
    value.data[0] !== expectedAddr ||
    value.callData !== controllerInterface.encodeFunctionData('register', [tuple(value)])
  )
    throw invalid();
}

async function registrationState(provider: ethers.Provider, registration: NameRegistration) {
  const contract = controller(provider, registration.controller);
  const expectedCommitment: string = await contract.getFunction('makeCommitment')(
    tuple(registration)
  );
  if (expectedCommitment.toLowerCase() !== registration.commitment.toLowerCase())
    throw new NameBuildStaleError('commitment');
  const [available, price, committedAt, minCommitmentAge, maxCommitmentAge, block] =
    await Promise.all([
      contract.getFunction('available')(registration.label) as Promise<boolean>,
      priceOf(contract, registration.label, registration.duration),
      contract.getFunction('commitments')(registration.commitment) as Promise<bigint>,
      contract.getFunction('minCommitmentAge')() as Promise<bigint>,
      contract.getFunction('maxCommitmentAge')() as Promise<bigint>,
      provider.getBlock('latest'),
    ]);
  if (!available) return { status: 'blocked', cause: 'availability' } as const;
  if (price.total > registration.value) return { status: 'blocked', cause: 'price' } as const;
  if (!block || committedAt === 0n || minCommitmentAge < 0n || maxCommitmentAge <= minCommitmentAge)
    return { status: 'blocked', cause: 'commitment' } as const;
  const age = BigInt(block.timestamp) - committedAt;
  if (age >= maxCommitmentAge) return { status: 'blocked', cause: 'commitment' } as const;
  if (age < minCommitmentAge)
    return {
      status: 'waiting',
      cause: 'commitment',
      secondsRemaining: minCommitmentAge - age,
    } as const;
  return { status: 'ready', price, committedAt, minCommitmentAge, maxCommitmentAge } as const;
}

export async function completeRegisterName(
  ports: NamesPorts,
  provider: ethers.Provider,
  account: string,
  registration: NameRegistration
): Promise<NameRegistrationOutcome> {
  validateRegistration(ports, account, registration);
  const saved = freeze(structuredClone(registration));
  await assertChain(ports, provider);
  await requireNameWrite(ports, provider, {
    duration: saved.duration,
  });
  const state = await registrationState(provider, saved);
  if (state.status !== 'ready') return freeze(state);
  const nonce = await nameNonce(provider, account);
  const { price, committedAt, minCommitmentAge, maxCommitmentAge } = state;
  return freeze({
    status: 'ready' as const,
    build: remember({
      operation: 'register',
      account,
      chainId: ports.chainId,
      inputs: saved,
      facts: { price, available: true, committedAt, minCommitmentAge, maxCommitmentAge },
      transaction: transaction(
        ports,
        saved.controller,
        saved.callData,
        saved.value,
        nonce,
        500000n
      ),
    }),
  });
}

async function buildApproval(
  method: 'setApprovalForAll' | 'setRecordsApprovalForAll',
  ports: NamesPorts,
  provider: ethers.Provider,
  account: string,
  operator: string,
  approved: boolean
): Promise<NameSingleBuild> {
  const to = readPnsContracts(ports).controller;
  if (to !== DEFAULT_NAMES_RESOLVER) throw new Error('Approvals require the native names service.');
  await assertChain(ports, provider);
  await requireNameWrite(ports, provider);
  const records = method === 'setRecordsApprovalForAll';
  const permission = records ? 'change where your names lead and pay to' : 'move all your names';
  const data = new ethers.Interface(nativeNamesAbi).encodeFunctionData(method, [
    operator,
    approved,
  ]);
  const nonce = await nameNonce(provider, account);
  return remember({
    operation: records ? 'recordsApproval' : 'approval',
    account,
    chainId: ports.chainId,
    inputs: { operator, approved },
    notice: approved
      ? `This operator may ${permission}.`
      : `Revoke this operator's permission to ${permission}.`,
    facts: {},
    transaction: transaction(ports, to, data, 0n, nonce),
  });
}

export const buildSetApprovalForAll = buildApproval.bind(null, 'setApprovalForAll');
export const buildSetRecordsApprovalForAll = buildApproval.bind(null, 'setRecordsApprovalForAll');

function writeOptions(build: NameBuild) {
  switch (build.operation) {
    case 'commit':
    case 'renew':
      return {
        duration: BigInt(build.inputs.durationSeconds),
        renewal: build.operation === 'renew' ? build.inputs.label : undefined,
      };
    case 'register':
      return {
        duration: build.inputs.duration,
      };
    case 'website':
      return { node: build.inputs.node };
    case 'primary':
      return { node: ethers.namehash(build.inputs.fullName) };
    default:
      return {};
  }
}

export async function signNameBuild(
  ports: NamesPorts,
  signer: ethers.Signer,
  build: NameBuild
): Promise<string> {
  assertBuilt(build);
  if ((await signer.getAddress()).toLowerCase() !== build.account.toLowerCase())
    throw new NameBuildStaleError('account');
  const provider = signer.provider;
  if (!provider) throw new NameBuildStaleError('chain');
  await assertChain(ports, provider);
  if ((await nameNonce(provider, build.account)) !== build.transaction.nonce)
    throw new NameBuildStaleError('nonce');
  await requireNameWrite(ports, provider, writeOptions(build));
  if (build.operation === 'renew' || build.operation === 'commit') {
    const contract = controller(provider, build.transaction.to);
    if (
      build.operation === 'commit' &&
      !(await contract.getFunction('available')(build.inputs.label))
    )
      throw new NameBuildStaleError('availability');
    const price = await priceOf(contract, build.inputs.label, BigInt(build.inputs.durationSeconds));
    const value = build.operation === 'commit' ? build.registration.value : build.transaction.value;
    if (price.total > value) throw new NameBuildStaleError('price');
  } else if (build.operation === 'transfer') {
    const nft = new ethers.Contract(build.transaction.to, erc721Abi, provider);
    const owner: string = await nft.getFunction('ownerOf')(build.inputs.tokenId);
    if (owner.toLowerCase() !== build.account.toLowerCase()) throw new NameBuildStaleError('owner');
  } else if (build.operation === 'website') {
    const resolver = new ethers.Contract(build.transaction.to, resolverAbi, provider);
    const record: string = await resolver.getFunction('contenthash')(build.inputs.node);
    if (record.toLowerCase() !== build.facts.record.toLowerCase())
      throw new NameBuildStaleError('record');
  } else if (build.operation === 'register') {
    const state = await registrationState(provider, build.inputs);
    if (state.status !== 'ready') throw new NameBuildStaleError(state.cause);
  }
  const { to, data, value, chainId, nonce, gas } = build.transaction;
  const response = await signer.sendTransaction({
    to,
    data,
    value,
    chainId,
    nonce,
    ...(gas === undefined ? {} : { gasLimit: gas }),
  });
  const receipt = await response.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Name transaction reverted');
  return response.hash;
}

export function nameReviews(build: NameBuild): readonly {
  readonly kind: 'transaction';
  readonly notice?: string;
  readonly account: string;
  readonly transaction: NameTransaction;
}[] {
  assertBuilt(build);
  return freeze([
    {
      kind: 'transaction' as const,
      account: build.account,
      transaction: build.transaction,
      ...('notice' in build ? { notice: build.notice } : {}),
    },
  ]);
}

export function createNameBuilder(ports: NamesPorts) {
  return {
    buildSetApprovalForAll: buildSetApprovalForAll.bind(null, ports),
    buildSetRecordsApprovalForAll: buildSetRecordsApprovalForAll.bind(null, ports),
    buildRenewName: buildRenewName.bind(null, ports),
    buildTransferName: buildTransferName.bind(null, ports),
    buildSetWebsite: buildSetWebsite.bind(null, ports),
    buildSetPrimaryName: buildSetPrimaryName.bind(null, ports),
    buildRegisterName: buildRegisterName.bind(null, ports),
    completeRegisterName: completeRegisterName.bind(null, ports),
    signNameBuild: signNameBuild.bind(null, ports),
    nameReviews,
  };
}
