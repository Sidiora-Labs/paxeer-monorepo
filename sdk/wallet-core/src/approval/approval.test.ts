import { ethers } from 'ethers';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { buildSwap, NATIVE_PAX, quoteNetwork, setSwapNetwork } from '../swap/index.js';
import { CONTRACTS, TOKENS } from '../swap/sdk/index.js';
import { buildRenewName, controllerAbi, namesConfig, type NamesPorts } from '../names/index.js';
import { callFacts, createCallFacts } from './call-facts.js';
import {
  approvalFacts,
  reviewedFacts,
  registrationCovers,
  type ConfirmRequest,
  type ReviewedRequest,
  type WalletTransaction,
} from './request.js';
import {
  APPROVAL_REGISTRATION_MS,
  ApprovalRegistrationError,
  createApprovalHost,
  createReviewedRegistry,
  registerReviewed,
  takeReviewed,
} from './registry.js';

const FIRST = {
  id: 'first',
  name: 'Daily spending',
  address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
};
const SECOND = {
  id: 'second',
  name: 'Savings',
  address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
};
const TO = '0x1111111111111111111111111111111111111111';
const transaction: WalletTransaction = {
  to: TO,
  value: 1n,
  data: '0x1234',
  chainId: 125,
  gas: 21000n,
  maxFeePerGas: 2n,
  maxPriorityFeePerGas: 1n,
  nonce: 3,
};
const review: ReviewedRequest = { kind: 'transaction', account: FIRST.address, transaction };

function request(changes: Record<string, unknown> = {}): ConfirmRequest {
  return {
    method: 'eth_sendTransaction',
    params: [
      {
        from: FIRST.address,
        to: TO,
        value: '0x1',
        data: '0x1234',
        chainId: '0x7d',
        gas: '0x5208',
        maxFeePerGas: '0x2',
        maxPriorityFeePerGas: '0x1',
        nonce: '0x3',
        ...changes,
      },
    ],
  };
}

function message(account = FIRST.address): ConfirmRequest {
  return { method: 'personal_sign', params: ['0x1234', account] };
}

afterEach(() => vi.useRealTimers());

test('the public registry takes a reviewed transaction once', () => {
  const release = registerReviewed({ account: FIRST.address, transaction });
  expect(takeReviewed(request())).toBe(true);
  expect(takeReviewed(request())).toBe(false);
  release();
  release();
});

class BuildProvider extends ethers.AbstractProvider {
  reads = 0;

  constructor(private readonly chainId: number) {
    super();
  }

  override async getNetwork() {
    this.reads++;
    return ethers.Network.from(this.chainId);
  }

  override async getTransactionCount(account: ethers.AddressLike, blockTag?: ethers.BlockTag) {
    this.reads++;
    expect(account).toBe(FIRST.address);
    expect(blockTag).toBe('pending');
    return 3;
  }

  override async call(tx: ethers.TransactionRequest) {
    this.reads++;
    expect(tx.to).toBe(TO);
    const iface = new ethers.Interface(controllerAbi);
    const decoded = iface.parseTransaction({ data: ethers.hexlify(tx.data!) });
    expect(decoded?.name).toBe('rentPrice');
    return iface.encodeFunctionResult('rentPrice', [ethers.parseEther('1'), 0n]);
  }
}

