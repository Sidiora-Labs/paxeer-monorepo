import { ethers } from 'ethers';
import type { Hex, WalletTransaction } from '@paxeer/wallet';
import type { ReviewedRequest } from '@/wallet/approval/request';
import {
  controllerAbi,
  erc721Abi,
  resolverAbi,
  reverseRegistrarAbi,
  readPnsContracts,
  PNS_CHAIN_ID,
  PNS_TLD,
  PAXEER_CONTENTHASH_TAG,
  type PNSDetailedDomain,
  type PriceResult,
} from './pns';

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
  constructor(readonly cause: NameBuildStaleCause) {
    super(`Name build is stale: ${cause}`);
    this.name = 'NameBuildStaleError';
  }
}

export type NameTransaction = Readonly<
  WalletTransaction & {
    to: Hex;
    data: Hex;
    value: bigint;
    chainId: number;
    nonce: number;
  }
>;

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
          operation: 'transfer';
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

async function assertChain(provider: ethers.Provider): Promise<void> {
  if ((await provider.getNetwork()).chainId !== BigInt(PNS_CHAIN_ID))
    throw new NameBuildStaleError('chain');
}

function controller(provider: ethers.Provider, address: string) {
  return new ethers.Contract(address, commitmentAbi, provider);
}

async function priceOf(
  contract: ethers.Contract,
  label: string,
  duration: bigint
): Promise<PriceResult> {
  const [base, premium] = (await contract.rentPrice(label, duration)) as [bigint, bigint];
  return { base, premium, total: base + premium };
}

const coveredValue = (price: PriceResult) => (price.total * 110n) / 100n;

function transaction(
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
    chainId: PNS_CHAIN_ID,
    nonce,
    ...(gas === undefined ? {} : { gas }),
  };
}

export async function buildRenewName(
  provider: ethers.Provider,
  account: string,
  label: string,
  durationSeconds: number
): Promise<NameSingleBuild> {
  const contracts = readPnsContracts();
  await assertChain(provider);
  const price = await priceOf(
    controller(provider, contracts.controller),
    label,
    BigInt(durationSeconds)
  );
  const nonce = await provider.getTransactionCount(account, 'pending');
  return remember({
    operation: 'renew',
    account,
    chainId: PNS_CHAIN_ID,
    inputs: { label, durationSeconds },
    facts: { price },
    transaction: transaction(
      contracts.controller,
      controllerInterface.encodeFunctionData('renew', [label, BigInt(durationSeconds)]),
      coveredValue(price),
      nonce
    ),
  });
}

export async function buildTransferName(
  provider: ethers.Provider,
  account: string,
  domain: PNSDetailedDomain,
  newOwner: string
): Promise<NameSingleBuild> {
  readPnsContracts();
  const token = domain.tokens?.find((entry) => entry.type === 'NATIVE_DOMAIN_TOKEN');
  if (!token) throw new Error('No transferable token found for this domain');
  await assertChain(provider);
  const tokenId = BigInt(token.id);
  const nft = new ethers.Contract(token.contract_hash, erc721Abi, provider);
  const owner: string = await nft.ownerOf(tokenId);
  if (owner.toLowerCase() !== account.toLowerCase()) throw new NameBuildStaleError('owner');
  const nonce = await provider.getTransactionCount(account, 'pending');
  return remember({
    operation: 'transfer',
    account,
    chainId: PNS_CHAIN_ID,
    inputs: { domain: structuredClone(domain), newOwner, tokenId },
    facts: { owner },
    transaction: transaction(
      token.contract_hash,
      nft.interface.encodeFunctionData('transferFrom', [account, newOwner, tokenId]),
      0n,
      nonce
    ),
  });
}

export async function buildSetWebsite(
  provider: ethers.Provider,
  account: string,
  label: string,
  digest: string
): Promise<NameSingleBuild> {
  const contracts = readPnsContracts();
  if (!/^0x[0-9a-fA-F]{64}$/.test(digest))
    throw new TypeError('Contenthash digest must be a 32-byte 0x-hex string');
  await assertChain(provider);
  const node = ethers.namehash(`${label}.${PNS_TLD}`);
  const resolver = new ethers.Contract(contracts.publicResolver, resolverAbi, provider);
  const record: string = await resolver.contenthash(node);
  const nonce = await provider.getTransactionCount(account, 'pending');
  const hash = `0x${PAXEER_CONTENTHASH_TAG.toString(16)}${digest.slice(2).toLowerCase()}`;
  return remember({
    operation: 'website',
    account,
    chainId: PNS_CHAIN_ID,
    inputs: { label, digest, node },
    facts: { record },
    transaction: transaction(
      contracts.publicResolver,
      resolverInterface.encodeFunctionData('setContenthash', [node, hash]),
      0n,
      nonce
    ),
  });
}

