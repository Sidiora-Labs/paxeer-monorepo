// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import { EventEmitter } from 'node:events';
import { WalletInterface, type ConfirmRequest, type WalletTransaction } from '@sidioralabs/paxeer-wallet';
import { createApprovalHost } from '@/wallet/approval/host';
import {
  controllerAbi,
  erc721Abi,
  resolverAbi,
  reverseRegistrarAbi,
  PNS_CHAIN_ID,
  PnsNotConfiguredError,
  type PNSDetailedDomain,
} from './pns';
import {
  buildRenewName,
  buildTransferName,
  buildSetWebsite,
  buildSetPrimaryName,
  buildRegisterName,
  completeRegisterName,
  signNameBuild,
  nameReviews,
  NameBuildStaleError,
  type NameBuild,
  type NameRegistration,
  type NameBuildStaleCause,
} from './pns-build';

const ACCOUNT = `0x${'44'.repeat(20)}`;
const OTHER = `0x${'55'.repeat(20)}`;
const CONTROLLER = `0x${'11'.repeat(20)}`;
const RESOLVER = `0x${'22'.repeat(20)}`;
const REVERSE = `0x${'33'.repeat(20)}`;
const TOKEN = `0x${'66'.repeat(20)}`;
const COMMITMENT = `0x${'ab'.repeat(32)}`;
const HASH = `0x${'cd'.repeat(32)}`;
const DIGEST = `0x${'ef'.repeat(32)}`;
const DURATION = 365 * 24 * 60 * 60;
const DOMAIN: PNSDetailedDomain = {
  id: 'alice',
  name: 'alice.pax',
  tokens: [{ id: '42', contract_hash: TOKEN, type: 'NATIVE_DOMAIN_TOKEN' }],
};
const controllerInterface = new ethers.Interface([
  ...controllerAbi,
  'function commitments(bytes32) view returns (uint256)',
  'function maxCommitmentAge() view returns (uint256)',
]);
const resolverInterface = new ethers.Interface(resolverAbi);
const nftInterface = new ethers.Interface(erc721Abi);

class NameProvider extends ethers.AbstractProvider {
  readonly state = {
    chain: BigInt(PNS_CHAIN_ID),
    nonce: 7,
    base: 1000n,
    premium: 100n,
    available: true,
    minAge: 60n,
    maxAge: 86400n,
    commitment: COMMITMENT,
    committedAt: 0n,
    owner: ACCOUNT,
    record: '0x',
  };
  readonly reads: Array<{ method: string; args: readonly unknown[] }> = [];

  override async getNetwork() {
    this.reads.push({ method: 'getNetwork', args: [] });
    return ethers.Network.from(this.state.chain);
  }

  override async getTransactionCount(address: ethers.AddressLike, blockTag?: ethers.BlockTag) {
    this.reads.push({ method: 'getTransactionCount', args: [address, blockTag] });
    expect(address).toBe(ACCOUNT);
    expect(blockTag).toBe('pending');
    return this.state.nonce;
  }

  override async call(tx: ethers.TransactionRequest): Promise<string> {
    const to = await ethers.resolveAddress(tx.to!);
    const iface =
      to === CONTROLLER
        ? controllerInterface
        : to === TOKEN
          ? nftInterface
          : to === RESOLVER
            ? resolverInterface
            : null;
    if (!iface) throw new Error('Unexpected contract read');
    const parsed = iface.parseTransaction({ data: ethers.hexlify(tx.data!) });
    if (!parsed) throw new Error('Unexpected call data');
    this.reads.push({ method: parsed.name, args: Array.from(parsed.args) });
    const answers: Record<string, readonly unknown[]> = {
      rentPrice: [this.state.base, this.state.premium],
      available: [this.state.available],
      minCommitmentAge: [this.state.minAge],
      maxCommitmentAge: [this.state.maxAge],
      makeCommitment: [this.state.commitment],
      commitments: [this.state.committedAt],
      ownerOf: [this.state.owner],
      contenthash: [this.state.record],
    };
    const answer = answers[parsed.name];
    if (!answer) throw new Error('Unexpected read method');
    return iface.encodeFunctionResult(parsed.fragment, answer);
  }