test('the package decodes a real swap build without an app decoder or additional reads', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
  const provider = new BuildProvider(125);
  setSwapNetwork({
    chainId: 125,
    endpoint: 'http://127.0.0.1:8545',
    provider,
    indexerUrl: '/indexer',
    metadataUrl: '/metadata',
  });
  const quote = {
    network: quoteNetwork(Date.now() + 30000),
    protocol: 'pecor' as const,
    protocolLabel: 'PECOR',
    tokenIn: NATIVE_PAX,
    tokenOut: TOKENS.USDC,
    amountIn: ethers.parseEther('1').toString(),
    amountOut: '2000000',
    amountOutDisplay: '2',
    fee: '0',
    feeBps: 0,
    priceImpact: 0,
    sufficient: true,
  };
  const build = await buildSwap(
    quote,
    {
      tokenIn: quote.tokenIn,
      tokenOut: quote.tokenOut,
      amountIn: quote.amountIn,
      slippageBps: 100,
      recipient: FIRST.address,
    },
    FIRST.address
  );
  const tx = build.transactions[0]!.transaction;
  const reads = provider.reads;
  expect(callFacts(tx)).toMatchObject({
    kind: 'swap',
    rows: expect.arrayContaining([
      { label: 'Swap contract', value: `PECOR (${CONTRACTS.PECOR})` },
      { label: 'Paid', value: '1.0 PAX' },
      { label: 'Minimum received', value: `1.98 USDC (${TOKENS.USDC.address})` },
    ]),
  });
  expect(callFacts({ ...tx, chainId: 126 })).toBeUndefined();
  const registry = createReviewedRegistry();
  registry.registerReviewed(build);
  expect(
    registry.takeReviewed({ account: FIRST.address, transaction: { ...tx, nonce: 4 } })
  ).toBe(false);
  expect(registry.takeReviewed({ account: FIRST.address, transaction: tx })).toBe(true);
  expect(registry.takeReviewed({ account: FIRST.address, transaction: tx })).toBe(false);
  registry.registerReviewed(build);
  vi.advanceTimersByTime(30000);
  expect(registry.takeReviewed({ account: FIRST.address, transaction: tx })).toBe(false);
  expect(provider.reads).toBe(reads);
});

test('name builds decode with the same validated configuration and chain as their builder', async () => {
  const provider = new BuildProvider(126);
  let config = namesConfig({
    controller: TO,
    publicResolver: FIRST.address,
    reverseRegistrar: SECOND.address,
  });
  const ports: NamesPorts = { config: () => config, chainId: 126, getProvider: () => provider };
  const build = await buildRenewName(ports, provider, FIRST.address, 'alice', 31536000);
  const decode = createCallFacts({ names: ports });
  const reads = provider.reads;
  expect(decode(build.transaction)).toMatchObject({
    kind: 'name',
    request: 'Name renewal',
    rows: expect.arrayContaining([
      { label: 'Name', value: '"alice.pax"' },
      { label: 'Duration', value: '31536000 seconds' },
    ]),
  });
  expect(decode({ ...build.transaction, chainId: 125 })).toBeUndefined();
  expect(decode({ ...build.transaction, to: SECOND.address })).toBeUndefined();
  const registry = createReviewedRegistry();
  registry.registerReviewed(build);
  expect(registry.takeReviewed({ account: FIRST.address, transaction: build.transaction })).toBe(true);
  expect(registry.takeReviewed({ account: FIRST.address, transaction: build.transaction })).toBe(false);
  config = namesConfig({});
  expect(decode(build.transaction)).toBeUndefined();
  expect(provider.reads).toBe(reads);
});

test('a build registers each transaction once and release removes its remaining entries', () => {
  const registry = createReviewedRegistry(() => 1000);
  const second = { ...transaction, nonce: 4 };
  const release = registry.registerReviewed({
    account: FIRST.address,
    chainId: 125,
    transactions: [{ transaction }, { transaction: second }],
  });
  expect(registry.takeReviewed(request())).toBe(true);
  expect(registry.takeReviewed(request())).toBe(false);
  release();
  expect(registry.takeReviewed(request({ nonce: '0x4' }))).toBe(false);
  registry.registerReviewed({ account: FIRST.address, transactions: [transaction, second] });
  expect(registry.takeReviewed({ account: FIRST.address, transaction })).toBe(true);
  expect(registry.takeReviewed(request({ nonce: '0x4' }))).toBe(true);
});

test('expiry uses the earliest registration, quote, build or transaction deadline', () => {
  for (const [extra, options, duration] of [
    [{}, undefined, APPROVAL_REGISTRATION_MS],
    [{}, { until: 1500 }, 500],
    [{ expiresAt: 1600 }, undefined, 600],
    [{ quote: { network: { expiresAt: 1700 } } }, undefined, 700],
    [{ params: { deadline: 2 } }, undefined, 1000],
    [{ expiresAt: 100000 }, { until: 200000 }, APPROVAL_REGISTRATION_MS],
  ] as const) {
    let time = 1000;
    const registry = createReviewedRegistry(() => time);
    const build = { account: FIRST.address, transaction, ...extra };
    registry.registerReviewed(build, options);
    registry.registerReviewed(build, options);
    time += duration - 1;
    expect(registry.takeReviewed(request())).toBe(true);
    time++;
    expect(registry.takeReviewed(request())).toBe(false);
  }
});