export async function buildSetPrimaryName(
  provider: ethers.Provider,
  account: string,
  fullName: string
): Promise<NameSingleBuild> {
  const contracts = readPnsContracts();
  await assertChain(provider);
  const nonce = await provider.getTransactionCount(account, 'pending');
  return remember({
    operation: 'primary',
    account,
    chainId: PNS_CHAIN_ID,
    inputs: { fullName },
    facts: {},
    transaction: transaction(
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
  provider: ethers.Provider,
  account: string,
  label: string,
  durationSeconds: number
): Promise<NameRegistrationBuild> {
  const contracts = readPnsContracts();
  await assertChain(provider);
  const contract = controller(provider, contracts.controller);
  if (!(await contract.available(label))) throw new NameBuildStaleError('availability');
  const [price, minCommitmentAge, maxCommitmentAge, nonce] = await Promise.all([
    priceOf(contract, label, BigInt(durationSeconds)),
    contract.minCommitmentAge() as Promise<bigint>,
    contract.maxCommitmentAge() as Promise<bigint>,
    provider.getTransactionCount(account, 'pending'),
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
    chainId: PNS_CHAIN_ID,
  };
  const commitment: string = await contract.makeCommitment(tuple(parameters));
  const registration: NameRegistration = {
    ...parameters,
    commitment,
    callData: controllerInterface.encodeFunctionData('register', [tuple(parameters)]),
    value: coveredValue(price),
  };
  const commit = transaction(
    contracts.controller,
    controllerInterface.encodeFunctionData('commit', [commitment]),
    0n,
    nonce,
    200000n
  );
  return remember({
    operation: 'commit',
    account,
    chainId: PNS_CHAIN_ID,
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
        chainId: PNS_CHAIN_ID,
      },
    ],
  });
}

function validateRegistration(account: string, value: NameRegistration): void {
  const contracts = readPnsContracts();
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
    value.chainId !== PNS_CHAIN_ID ||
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
  const expectedCommitment: string = await contract.makeCommitment(tuple(registration));
  if (expectedCommitment.toLowerCase() !== registration.commitment.toLowerCase())
    throw new NameBuildStaleError('commitment');
  const [available, price, committedAt, minCommitmentAge, maxCommitmentAge, block] =
    await Promise.all([
      contract.available(registration.label) as Promise<boolean>,
      priceOf(contract, registration.label, registration.duration),
      contract.commitments(registration.commitment) as Promise<bigint>,
      contract.minCommitmentAge() as Promise<bigint>,
      contract.maxCommitmentAge() as Promise<bigint>,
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
  provider: ethers.Provider,
  account: string,
  registration: NameRegistration
): Promise<NameRegistrationOutcome> {
  validateRegistration(account, registration);
  const saved = freeze(structuredClone(registration));
  await assertChain(provider);
  const state = await registrationState(provider, saved);
  if (state.status !== 'ready') return freeze(state);
  const nonce = await provider.getTransactionCount(account, 'pending');
  const { price, committedAt, minCommitmentAge, maxCommitmentAge } = state;
  return freeze({
    status: 'ready' as const,
    build: remember({
      operation: 'register',
      account,
      chainId: PNS_CHAIN_ID,
      inputs: saved,
      facts: { price, available: true, committedAt, minCommitmentAge, maxCommitmentAge },
      transaction: transaction(saved.controller, saved.callData, saved.value, nonce, 500000n),
    }),
  });
}

export async function signNameBuild(signer: ethers.Signer, build: NameBuild): Promise<string> {
  assertBuilt(build);
  if ((await signer.getAddress()).toLowerCase() !== build.account.toLowerCase())
    throw new NameBuildStaleError('account');
  const provider = signer.provider;
  if (!provider) throw new NameBuildStaleError('chain');
  await assertChain(provider);
  if ((await provider.getTransactionCount(build.account, 'pending')) !== build.transaction.nonce)
    throw new NameBuildStaleError('nonce');
  if (build.operation === 'renew' || build.operation === 'commit') {
    const contract = controller(provider, build.transaction.to);
    if (build.operation === 'commit' && !(await contract.available(build.inputs.label)))
      throw new NameBuildStaleError('availability');
    const price = await priceOf(contract, build.inputs.label, BigInt(build.inputs.durationSeconds));
    const value = build.operation === 'commit' ? build.registration.value : build.transaction.value;
    if (price.total > value) throw new NameBuildStaleError('price');
  } else if (build.operation === 'transfer') {
    const nft = new ethers.Contract(build.transaction.to, erc721Abi, provider);
    const owner: string = await nft.ownerOf(build.inputs.tokenId);
    if (owner.toLowerCase() !== build.account.toLowerCase()) throw new NameBuildStaleError('owner');
  } else if (build.operation === 'website') {
    const resolver = new ethers.Contract(build.transaction.to, resolverAbi, provider);
    const record: string = await resolver.contenthash(build.inputs.node);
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

export function nameReviews(build: NameBuild): readonly ReviewedRequest[] {
  assertBuilt(build);
  return freeze([
    { kind: 'transaction' as const, account: build.account, transaction: build.transaction },
  ]);
}