  override async getBlock(blockTag?: ethers.BlockTag) {
    this.reads.push({ method: 'getBlock', args: [blockTag] });
    expect(blockTag).toBe('latest');
    return new ethers.Block(
      {
        hash: HASH,
        number: 100,
        timestamp: Math.floor(Date.now() / 1000),
        parentHash: ethers.ZeroHash,
        nonce: '0x0000000000000000',
        difficulty: 0n,
        gasLimit: 30000000n,
        gasUsed: 0n,
        miner: ACCOUNT,
        extraData: '0x',
        baseFeePerGas: 0n,
        transactions: [],
      },
      this
    );
  }
}

class NameResponse extends ethers.TransactionResponse {
  constructor(
    provider: ethers.Provider,
    readonly status: number
  ) {
    super(
      {
        blockNumber: 100,
        blockHash: HASH,
        hash: HASH,
        index: 0,
        type: 2,
        to: CONTROLLER,
        from: ACCOUNT,
        nonce: 7,
        gasLimit: 200000n,
        gasPrice: 0n,
        maxPriorityFeePerGas: null,
        maxFeePerGas: null,
        data: '0x',
        value: 0n,
        chainId: BigInt(PNS_CHAIN_ID),
        signature: ethers.Signature.from({ r: ethers.ZeroHash, s: ethers.ZeroHash, v: 27 }),
        accessList: null,
        authorizationList: null,
      },
      provider
    );
  }

  override async wait() {
    return new ethers.TransactionReceipt(
      {
        to: CONTROLLER,
        from: ACCOUNT,
        contractAddress: null,
        hash: HASH,
        index: 0,
        blockHash: HASH,
        blockNumber: 100,
        logsBloom: `0x${'00'.repeat(256)}`,
        logs: [],
        gasUsed: 100000n,
        cumulativeGasUsed: 100000n,
        gasPrice: 0n,
        type: 2,
        status: this.status,
        root: null,
      },
      this.provider
    );
  }
}

class NameSigner extends ethers.VoidSigner {
  readonly requests: ethers.TransactionRequest[] = [];
  status = 1;
  beforeSend?: (tx: ethers.TransactionRequest) => Promise<void>;