test('the public registry reads the clock when it is used', () => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const release = registerReviewed(review);
  vi.advanceTimersByTime(APPROVAL_REGISTRATION_MS);
  expect(takeReviewed(request())).toBe(false);
  release();
});

test('a changed transaction cannot consume a review', () => {
  for (const change of [
    { from: SECOND.address },
    { to: SECOND.address },
    { value: '0x2' },
    { data: '0x1235' },
    { chainId: '0x7e' },
    { gas: '0x5209' },
    { maxFeePerGas: '0x3' },
    { maxPriorityFeePerGas: '0x2' },
    { nonce: '0x4' },
    { nonce: undefined },
  ]) {
    const registry = createReviewedRegistry(() => 0);
    registry.registerReviewed(review);
    expect(registry.takeReviewed(request(change))).toBe(false);
    expect(registry.takeReviewed(request())).toBe(true);
  }
});

test('reviewed legacy gas prices must match and can be consumed only once', () => {
  for (const gasPrice of [0n, 2n]) {
    const legacy = {
      ...transaction,
      gasPrice,
      maxFeePerGas: undefined,
      maxPriorityFeePerGas: undefined,
    };
    const reviewed = { account: FIRST.address, transaction: legacy };
    const requested = {
      gasPrice: ethers.toQuantity(gasPrice),
      maxFeePerGas: undefined,
      maxPriorityFeePerGas: undefined,
    };
    expect(reviewedFacts({ kind: 'transaction', ...reviewed })).toEqual(
      approvalFacts(request(requested))
    );
    expect(approvalFacts(request(requested))).toMatchObject({ gasPrice });
    for (const change of [
      { gasPrice: gasPrice + 1n },
      { gasPrice: undefined },
      { gasPrice: undefined, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n },
    ]) {
      const registry = createReviewedRegistry(() => 0);
      registry.registerReviewed(reviewed);
      expect(
        registry.takeReviewed({ ...reviewed, transaction: { ...legacy, ...change } })
      ).toBe(false);
      expect(
        registry.takeReviewed(
          request({
            ...requested,
            ...Object.fromEntries(
              Object.entries(change).map(([field, value]) => [
                field,
                value === undefined ? undefined : ethers.toQuantity(value),
              ])
            ),
          })
        )
      ).toBe(false);
      expect(registry.takeReviewed(request(requested))).toBe(true);
      expect(registry.takeReviewed(request(requested))).toBe(false);
    }
    const registry = createReviewedRegistry(() => 0);
    registry.registerReviewed(reviewed);
    legacy.gasPrice++;
    expect(registry.takeReviewed(reviewed)).toBe(false);
    expect(registry.takeReviewed(request({ ...requested, gasPrice: `0x0${gasPrice}` }))).toBe(true);
  }
});

test('malformed legacy prices and conflicting fee fields grant no approvals', () => {
  const legacy = {
    ...transaction,
    gasPrice: 2n,
    maxFeePerGas: undefined,
    maxPriorityFeePerGas: undefined,
  };
  const reviewed = { kind: 'transaction' as const, account: FIRST.address, transaction: legacy };
  const requested = {
    gasPrice: '0x2',
    maxFeePerGas: undefined,
    maxPriorityFeePerGas: undefined,
  };
  const registry = createReviewedRegistry(() => 0);
  registry.registerReviewed(reviewed);
  for (const gasPrice of ['2', '0x', '0xgg', '-0x1', '0x1.5', '', null, 2, 2n]) {
    const malformed = request({ ...requested, gasPrice });
    expect(approvalFacts(malformed)).toBeNull();
    expect(registry.takeReviewed(malformed)).toBe(false);
  }
  for (const change of [
    { maxFeePerGas: 2n },
    { maxPriorityFeePerGas: 1n },
    { maxFeePerGas: 2n, maxPriorityFeePerGas: 1n },
  ]) {
    const conflicting = { ...reviewed, transaction: { ...legacy, ...change } };
    const malformed = request({
      ...requested,
      ...Object.fromEntries(
        Object.entries(change).map(([field, value]) => [field, ethers.toQuantity(value)])
      ),
    });
    expect(approvalFacts(malformed)).toBeNull();
    expect(reviewedFacts(conflicting)).toBeNull();
    expect(registry.takeReviewed(malformed)).toBe(false);
    expect(registry.takeReviewed(conflicting)).toBe(false);
    const empty = createReviewedRegistry(() => 0);
    empty.registerReviewed(conflicting);
    expect(empty.takeReviewed(request(requested))).toBe(false);
  }
  for (const gasPrice of [-1n, null, NaN, '0x2', {}]) {
    const malformed = {
      ...reviewed,
      transaction: { ...legacy, gasPrice } as WalletTransaction,
    };
    expect(reviewedFacts(malformed)).toBeNull();
    expect(registry.takeReviewed(malformed)).toBe(false);
    const empty = createReviewedRegistry(() => 0);
    empty.registerReviewed(malformed);
    expect(empty.takeReviewed(request(requested))).toBe(false);
  }
  expect(registry.takeReviewed(request(requested))).toBe(true);
});

