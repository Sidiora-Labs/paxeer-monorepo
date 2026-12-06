import { ethers } from 'ethers';
import {
  createNameBuilder,
  controllerAbi,
  resolverAbi,
  erc721Abi,
  reverseRegistrarAbi,
  PnsNotConfiguredError,
  NameBuildStaleError,
  type NameBuild,
  type NameRegistration,
  type NameBuildStaleCause,
} from './index.js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import vector from '../../../../tests/vectors/names/indexer_api_v1.json';
import type { PNSDetailedDomain, PNSDomain, PNSDomainEvent } from './index.js';

import { createNamesClient, namesConfig } from './index.js';
let apiBase = '/names';
const client = () =>
  createNamesClient({
    config: () => namesConfig({ apiBase: apiBase || '/names' }),
    chainId: 125,
    getProvider: () => {
      throw new Error('Unexpected chain read');
    },
  });

const OWNER = '0x2222222222222222222222222222222222222222';
const ADDRESS = '0x1111111111111111111111111111111111111111';
const NAME = 'alice.pax';
const OWNED_PATH =
  `/api/v1/addresses:lookup?address=${OWNER}&owned_by=true&only_active=true&sort=registration_date&order=DESC` as const;
const DETAIL_PATH = '/api/v1/domains/alice.pax';
const EVENTS_PATH = '/api/v1/domains/alice.pax/events?order=DESC';
const ADDRESS_PATH = `/api/v1/addresses/${ADDRESS}` as const;
const LOOKUP_PATH = '/api/v1/domains:lookup?name=alice.pax&only_active=true';

beforeEach(() => {
  apiBase = '/names';
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function pns_helpers_parse_the_committed_indexer_vector() {
  const fetchIndexer = vi.fn<typeof fetch>(async (input) => {
    const path = String(input).slice('/names'.length);
    if (!Object.hasOwn(vector, path)) throw new Error(`Unexpected indexer path: ${path}`);
    return Response.json(vector[path as keyof typeof vector]);
  });
  vi.stubGlobal('fetch', fetchIndexer);
  const {
    fetchOwnedDomains,
    fetchDomainDetail,
    fetchDomainEvents,
    fetchAddressName,
    lookupDomain,
  } = client();

  const owned: PNSDomain[] = await fetchOwnedDomains(OWNER);
  const detail: PNSDetailedDomain | null = await fetchDomainDetail(NAME);
  const events: PNSDomainEvent[] = await fetchDomainEvents(NAME);
  const address: PNSDetailedDomain | null = await fetchAddressName(ADDRESS);
  const matches: PNSDomain[] = await lookupDomain(NAME);

  expect(owned).toEqual(vector[OWNED_PATH].items);
  expect(detail).toEqual(vector[DETAIL_PATH]);
  expect(events).toEqual(vector[EVENTS_PATH].items);
  expect(address).toEqual(vector[ADDRESS_PATH].domain);
  expect(matches).toEqual(vector[LOOKUP_PATH].items);
  expect(owned).toHaveLength(1);
  expect(matches).toHaveLength(1);
  for (const domain of [...owned, detail, address, ...matches]) {
    expect(domain?.name).toBe(NAME);
    expect(domain?.owner?.hash).toBe(OWNER);
    expect(domain?.expiry_date).toBe('2036-07-18T13:20:00Z');
    expect(domain?.protocol?.tld_list).toEqual(['pax']);
  }
  expect(detail?.tokens).toEqual(vector[DETAIL_PATH].tokens);
  expect(address?.resolver_address).toEqual(vector[ADDRESS_PATH].domain.resolver_address);
  // The committed producer vector has eight events; the task text still says seven.
  expect(events).toHaveLength(8);
  expect(events.map((event) => event.action)).toEqual([
    'set_text',
    'transfer',
    'renew',
    'set_contenthash',
    'set_addr',
    'transfer',
    'register',
    'register',
  ]);
  for (let index = 1; index < events.length; index++) {
    expect(Date.parse(events[index - 1].timestamp)).toBeGreaterThanOrEqual(
      Date.parse(events[index].timestamp)
    );
  }
  await expect(fetchAddressName(OWNER)).resolves.toBeNull();
  expect(fetchIndexer.mock.calls.map(([input]) => input)).toEqual([
    `/names${OWNED_PATH}`,
    `/names${DETAIL_PATH}`,
    `/names${EVENTS_PATH}`,
    `/names${ADDRESS_PATH}`,
    `/names${LOOKUP_PATH}`,
    `/names/api/v1/addresses/${OWNER}`,
  ]);
}

async function pns_helpers_use_the_proxy_when_the_base_is_empty() {
  apiBase = '';
  const fetchIndexer = vi.fn<typeof fetch>(async () => Response.json(vector[DETAIL_PATH]));
  vi.stubGlobal('fetch', fetchIndexer);
  const { fetchDomainDetail } = client();

  await expect(fetchDomainDetail(NAME)).resolves.toEqual(vector[DETAIL_PATH]);
  expect(fetchIndexer).toHaveBeenCalledExactlyOnceWith('/names/api/v1/domains/alice.pax');
}

async function pns_helpers_return_empty_when_the_proxy_is_not_configured() {
  const fetchIndexer = vi.fn<typeof fetch>(async () =>
    Response.json({ error: { code: 'name_service_not_configured' } }, { status: 503 })
  );
  vi.stubGlobal('fetch', fetchIndexer);
  const {
    fetchOwnedDomains,
    fetchDomainDetail,
    fetchDomainEvents,
    fetchAddressName,
    lookupDomain,
  } = client();

  await expect(fetchOwnedDomains(OWNER)).resolves.toEqual([]);
  await expect(fetchDomainDetail(NAME)).resolves.toBeNull();
  await expect(fetchDomainEvents(NAME)).resolves.toEqual([]);
  await expect(fetchAddressName(ADDRESS)).resolves.toBeNull();
  await expect(lookupDomain(NAME)).resolves.toEqual([]);
  expect(fetchIndexer.mock.calls.map(([input]) => input)).toEqual([
    `/names${OWNED_PATH}`,
    `/names${DETAIL_PATH}`,
    `/names${EVENTS_PATH}`,
    `/names${ADDRESS_PATH}`,
    `/names${LOOKUP_PATH}`,
  ]);
}

test(
  pns_helpers_parse_the_committed_indexer_vector.name,
  pns_helpers_parse_the_committed_indexer_vector
);
test(
  pns_helpers_use_the_proxy_when_the_base_is_empty.name,
  pns_helpers_use_the_proxy_when_the_base_is_empty
);
test(
  pns_helpers_return_empty_when_the_proxy_is_not_configured.name,
  pns_helpers_return_empty_when_the_proxy_is_not_configured
);

test('lookup reports a failed read separately from a successful miss', async () => {
  const { lookup } = await import('./index.js');
  const fetchIndexer = vi.fn<typeof fetch>();
  const ports = {
    config: () => namesConfig({ apiBase: '/names' }),
    chainId: 125,
    getProvider: () => {
      throw new Error('Unexpected chain read');
    },
    fetch: fetchIndexer,
  };
  fetchIndexer.mockResolvedValueOnce(Response.json({ items: [] }));
  await expect(lookup(ports, 'missing.pax')).resolves.toEqual([]);
  fetchIndexer.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(lookup(ports, 'alice.pax')).rejects.toThrow('Name lookup unavailable');
  fetchIndexer.mockRejectedValueOnce(new TypeError('Connection failed'));
  await expect(lookup(ports, 'alice.pax')).rejects.toThrow('Connection failed');
});

test.each([
  null,
  [],
  'unavailable',
  { error: { code: 'unavailable' } },
  { resolved_address: 'invalid' },
  { resolved_address: {} },
  { resolved_address: { hash: 123 } },
  { resolved_address: { hash: '0x1234' } },
])('a malformed domain response is a failure: %j', async (body) => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json(body)));
  await expect(client().fetchDomainDetail(NAME)).rejects.toThrow('Name unavailable');
});