  override async sendTransaction(tx: ethers.TransactionRequest) {
    this.requests.push(tx);
    await this.beforeSend?.(tx);
    return new NameResponse(this.provider!, this.status);
  }
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', CONTROLLER);
  vi.stubEnv('NEXT_PUBLIC_PNS_PUBLIC_RESOLVER', RESOLVER);
  vi.stubEnv('NEXT_PUBLIC_PNS_REVERSE_REGISTRAR', REVERSE);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function expectFrozen(value: unknown): void {
  if (value !== null && typeof value === 'object') {
    expect(Object.isFrozen(value)).toBe(true);
    for (const member of Object.values(value)) expectFrozen(member);
  }
}

async function expectStale(action: Promise<unknown>, cause: NameBuildStaleCause) {
  await expect(action).rejects.toBeInstanceOf(NameBuildStaleError);
  await expect(action).rejects.toMatchObject({ cause });
}

function expectedRequest(build: NameBuild): ethers.TransactionRequest {
  const { gas, ...fields } = build.transaction;
  return { ...fields, ...(gas === undefined ? {} : { gasLimit: gas }) };
}

async function name_build_of_a_renewal_holds_the_call_and_the_value_of_today() {
  const provider = new NameProvider();
  const build = await buildRenewName(provider, ACCOUNT, 'alice', DURATION);
  expect(build.transaction).toEqual({
    to: CONTROLLER,
    data: new ethers.Interface(controllerAbi).encodeFunctionData('renew', [
      'alice',
      BigInt(DURATION),
    ]),
    value: 1210n,
    chainId: PNS_CHAIN_ID,
    nonce: 7,
  });
  expect(build).toMatchObject({
    operation: 'renew',
    account: ACCOUNT,
    chainId: PNS_CHAIN_ID,
    inputs: { label: 'alice', durationSeconds: DURATION },
    facts: { price: { base: 1000n, premium: 100n, total: 1100n } },
  });
  expectFrozen(build);
  provider.state.chain = 1n;
  await expectStale(buildRenewName(provider, ACCOUNT, 'alice', DURATION), 'chain');
  vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', undefined);
  await expect(buildRenewName(provider, ACCOUNT, 'alice', DURATION)).rejects.toBeInstanceOf(
    PnsNotConfiguredError
  );
}

async function name_build_of_transfer_website_and_primary_name_holds_the_calls_of_today() {
  const provider = new NameProvider();
  const domain = structuredClone(DOMAIN);
  const transfer = await buildTransferName(provider, ACCOUNT, domain, OTHER);
  const website = await buildSetWebsite(provider, ACCOUNT, 'alice', DIGEST);
  const primary = await buildSetPrimaryName(provider, ACCOUNT, 'alice.pax');
  for (const [build, to, data] of [
    [
      transfer,
      TOKEN,
      new ethers.Interface(erc721Abi).encodeFunctionData('transferFrom', [ACCOUNT, OTHER, 42n]),
    ],
    [
      website,
      RESOLVER,
      new ethers.Interface(resolverAbi).encodeFunctionData('setContenthash', [
        ethers.namehash('alice.pax'),
        `0x70617831${'ef'.repeat(32)}`,
      ]),
    ],
    [
      primary,
      REVERSE,
      new ethers.Interface(reverseRegistrarAbi).encodeFunctionData('setName', ['alice.pax']),
    ],
  ] as const) {
    expect(build.transaction).toEqual({ to, data, value: 0n, chainId: PNS_CHAIN_ID, nonce: 7 });
    expectFrozen(build);
  }
  expect(Object.isFrozen(domain)).toBe(false);
  domain.tokens![0].id = '43';
  expect(transfer.inputs).toMatchObject({ domain: DOMAIN, tokenId: 42n });
  provider.state.owner = OTHER;
  await expectStale(buildTransferName(provider, ACCOUNT, DOMAIN, OTHER), 'owner');
  await expect(
    buildTransferName(provider, ACCOUNT, { id: 'alice', name: 'alice.pax' }, OTHER)
  ).rejects.toThrow('No transferable token found');
  for (const digest of ['0x12', 'ef'.repeat(32), `0x${'gg'.repeat(32)}`])
    await expect(buildSetWebsite(provider, ACCOUNT, 'alice', digest)).rejects.toThrow(TypeError);
  provider.state.chain = 1n;
  for (const build of [
    () => buildTransferName(provider, ACCOUNT, DOMAIN, OTHER),
    () => buildSetWebsite(provider, ACCOUNT, 'alice', DIGEST),
    () => buildSetPrimaryName(provider, ACCOUNT, 'alice.pax'),
  ])
    await expectStale(build(), 'chain');
}

async function name_build_of_a_registration_fixes_secret_tuple_and_value() {
  const provider = new NameProvider();
  const build = await buildRegisterName(provider, ACCOUNT, 'alice', DURATION);
  const registration = build.registration;
  expect(registration.secret).toMatch(/^0x[0-9a-f]{64}$/);
  const addrData = new ethers.Interface(resolverAbi).encodeFunctionData('setAddr', [
    ethers.namehash('alice.pax'),
    ACCOUNT,
  ]);
  const tuple = [
    'alice',
    ACCOUNT,
    BigInt(DURATION),
    registration.secret,
    RESOLVER,
    [addrData],
    1,
    ethers.ZeroHash,
  ];
  expect(registration).toEqual({
    label: 'alice',
    owner: ACCOUNT,
    duration: BigInt(DURATION),
    secret: registration.secret,
    resolver: RESOLVER,
    data: [addrData],
    reverseRecord: 1,
    referrer: ethers.ZeroHash,
    controller: CONTROLLER,
    chainId: PNS_CHAIN_ID,
    commitment: COMMITMENT,
    callData: new ethers.Interface(controllerAbi).encodeFunctionData('register', [tuple]),
    value: 1210n,
  });
  const commitmentCall = provider.reads.find((read) => read.method === 'makeCommitment')!;
  expect(
    Array.from(commitmentCall.args[0] as ethers.Result).map((entry) =>
      entry instanceof ethers.Result ? Array.from(entry) : entry
    )
  ).toEqual(tuple.map((entry, index) => (index === 6 ? 1n : entry)));
  expect(build.transaction).toEqual({
    to: CONTROLLER,
    data: new ethers.Interface(controllerAbi).encodeFunctionData('commit', [COMMITMENT]),
    value: 0n,
    gas: 200000n,
    chainId: PNS_CHAIN_ID,
    nonce: 7,
  });
  expect(build.transactions).toEqual([
    build.transaction,
    {
      to: CONTROLLER,
      data: new ethers.Interface(controllerAbi).encodeFunctionData('register', [tuple]),
      value: 1210n,
      gas: 500000n,
      chainId: PNS_CHAIN_ID,
    },
  ]);
  expect(build.facts).toEqual({
    price: { base: 1000n, premium: 100n, total: 1100n },
    available: true,
    minCommitmentAge: 60n,
    maxCommitmentAge: 86400n,
  });
  expectFrozen(build);
  const next = await buildRegisterName(provider, ACCOUNT, 'alice', DURATION);
  expect(next.registration.secret).not.toBe(registration.secret);
  provider.state.available = false;
  await expectStale(buildRegisterName(provider, ACCOUNT, 'alice', DURATION), 'availability');
  provider.state.chain = 1n;
  await expectStale(buildRegisterName(provider, ACCOUNT, 'alice', DURATION), 'chain');
}

async function name_build_is_signed_with_exactly_its_fields() {
  const provider = new NameProvider();
  const signer = new NameSigner(ACCOUNT, provider);
  const renewal = await buildRenewName(provider, ACCOUNT, 'alice', DURATION);
  const commit = await buildRegisterName(provider, ACCOUNT, 'alice', DURATION);
  for (const build of [renewal, commit]) {
    await expect(signNameBuild(signer, build)).resolves.toBe(HASH);
    expect(signer.requests.at(-1)).toEqual(expectedRequest(build));
    expect(Object.keys(signer.requests.at(-1)!).sort()).toEqual(
      [
        'to',
        'data',
        'value',
        'chainId',
        'nonce',
        ...(build.operation === 'commit' ? ['gasLimit'] : []),
      ].sort()
    );
  }
  expect(signer.requests).toHaveLength(2);
  signer.status = 0;
  await expect(signNameBuild(signer, renewal)).rejects.toThrow('transaction reverted');
  expect(signer.requests).toHaveLength(3);
}

async function built_name_transaction_is_signed_through_the_approval_host_without_a_prompt() {
  const provider = new NameProvider();
  const signer = new NameSigner(ACCOUNT, provider);
  let time = 0;
  const host = createApprovalHost(() => time);
  const requests: ConfirmRequest[] = [];
  const events = new EventEmitter();
  const wallet = new WalletInterface({
    on: (event, listener) => events.on(event, listener),
    removeListener: (event, listener) => events.removeListener(event, listener),
    async request(request) {
      if (request.method === 'eth_requestAccounts' || request.method === 'eth_accounts')
        return [ACCOUNT];
      if (request.method === 'eth_chainId') return ethers.toQuantity(PNS_CHAIN_ID);
      if (request.method !== 'eth_sendTransaction' || !Array.isArray(request.params))
        throw new Error('Unexpected wallet request');
      const confirm: ConfirmRequest = { method: request.method, params: request.params };
      requests.push(confirm);
      const answer = host.confirm(confirm);
      expect(host.current()).toBeNull();
      expect(await answer).toBe(true);
      return HASH;
    },
  });
  signer.beforeSend = async (tx) => {
    if (tx.gasLimit === null) throw new TypeError('Unexpected null gas limit');
    const request: WalletTransaction = {
      to: (await ethers.resolveAddress(tx.to!)) as `0x${string}`,
      data: ethers.hexlify(tx.data!) as `0x${string}`,
      value: ethers.getBigInt(tx.value!),
      chainId: ethers.getNumber(tx.chainId!),
      nonce: tx.nonce!,
      ...(tx.gasLimit === undefined ? {} : { gas: ethers.getBigInt(tx.gasLimit) }),
    };
    await wallet.sendTransaction(request);
  };
  for (const build of [
    await buildRenewName(provider, ACCOUNT, 'alice', DURATION),
    await buildRegisterName(provider, ACCOUNT, 'alice', DURATION),
  ]) {
    const reviews = nameReviews(build);
    expect(reviews).toEqual([
      { kind: 'transaction', account: ACCOUNT, transaction: build.transaction },
    ]);
    expectFrozen(reviews);
    reviews.forEach((review) => host.register(review));
    time += 100;
    await expect(signNameBuild(signer, build)).resolves.toBe(HASH);
    expect(host.current()).toBeNull();
    const rpc = (requests.at(-1)!.params as Record<string, unknown>[])[0];
    expect(rpc).toEqual({
      from: ACCOUNT,
      to: build.transaction.to,
      data: build.transaction.data,
      value: ethers.toQuantity(build.transaction.value),
      chainId: ethers.toQuantity(PNS_CHAIN_ID),
      nonce: '0x7',
      ...(build.operation === 'commit' ? { gas: '0x30d40' } : {}),
    });
    const repeated = host.confirm(requests.at(-1)!);
    expect(host.current()?.request).toBe(requests.at(-1));
    host.answer(host.current()!.id, false);
    await expect(repeated).resolves.toBe(false);
  }
  host.close();
}

async function name_sign_refuses_a_price_above_the_built_value() {
  const provider = new NameProvider();
  const signer = new NameSigner(ACCOUNT, provider);
  const renewal = await buildRenewName(provider, ACCOUNT, 'alice', DURATION);
  const commit = await buildRegisterName(provider, ACCOUNT, 'alice', DURATION);
  provider.state.base = 1111n;
  for (const build of [renewal, commit]) await expectStale(signNameBuild(signer, build), 'price');
  expect(signer.requests).toEqual([]);
  provider.state.base = 1110n;
  await expect(signNameBuild(signer, renewal)).resolves.toBe(HASH);
  expect(signer.requests).toEqual([expectedRequest(renewal)]);
  provider.state.available = false;
  await expectStale(signNameBuild(signer, commit), 'availability');
  expect(signer.requests).toHaveLength(1);
}

async function name_sign_refuses_another_owner_and_another_record() {
  const provider = new NameProvider();
  const signer = new NameSigner(ACCOUNT, provider);
  const transfer = await buildTransferName(provider, ACCOUNT, DOMAIN, OTHER);
  const website = await buildSetWebsite(provider, ACCOUNT, 'alice', DIGEST);
  provider.state.owner = OTHER;
  await expectStale(signNameBuild(signer, transfer), 'owner');
  provider.state.record = '0x70617831' + '01'.repeat(32);
  await expectStale(signNameBuild(signer, website), 'record');
  expect(signer.requests).toEqual([]);
  provider.state.owner = ACCOUNT;
  provider.state.record = '0x';
  for (const build of [
    transfer,
    website,
    await buildSetPrimaryName(provider, ACCOUNT, 'alice.pax'),
  ]) {
    await expect(signNameBuild(signer, build)).resolves.toBe(HASH);
    expect(signer.requests.at(-1)).toEqual(expectedRequest(build));
  }
}

async function name_sign_refuses_a_moved_nonce_another_account_and_another_chain() {
  const provider = new NameProvider();
  const signer = new NameSigner(ACCOUNT, provider);
  const build = await buildRenewName(provider, ACCOUNT, 'alice', DURATION);
  provider.state.nonce++;
  await expectStale(signNameBuild(signer, build), 'nonce');
  provider.state.nonce--;
  const otherSigner = new NameSigner(OTHER, provider);
  const before = provider.reads.length;
  await expectStale(signNameBuild(otherSigner, build), 'account');
  expect(provider.reads).toHaveLength(before);
  provider.state.chain = 1n;
  await expectStale(signNameBuild(signer, build), 'chain');
  await expectStale(signNameBuild(new NameSigner(ACCOUNT), build), 'chain');
  expect(signer.requests).toEqual([]);
  expect(otherSigner.requests).toEqual([]);
}

async function name_sign_refuses_a_value_that_no_build_function_returned() {
  const provider = new NameProvider();
  const signer = new NameSigner(ACCOUNT, provider);
  const build = await buildRenewName(provider, ACCOUNT, 'alice', DURATION);
  const before = provider.reads.length;
  let addressReads = 0;
  class UnreadSigner extends NameSigner {
    override async getAddress() {
      addressReads++;
      return ACCOUNT;
    }
  }
  const unread = new UnreadSigner(ACCOUNT, provider);
  const shaped: NameBuild = {
    operation: 'primary',
    account: ACCOUNT,
    chainId: PNS_CHAIN_ID,
    inputs: { fullName: 'alice.pax' },
    facts: {},
    transaction: build.transaction,
  };
  for (const value of [structuredClone(build), { ...build }, shaped]) {
    await expect(signNameBuild(unread, value)).rejects.toThrow(TypeError);
    expect(() => nameReviews(value)).toThrow(TypeError);
  }
  expect(addressReads).toBe(0);
  expect(provider.reads).toHaveLength(before);
  expect(unread.requests).toEqual([]);
  expect(signer.requests).toEqual([]);
}

async function registration_is_completed_only_when_due_with_the_built_call_and_value() {
  const provider = new NameProvider();
  const initial = await buildRegisterName(provider, ACCOUNT, 'alice', DURATION);
  const registration = structuredClone(initial.registration);
  provider.state.committedAt = BigInt(Math.floor(Date.now() / 1000));
  const waiting = await completeRegisterName(provider, ACCOUNT, registration);
  expect(waiting).toEqual({ status: 'waiting', cause: 'commitment', secondsRemaining: 60n });
  expect(waiting).not.toHaveProperty('build');
  vi.setSystemTime(Date.now() + 59000);
  await expect(completeRegisterName(provider, ACCOUNT, registration)).resolves.toEqual({
    status: 'waiting',
    cause: 'commitment',
    secondsRemaining: 1n,
  });
  vi.setSystemTime(Date.now() + 1000);
  provider.state.nonce = 8;
  provider.state.base = 1110n;
  const completed = await completeRegisterName(provider, ACCOUNT, registration);
  expect(completed.status).toBe('ready');
  if (completed.status !== 'ready') throw new Error('Expected due registration');
  const expectedData = new ethers.Interface(controllerAbi).encodeFunctionData('register', [
    [
      'alice',
      ACCOUNT,
      BigInt(DURATION),
      registration.secret,
      RESOLVER,
      [
        new ethers.Interface(resolverAbi).encodeFunctionData('setAddr', [
          ethers.namehash('alice.pax'),
          ACCOUNT,
        ]),
      ],
      1,
      ethers.ZeroHash,
    ],
  ]);
  expect(completed.build.transaction).toEqual({
    to: CONTROLLER,
    data: expectedData,
    value: 1210n,
    gas: 500000n,
    chainId: PNS_CHAIN_ID,
    nonce: 8,
  });
  expect(completed.build.transaction.data).toBe(registration.callData);
  expect(completed.build.transaction.value).toBe(registration.value);
  expectFrozen(completed);
  const signer = new NameSigner(ACCOUNT, provider);
  await expect(signNameBuild(signer, completed.build)).resolves.toBe(HASH);
  expect(signer.requests).toEqual([expectedRequest(completed.build)]);
  expect(nameReviews(completed.build)).toEqual([
    { kind: 'transaction', account: ACCOUNT, transaction: completed.build.transaction },
  ]);
  provider.state.available = false;
  await expect(completeRegisterName(provider, ACCOUNT, registration)).resolves.toEqual({
    status: 'blocked',
    cause: 'availability',
  });
  await expectStale(signNameBuild(signer, completed.build), 'availability');
  provider.state.available = true;
  provider.state.base = 1111n;
  await expect(completeRegisterName(provider, ACCOUNT, registration)).resolves.toEqual({
    status: 'blocked',
    cause: 'price',
  });
  await expectStale(signNameBuild(signer, completed.build), 'price');
  provider.state.base = 1000n;
  const committedAt = provider.state.committedAt;
  provider.state.committedAt = 0n;
  await expect(completeRegisterName(provider, ACCOUNT, registration)).resolves.toEqual({
    status: 'blocked',
    cause: 'commitment',
  });
  await expectStale(signNameBuild(signer, completed.build), 'commitment');
  provider.state.committedAt = committedAt;
  vi.setSystemTime(Number(committedAt + provider.state.maxAge) * 1000);
  await expect(completeRegisterName(provider, ACCOUNT, registration)).resolves.toEqual({
    status: 'blocked',
    cause: 'commitment',
  });
  await expectStale(signNameBuild(signer, completed.build), 'commitment');
  expect(signer.requests).toHaveLength(1);
  const invalid: NameRegistration[] = [
    { ...registration, label: 'bob' },
    { ...registration, owner: OTHER },
    { ...registration, duration: -1n },
    { ...registration, secret: '0x12' },
    { ...registration, resolver: OTHER },
    { ...registration, controller: OTHER },
    { ...registration, chainId: 1 },
    { ...registration, data: [] },
    { ...registration, data: ['0x12'] },
    { ...registration, referrer: HASH },
    { ...registration, commitment: '0x12' },
    { ...registration, callData: '0x12' },
    { ...registration, value: -1n },
  ];
  const reads = provider.reads.length;
  for (const value of invalid)
    await expect(completeRegisterName(provider, ACCOUNT, value)).rejects.toThrow(TypeError);
  expect(provider.reads).toHaveLength(reads);
  await expectStale(
    completeRegisterName(provider, ACCOUNT, { ...registration, commitment: HASH }),
    'commitment'
  );
}

test(
  name_build_of_a_renewal_holds_the_call_and_the_value_of_today.name,
  name_build_of_a_renewal_holds_the_call_and_the_value_of_today
);
test(
  name_build_of_transfer_website_and_primary_name_holds_the_calls_of_today.name,
  name_build_of_transfer_website_and_primary_name_holds_the_calls_of_today
);
test(
  name_build_of_a_registration_fixes_secret_tuple_and_value.name,
  name_build_of_a_registration_fixes_secret_tuple_and_value
);
test(
  name_build_is_signed_with_exactly_its_fields.name,
  name_build_is_signed_with_exactly_its_fields
);
test(
  built_name_transaction_is_signed_through_the_approval_host_without_a_prompt.name,
  built_name_transaction_is_signed_through_the_approval_host_without_a_prompt
);
test(
  name_sign_refuses_a_price_above_the_built_value.name,
  name_sign_refuses_a_price_above_the_built_value
);
test(
  name_sign_refuses_another_owner_and_another_record.name,
  name_sign_refuses_another_owner_and_another_record
);
test(
  name_sign_refuses_a_moved_nonce_another_account_and_another_chain.name,
  name_sign_refuses_a_moved_nonce_another_account_and_another_chain
);
test(
  name_sign_refuses_a_value_that_no_build_function_returned.name,
  name_sign_refuses_a_value_that_no_build_function_returned
);
test(
  registration_is_completed_only_when_due_with_the_built_call_and_value.name,
  registration_is_completed_only_when_due_with_the_built_call_and_value
);