test('a higher legacy gas price asks for approval without consuming the reviewed transaction', async () => {
  const host = createApprovalHost();
  host.setAccounts({ accounts: [FIRST], activeAccount: FIRST });
  host.register({
    kind: 'transaction',
    account: FIRST.address,
    transaction: {
      ...transaction,
      gasPrice: 2n,
      maxFeePerGas: undefined,
      maxPriorityFeePerGas: undefined,
    },
  });
  const requested = {
    gasPrice: '0x2',
    maxFeePerGas: undefined,
    maxPriorityFeePerGas: undefined,
  };
  const pending = host.confirm(request({ ...requested, gasPrice: '0x3' }));
  expect(host.current()?.facts).toMatchObject({ kind: 'transaction', gasPrice: 3n });
  host.answer(host.current()!.id, false);
  await expect(pending).resolves.toBe(false);
  await expect(host.confirm(request(requested))).resolves.toBe(true);
  expect(host.current()).toBeNull();
  host.close();
});

test('registered facts are snapshots and matching ignores address and byte case', () => {
  const registry = createReviewedRegistry(() => 0);
  const mutable = { ...transaction, data: '0xaabb' as const };
  registry.registerReviewed({ account: FIRST.address, transaction: mutable });
  mutable.value = 2n;
  expect(registry.takeReviewed({ account: FIRST.address, transaction: mutable })).toBe(false);
  expect(
    registry.takeReviewed(request({ from: FIRST.address.toLowerCase(), data: '0xAABB' }))
  ).toBe(true);
});

test('invalid expiry and invalid builds grant no approvals', () => {
  const registry = createReviewedRegistry(() => 0);
  for (const until of [NaN, Infinity, -Infinity]) {
    expect(() => registry.registerReviewed(review, { until })).toThrow(ApprovalRegistrationError);
    expect(() =>
      registry.registerReviewed({ account: FIRST.address, transaction, expiresAt: until })
    ).toThrow(ApprovalRegistrationError);
  }
  registry.registerReviewed(review, { until: 0 });
  registry.registerReviewed({ account: FIRST.address, chainId: 126, transaction });
  registry.registerReviewed({
    account: FIRST.address,
    transactions: [transaction, { ...transaction, chainId: undefined }],
  });
  expect(registry.takeReviewed(request())).toBe(false);
});

test('the request model refuses malformed calls and binds every specified fee', () => {
  const facts = reviewedFacts(review)!;
  expect(facts).toEqual(approvalFacts(request()));
  expect(
    registrationCovers(facts, approvalFacts(request({ gas: undefined, gasLimit: '0x5208' }))!)
  ).toBe(true);
  for (const change of [
    { chainId: '125' },
    { chainId: '0x0' },
    { chainId: '0x20000000000000' },
    { from: 'invalid' },
    { value: -1n },
    { data: '0x1' },
    { nonce: '3' },
    { gasLimit: '0x5208' },
  ])
    expect(approvalFacts(request(change))).toBeNull();
  const unspecified = reviewedFacts({
    kind: 'transaction',
    account: FIRST.address,
    transaction: { to: TO, value: 1n, data: '0x1234', chainId: 125 },
  })!;
  expect(registrationCovers(unspecified, facts)).toBe(true);
  expect(registrationCovers(facts, unspecified)).toBe(false);
});