test('a bound lookup uses its own injected transport and indexer base', async () => {
  const domains = vector[LOOKUP_PATH].items;
  const fetchIndexer = vi.fn<typeof fetch>(async () => Response.json({ items: domains }));
  const otherFetch = vi.fn<typeof fetch>(async () => Response.json({ items: [] }));
  const getProvider = () => {
    throw new Error('Unexpected chain read');
  };
  const first = createNamesClient({
    config: () => namesConfig({ apiBase: '/first' }),
    chainId: 125,
    getProvider,
    fetch: fetchIndexer,
  });
  const second = createNamesClient({
    config: () => namesConfig({ apiBase: '/second' }),
    chainId: 125,
    getProvider,
    fetch: otherFetch,
  });
  await expect(first.lookup(NAME)).resolves.toEqual(domains);
  await expect(second.lookup(NAME)).resolves.toEqual([]);
  expect(fetchIndexer).toHaveBeenCalledExactlyOnceWith(`/first${LOOKUP_PATH}`);
  expect(otherFetch).toHaveBeenCalledExactlyOnceWith(`/second${LOOKUP_PATH}`);
});

describe('reviewed name builds', () => {
  let settings: import('./index.js').NamesEnvironment = {};
  const setSetting = (key: keyof typeof settings, value: string | undefined) => {
    settings[key] = value;
  };
  const PNS_CHAIN_ID = 125;
  const {
    buildRenewName,
    buildTransferName,
    buildSetWebsite,
    buildSetPrimaryName,
    buildRegisterName,
    completeRegisterName,
    signNameBuild,
    nameReviews,
  } = createNameBuilder({
    config: () => namesConfig(settings),
    chainId: PNS_CHAIN_ID,
    getProvider: () => {
      throw new Error('Unexpected chain read');
    },
  });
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
    setSetting('controller', CONTROLLER);
    setSetting('publicResolver', RESOLVER);
    setSetting('reverseRegistrar', REVERSE);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    settings = {};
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
    setSetting('controller', undefined);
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
});