test('unreviewed transactions, messages and typed data ask every time', async () => {
  const host = createApprovalHost();
  const requests = [
    request(),
    message(),
    {
      method: 'eth_signTypedData_v4',
      params: [FIRST.address, '{"domain":{},"message":{}}'],
    },
  ];
  for (const entry of [...requests, ...requests]) {
    const pending = host.confirm(entry);
    expect(host.current()?.request).toBe(entry);
    host.answer(host.current()!.id, true);
    await expect(pending).resolves.toBe(true);
  }
  host.close();
});

test('a reviewed transaction needs no second prompt and cannot approve typed data', async () => {
  const host = createApprovalHost();
  host.register(review);
  await expect(host.confirm(request())).resolves.toBe(true);
  expect(host.current()).toBeNull();
  const typed = { method: 'eth_signTypedData_v4', params: [FIRST.address, '{}'] };
  const facts = approvalFacts(typed)!;
  expect(registrationCovers(facts, facts)).toBe(false);
  const pending = host.confirm(typed);
  expect(host.current()?.facts.kind).toBe('typed-data');
  host.close();
  await expect(pending).resolves.toBe(false);
});

test('a request for another account is refused with its name and code 4001 before review matching', async () => {
  const host = createApprovalHost();
  host.register({ kind: 'message', account: SECOND.address, message: 'Reviewed' });
  host.setAccounts({ accounts: [FIRST, SECOND], activeAccount: FIRST });
  host.register({ kind: 'message', account: SECOND.address, message: 'Reviewed' });
  for (const entry of [
    message(SECOND.address.toLowerCase()),
    {
      method: 'personal_sign',
      params: [ethers.hexlify(ethers.toUtf8Bytes('Reviewed')), SECOND.address],
    },
    { method: 'eth_signTypedData_v4', params: [SECOND.address, '{}'] },
    request({ from: SECOND.address }),
  ]) {
    await expect(host.confirm(entry)).rejects.toMatchObject({
      code: 4001,
      message: `Request for ${SECOND.name} refused: this account is not active.`,
    });
    expect(host.current()).toBeNull();
  }
  host.setAccounts({ accounts: [FIRST, SECOND], activeAccount: null });
  await expect(host.confirm(message())).rejects.toMatchObject({ code: 4001 });
  host.close();
});

test('the signing account is copied and account changes refuse all pending confirmations and clear reviews', async () => {
  const host = createApprovalHost();
  const first = { ...FIRST };
  host.setAccounts({ accounts: [first, SECOND], activeAccount: first });
  first.name = 'Changed outside approval';
  const pending = [host.confirm(message(FIRST.address.toLowerCase())), host.confirm(request())];
  expect(host.current()?.account).toEqual(FIRST);
  const id = host.current()!.id;
  host.register(review);
  host.setAccounts({ accounts: [FIRST, SECOND], activeAccount: SECOND });
  host.answer(id, true);
  await expect(Promise.all(pending)).resolves.toEqual([false, false]);
  expect(host.current()).toBeNull();
  host.setAccounts({ accounts: [FIRST, SECOND], activeAccount: FIRST });
  const repeated = host.confirm(request());
  expect(host.current()).not.toBeNull();
  host.close();
  await expect(repeated).resolves.toBe(false);
});

test('renaming preserves pending requests, while a new identity at the same address cancels them', async () => {
  const host = createApprovalHost();
  host.setAccounts({ accounts: [FIRST], activeAccount: FIRST });
  const pending = host.confirm(message());
  const id = host.current()!.id;
  host.setAccounts({ accounts: [FIRST], activeAccount: { ...FIRST, name: 'Renamed' } });
  expect(host.current()?.id).toBe(id);
  host.setAccounts({ accounts: [FIRST], activeAccount: { ...FIRST, id: 'replacement' } });
  await expect(pending).resolves.toBe(false);
  expect(host.current()).toBeNull();
  host.close();
});

describe('call facts', () => {
  test('decodes an ERC-20 transfer with known precision or raw units', async () => {
    const { callFacts } = await import('./call-facts.js');
    const { ERC20_ABI } = await import('../swap/sdk/index.js');
    const tx = {
      to: TO,
      value: 0n,
      chainId: 125,
      data: new ethers.Interface(ERC20_ABI).encodeFunctionData('transfer', [
        SECOND.address,
        1234567n,
      ]),
    };
    expect(
      callFacts(tx, { symbol: 'USD', decimals: 6, decimals_known: true, token_type: 'ERC-20' })
    ).toMatchObject({
      kind: 'token-transfer',
      rows: [
        { label: 'Recipient', value: SECOND.address },
        { label: 'Token amount', value: '1.234567 USD' },
        { label: 'Token contract', value: TO },
      ],
    });
    expect(callFacts(tx)?.rows[1]?.value).toBe('1234567 raw units');
  });

  test('decodes a token approval and exposes its unlimited flag', async () => {
    const { callFacts } = await import('./call-facts.js');
    const { ERC20_ABI } = await import('../swap/sdk/index.js');
    const iface = new ethers.Interface(ERC20_ABI);
    for (const amount of [5n, ethers.MaxUint256]) {
      expect(
        callFacts({
          to: TO,
          value: 0n,
          chainId: 126,
          data: iface.encodeFunctionData('approve', [SECOND.address, amount]),
        })
      ).toMatchObject({
        kind: 'approval',
        unlimited: amount === ethers.MaxUint256,
        rows: [
          { label: 'Token contract', value: TO },
          { label: 'Spender', value: SECOND.address },
          {
            label: 'Token amount',
            value: amount === ethers.MaxUint256 ? 'Unlimited' : '5 raw units',
          },
        ],
      });
    }
  });

  test('decodes and consumes a reviewed swap using the configured contracts and network', async () => {
    const { createCallFacts, callFacts: unconfiguredFacts } = await import('./call-facts.js');
    const { PECOR_ABI } = await import('../swap/sdk/index.js');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
    const usdc = { address: SECOND.address, decimals: 6, symbol: 'USDC' };
    const native = { address: ethers.ZeroAddress, decimals: 18, symbol: 'PAX' };
    let chainId = 125;
    const callFacts = createCallFacts({
      swap: {
        CONTRACTS: { PECOR: TO, Router: FIRST.address, PECORRouter: ethers.ZeroAddress },
        TOKENS: { USDC: usdc, USDL: { ...usdc, symbol: 'USDL' } },
        NATIVE_TOKEN: native,
        getSwapNetwork: () => ({ chainId }),
      },
    });
    const tx = {
      to: TO,
      value: ethers.parseEther('1'),
      chainId: 125,
      nonce: 3,
      data: new ethers.Interface(PECOR_ABI).encodeFunctionData('swapExactInNative', [
        usdc.address,
        1980000n,
        Math.floor(Date.now() / 1000) + 30,
      ]) as `0x${string}`,
    };
    const build = {
      account: FIRST.address,
      chainId: 125,
      params: { deadline: Math.floor(Date.now() / 1000) + 30 },
      transactions: [{ kind: 'swap', transaction: tx }],
    };
    const facts = callFacts(tx)!;
    expect(facts).toMatchObject({ kind: 'swap', request: 'Swap' });
    expect(facts.rows).toEqual(
      expect.arrayContaining([
        { label: 'Swap contract', value: `PECOR (${TO})` },
        { label: 'Paid', value: '1.0 PAX' },
        { label: 'Deadline', value: '2026-12-02T12:00:30.000Z' },
      ])
    );
    expect(facts.rows.find((row) => row.label === 'Minimum received')?.value).toContain(
      '1.98 USDC'
    );
    expect(callFacts({ ...tx, chainId: 126 })).toBeUndefined();
    expect(callFacts({ ...tx, to: SECOND.address })).toBeUndefined();
    expect(callFacts({ ...tx, data: tx.data.slice(0, 10) })?.kind).toBe('undecoded');
    expect(unconfiguredFacts(tx)).toBeUndefined();
    chainId = 126;
    expect(callFacts(tx)).toBeUndefined();
    const registry = createReviewedRegistry();
    registry.registerReviewed(build);
    expect(
      registry.takeReviewed({
        account: FIRST.address,
        transaction: { ...tx, value: tx.value + 1n },
      })
    ).toBe(false);
    expect(registry.takeReviewed({ account: FIRST.address, transaction: tx })).toBe(true);
    expect(registry.takeReviewed({ account: FIRST.address, transaction: tx })).toBe(false);
    registry.registerReviewed(build);
    vi.advanceTimersByTime(30000);
    expect(registry.takeReviewed({ account: FIRST.address, transaction: tx })).toBe(false);
  });
});
