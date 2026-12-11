import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import React, { act, useState } from 'react';
import { CreateFormFields } from './create-form-fields';
import {
  createPublicClient,
  createWalletClient,
  createTestClient,
  decodeFunctionData,
  defineChain,
  http,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import {
  ChainCreationAdapter,
  KnownPurchaseNotSubmittedError,
  creationFunding,
  type FirstPurchaseQuote,
  type LaunchDeployment,
} from './creation-adapters';
import {
  validateCreationDraft,
  type CreationDraftV2,
  type CreationStorage,
} from './creation-storage';
import { CreationController } from './creation-controller';
import { MemoryCreationStore } from './creation-wire.fixture';
import { runtimeCreationAdmission } from './cap-admission';
import {
  loadRuntimeAuthority,
  parsePrivateFixtureAuthorityProfileV1,
} from '@/core/runtime-authority';

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const previousDialog = Object.getOwnPropertyDescriptor(globalThis, 'HTMLDialogElement');
const originalFetch = globalThis.fetch;
let browser: JSDOM | undefined;
beforeAll(() => {
  const file = process.env.L27_AUTHORITY_PROFILE;
  if (!file) throw new Error('Owned creation authority profile is required');
  const profile = parsePrivateFixtureAuthorityProfileV1(
    JSON.parse(readFileSync(file, 'utf8'))
  );
  browser = new JSDOM('', { url: profile.applicationOrigin });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser.window });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: browser.window.document,
  });
  Object.defineProperty(globalThis, 'HTMLDialogElement', {
    configurable: true,
    value: browser.window.HTMLDialogElement,
  });
  globalThis.fetch = (input, init) =>
    originalFetch(
      typeof input === 'string' ? new URL(input, profile.applicationOrigin) : input,
      init
    );
});
afterAll(() => {
  globalThis.fetch = originalFetch;
  browser?.window.close();
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
  else Reflect.deleteProperty(globalThis, 'document');
  if (previousDialog) Object.defineProperty(globalThis, 'HTMLDialogElement', previousDialog);
  else Reflect.deleteProperty(globalThis, 'HTMLDialogElement');
});

async function createFormSubmitsTheSameDraftWithClosedAndOpenOptions(initial: CreationDraftV2): Promise<CreationDraftV2> {
  const { createRoot } = await import('react-dom/client');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const submitted: CreationDraftV2[] = [];
  function Form() {
    const [value, setValue] = useState(initial);
    return <form onSubmit={event => { event.preventDefault(); submitted.push(value); }}>
      <CreateFormFields draft={value} errors={validateCreationDraft(value)} locked={false}
        onEdit={(key, next) => setValue(current => ({ ...current, [key]: next }))}
        registeredOpticals={[]} registry={{ state: 'ready' }} opticalReason={() => null} />
      <button type="submit">Create coin</button>
    </form>;
  }
  const previousActEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => root.render(<Form />));
    const rows = [...host.querySelectorAll<HTMLElement>('summary')];
    expect(rows).toHaveLength(4);
    expect(rows.map(row => row.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false', 'false']);
    await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    for (const row of rows) await act(async () => row.click());
    expect(rows.map(row => row.getAttribute('aria-expanded'))).toEqual(['true', 'true', 'true', 'true']);
    await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    for (const row of rows) await act(async () => row.click());
    await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(submitted).toEqual([initial, initial, initial]);
    expect(submitted[0].socialLinks).toEqual([]);
    expect(submitted[0].feeStrategy).toBe(0);
    expect(submitted[0].opticalSelection).toBe('standard');
    return submitted[0];
  } finally {
    await act(async () => root.unmount());
    host.remove();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
}

it('executes creation fee, exact approval, native hash resolution and protected first purchase against real compiled chain125 contracts', async () => {
  const file = process.env.L27_PHASE2_FIXTURE;
  if (!file)
    throw new Error(
      'Run the owned chain fixture with --phase2; no synthetic provider is accepted.'
    );
  const fixture = JSON.parse(readFileSync(file, 'utf8')).phase2 as {
    ownedFixture: boolean;
    rpcUrl: string;
    creator: Address;
    admin: Address;
    accounts: Address[];
    deployment: LaunchDeployment;
    createA: string;
    createB: string;
  };
  expect(fixture.ownedFixture).toBe(true);
  const origin = new URL(fixture.rpcUrl);
  expect(origin.hostname).toBe('127.0.0.1');
  const chain = defineChain({
    id: 125,
    name: 'L27 owned chain',
    nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 },
    rpcUrls: { default: { http: [fixture.rpcUrl] } },
  });
  const client = createPublicClient({ chain, cacheTime: 0, transport: http(fixture.rpcUrl) }),
    wallet = createWalletClient({
      account: fixture.creator,
      chain,
      transport: http(fixture.rpcUrl),
    }),
    admin = createWalletClient({
      account: fixture.admin,
      chain,
      transport: http(fixture.rpcUrl),
    });
  expect(await client.getChainId()).toBe(125);
  expect(await wallet.getAddresses()).toEqual(fixture.accounts);
  expect(wallet.account.address).toBe(fixture.creator);
  expect(await admin.getAddresses()).toEqual(fixture.accounts);
  expect(admin.account.address).toBe(fixture.admin);
  const scope = {
    creator: fixture.creator.toLowerCase(),
    chainId: 125,
    epoch: 1,
  };
  const profileFile = process.env.L27_AUTHORITY_PROFILE;
  if (!profileFile)
    throw new Error(
      'Set L27_AUTHORITY_PROFILE to the owned private-fixture authority profile; creation admission is never bypassed.'
    );
  const authority = await loadRuntimeAuthority(
    AbortSignal.timeout(30000),
    parsePrivateFixtureAuthorityProfileV1(JSON.parse(readFileSync(profileFile, 'utf8')))
  );
  const adapter = new ChainCreationAdapter(
    client as PublicClient,
    wallet as WalletClient,
    fixture.deployment,
    () => scope,
    runtimeCreationAdmission(authority, fixture.deployment)
  );
  const draft = await createFormSubmitsTheSameDraftWithClosedAndOpenOptions({
    draftId: crypto.randomUUID(),
    version: 2,
    creator: fixture.creator.toLowerCase(),
    chainId: 125,
    name: 'L27 phase two',
    symbol: 'l27',
    description: '',
    tags: [],
    socialLinks: [],
    uploadRefs: [],
    firstBuyRaw: '1000000',
    opticalSelection: 'standard',
    updatedAt: Date.now(),
    feeStrategy: 0,
  });
  expect(validateCreationDraft(draft)).toEqual({});
  const first = await adapter.readFunding(draft, scope);
  expect(first.cost.protocolFeeRaw).toBe('1000000');
  expect(first.cost.protocolFeeAssetRef).toBe(fixture.deployment.usdl.toLowerCase());
  expect(BigInt(first.cost.gasEstimatePaxRaw)).toBeGreaterThan(0n);
  expect(creationFunding(first).state).toBe('approval_required');
  const allowanceAbi = parseAbi([
    'function allowance(address,address) view returns(uint256)',
    'function balanceOf(address) view returns(uint256)',
  ]);
  expect(fixture.deployment.usdlSpender.toLowerCase()).toBe(
    authority.network.network.addresses.Router!.toLowerCase()
  );
  expect(
    await client.readContract({
      address: fixture.deployment.usdl as Address,
      abi: allowanceAbi,
      functionName: 'allowance',
      args: [fixture.creator, fixture.deployment.usdlSpender as Address],
    })
  ).toBe(0n);
  const balanceBefore = await client.readContract({
    address: fixture.deployment.usdl as Address,
    abi: allowanceAbi,
    functionName: 'balanceOf',
    args: [fixture.creator],
  });
  const storage: Pick<CreationStorage, keyof CreationStorage> = new MemoryCreationStore(
    scope.creator
  );
  const controller = new CreationController(adapter, storage as CreationStorage, (message) =>
    wallet.signMessage({ message })
  );
  try {
    await controller.reviewDraft(draft);
    await controller.approve();
    expect(controller.state.reviewed).toBeUndefined();
    expect(creationFunding(await adapter.readFunding(draft, scope)).state).toBe('signable');
    const configAbi = parseAbi(['function setCreationFee(uint256)']);
    try {
      const change = await admin.writeContract({
        address: fixture.deployment.protocolConfig as Address,
        abi: configAbi,
        functionName: 'setCreationFee',
        args: [2000000n],
      });
      await client.waitForTransactionReceipt({ hash: change });
      await expect(adapter.readFunding(draft, scope)).rejects.toThrow(
        'configuration_blocked'
      );
    } finally {
      const restore = await admin.writeContract({
        address: fixture.deployment.protocolConfig as Address,
        abi: configAbi,
        functionName: 'setCreationFee',
        args: [1000000n],
      });
      await client.waitForTransactionReceipt({ hash: restore });
    }
    const a = await adapter.resolve(fixture.createA, fixture.creator),
      b = await adapter.resolve(fixture.createB, fixture.creator);
    expect(a.state).toBe('resolved');
    expect(b.state).toBe('resolved');
    if (a.state !== 'resolved' || b.state !== 'resolved')
      throw new Error('Actual factory resolution is required.');
    expect(a.createTxHash).toBe(fixture.createA.toLowerCase());
    expect(a.poolAddress).not.toBe(b.poolAddress);
    await controller.reviewDraft(draft);
    const attempt = await controller.create();
    const tx = attempt.createTxHash!;
    await controller.resume(attempt.intentId);
    const created = await adapter.resolve(tx, fixture.creator);
    if (created.state !== 'resolved')
      throw new Error('Native creation event did not resolve.');
    expect(created.expectedCreator).toBe(fixture.creator.toLowerCase());
    expect(created.registryVerified).toBe(true);
    expect((await adapter.createdPools(fixture.creator)).includes(created.poolAddress)).toBe(
      true
    );
    await controller.approvePurchase(attempt.intentId);
    const reviewed = await controller.reviewPurchase(attempt.intentId, 100);
    expect(BigInt(reviewed.minOutRaw)).toBe((BigInt(reviewed.amountOutRaw) * 9900n) / 10000n);
    expect(BigInt(reviewed.minOutRaw)).toBeGreaterThan(1n);
    const nonce = await client.getTransactionCount({ address: fixture.creator });
    const reviewState = (await storage.history())[0].purchaseState;
    // Wait past the reviewed expiresAt: freshness is judged again at send time.
    await new Promise(resolve => setTimeout(resolve, Math.max(0, reviewed.expiresAt - Date.now() + 10)));
    expect(Date.now()).toBeGreaterThan(reviewed.expiresAt);
    // A reviewed deadline less than 30 s ahead is still refused before any wallet request.
    await expect(
      adapter.sendPurchase({ ...reviewed, deadline: Date.now() + 29_000 }, scope)
    ).rejects.toBeInstanceOf(KnownPurchaseNotSubmittedError);
    expect(await client.getTransactionCount({ address: fixture.creator })).toBe(nonce);
    expect((await storage.history())[0].purchaseState).toBe(reviewState);
    expect((await storage.history())[0].purchaseTxHash).toBeUndefined();
    expect(controller.state.phase).toBe('purchase_review');
    expect(controller.state.quote).toBeDefined();
    // The open review, expired by its own expiresAt, is sent once with the reviewed
    // minimum and deadline, or those of a no-worse automatic re-quote.
    const purchase = await controller.buy(attempt.intentId, false, false);
    const buy = purchase.purchaseTxHash!;
    expect(purchase.purchaseState).toBe('submitted');
    expect(controller.state.busy).toBe(false);
    expect(controller.state.quote).toBeUndefined();
    expect(controller.state.phase).toBe('purchase_submitted');
    expect((await storage.history())[0].purchaseTxHash).toBe(buy);
    expect(await client.getTransactionCount({ address: fixture.creator })).toBe(nonce + 1);
    const quote = JSON.parse(purchase.purchaseReview!) as FirstPurchaseQuote;
    if (quote.deadline === reviewed.deadline) {
      expect(quote).toEqual(reviewed);
    } else {
      expect(quote).toMatchObject({
        pool: reviewed.pool,
        creator: reviewed.creator,
        amountInRaw: reviewed.amountInRaw,
        slippageBps: reviewed.slippageBps,
        accountEpoch: reviewed.accountEpoch,
        deploymentRevision: reviewed.deploymentRevision,
      });
      expect(quote.priceImpactBps < 500 || quote.priceImpactBps <= reviewed.priceImpactBps).toBe(true);
      expect(quote.deadline).toBeGreaterThan(reviewed.deadline);
    }
    expect(BigInt(quote.minOutRaw)).toBe((BigInt(quote.amountOutRaw) * 9900n) / 10000n);
    expect(BigInt(quote.minOutRaw)).toBeGreaterThan(1n);
    const sent = await client.getTransaction({ hash: buy as Hex });
    expect(sent.to?.toLowerCase()).toBe(fixture.deployment.router.toLowerCase());
    const call = decodeFunctionData({
      abi: parseAbi(['function buy(address pool,uint256 usdlAmountIn,uint256 minTokensOut,uint256 deadline) returns (uint256)']),
      data: sent.input,
    });
    expect(call.functionName).toBe('buy');
    expect(call.args[0].toLowerCase()).toBe(quote.pool.toLowerCase());
    expect(call.args[1]).toBe(BigInt(quote.amountInRaw));
    expect(call.args[2]).toBe(BigInt(quote.minOutRaw));
    expect(call.args[3]).toBe(BigInt(Math.floor(quote.deadline / 1000)));
    expect((await adapter.purchaseReceipt(buy, quote)).status).toBe('success');
    await controller.resumePurchase(attempt.intentId);
    expect(controller.state.attempt?.purchaseState).toBe('confirmed');
    expect(
      await client.readContract({
        address: fixture.deployment.usdl as Address,
        abi: allowanceAbi,
        functionName: 'allowance',
        args: [fixture.creator, fixture.deployment.usdlSpender as Address],
      })
    ).toBe(0n);
    expect(
      balanceBefore -
        (await client.readContract({
          address: fixture.deployment.usdl as Address,
          abi: allowanceAbi,
          functionName: 'balanceOf',
          args: [fixture.creator],
        }))
    ).toBe(2_000_000n);
    scope.epoch++;
    await expect(
      adapter.sendPurchase(quote, { ...scope, epoch: scope.epoch - 1 })
    ).rejects.toThrow('Wallet changed');
    await controller.deliberateNew(attempt.intentId, true, true);
    expect(controller.state).toMatchObject({ phase: 'draft', busy: false, resolutionVerified: false, publicationVerified: false });
    expect(controller.state.attempt).toBeUndefined();
    expect(controller.state.reviewed).toBeUndefined();
    expect((await storage.history())[0].deliberateNew).toBe(true);
    const nextDraft = { ...draft, draftId: crypto.randomUUID(), updatedAt: Date.now() };
    await controller.reviewDraft(nextDraft);
    await controller.approve();
    await controller.reviewDraft(nextDraft);
    const next = await controller.create();
    await controller.resume(next.intentId);
    await controller.approvePurchase(next.intentId);
    const nextQuote = await controller.reviewPurchase(next.intentId, 100);
    const testClient = createTestClient({ chain, mode: 'anvil', transport: http(fixture.rpcUrl) });
    const snapshot = await testClient.snapshot();
    try {
      await testClient.setAutomine(false);
      const pending = await controller.buy(next.intentId, false, false);
      await testClient.setNextBlockTimestamp({ timestamp: BigInt(Math.floor(nextQuote.deadline / 1000)) + 1n });
      await testClient.mine({ blocks: 1 });
      await controller.resumePurchase(next.intentId);
      expect(controller.state.attempt?.purchaseState).toBe('failed');
      expect(controller.state.attempt?.purchaseTxHash).toBe(pending.purchaseTxHash);
      await controller.skipPurchase(next.intentId);
      expect(controller.state.attempt?.purchaseState).toBe('skipped');
      expect(controller.state.attempt?.purchaseTxHash).toBe(pending.purchaseTxHash);
      expect(controller.state.busy).toBe(false);
    } finally {
      await testClient.revert({ id: snapshot });
      await testClient.setAutomine(true);
      await testClient.mine({ blocks: 2 });
    }
    // Publish the created pools' reserve events for the joined market reads.
    const reserveAbi = parseAbi(['function syncReserves() returns (uint256 usdlBalance, uint256 tokenBalance)']);
    for (const record of await storage.history()) {
      if (!record.poolAddress) throw new Error('Created pool address is required.');
      const sync = await admin.writeContract({
        address: record.poolAddress as Address,
        abi: reserveAbi,
        functionName: 'syncReserves',
      });
      expect((await client.waitForTransactionReceipt({ hash: sync })).status).toBe('success');
    }
  } finally {
    controller.dispose();
  }
}, 180000);

it('rejects hostile creation and purchase context against the actual deployment without changing balances or registry ownership', async () => {
  const file = process.env.L27_PHASE2_FIXTURE;
  if (!file) throw new Error('The real owned creation fixture is required.');
  const fixture = JSON.parse(readFileSync(file, 'utf8')).phase2 as {
    ownedFixture: boolean;
    rpcUrl: string;
    creator: Address;
    admin: Address;
    accounts: Address[];
    deployment: LaunchDeployment;
    createA: string;
    createB: string;
  };
  expect(fixture.ownedFixture).toBe(true);
  expect(new URL(fixture.rpcUrl).hostname).toBe('127.0.0.1');
  const chain = defineChain({
    id: 125,
    name: 'L27 adversarial chain',
    nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 },
    rpcUrls: { default: { http: [fixture.rpcUrl] } },
  });
  const client = createPublicClient({ chain, transport: http(fixture.rpcUrl) }),
    wallet = createWalletClient({
      account: fixture.creator,
      chain,
      transport: http(fixture.rpcUrl),
    });
  expect(await client.getChainId()).toBe(125);
  expect(await wallet.getAddresses()).toEqual(fixture.accounts);
  expect(wallet.account.address).toBe(fixture.creator);
  const scope = {
      creator: fixture.creator.toLowerCase(),
      chainId: 125,
      epoch: 7,
    },
    adapter = new ChainCreationAdapter(
      client as PublicClient,
      wallet as WalletClient,
      fixture.deployment,
      () => scope
    );
  const draft: CreationDraftV2 = {
    draftId: crypto.randomUUID(),
    version: 2,
    creator: scope.creator,
    chainId: 125,
    name: 'Exact e\u0301',
    symbol: 'Exact',
    description: '',
    tags: [],
    socialLinks: [],
    uploadRefs: [],
    firstBuyRaw: '0',
    opticalSelection: 'standard',
    updatedAt: Date.now(),
    feeStrategy: 0,
  };
  const balanceAbi = parseAbi(['function balanceOf(address) view returns (uint256)']);
  const before = await client.readContract({
    address: fixture.deployment.usdl as Address,
    abi: balanceAbi,
    functionName: 'balanceOf',
    args: [fixture.creator],
  });
  const pools = await adapter.createdPools(fixture.creator);
  await expect(adapter.resolve(fixture.createA, fixture.admin)).rejects.toThrow('scope');
  await expect(
    adapter.resolve(fixture.createA, fixture.creator, undefined, draft)
  ).rejects.toThrow('reviewed draft');
  for (const fields of [
    { name: 'unsafe\u202Ename' },
    { socialLinks: ['javascript:alert(1)'] },
    { opticalSelection: fixture.deployment.router },
    { firstBuyRaw: '1e6' },
  ]) {
    const hostile = { ...draft, ...fields };
    expect(Object.keys(validateCreationDraft(hostile)).length).toBeGreaterThan(0);
    await expect(adapter.sendCreation(hostile, scope)).rejects.toThrow(
      'Invalid creation fields'
    );
  }
  const encoded = adapter.calldata(draft);
  expect(encoded.args[0]).toBe(draft.name);
  expect(encoded.args[1]).toBe(draft.symbol);
  const recovered = await adapter.resolve(fixture.createA, fixture.creator);
  expect(recovered.state).toBe('resolved');
  if (recovered.state !== 'resolved')
    throw new Error('Real canonical factory receipt is required.');
  await expect(
    adapter.quotePurchase(recovered.poolAddress, '1000000', 100, {
      ...scope,
      creator: fixture.admin.toLowerCase(),
    })
  ).rejects.toThrow('Wallet changed');
  await expect(
    adapter.verifyPurchasePool(recovered.poolAddress, fixture.admin)
  ).rejects.toThrow('reviewed creator');
  const old = await adapter.resolve(fixture.createA, fixture.creator);
  expect(old.state).toBe('resolved');
  if (old.state === 'resolved') expect(old.poolAddress).toBe(recovered.poolAddress);
  expect(
    await client.readContract({
      address: fixture.deployment.usdl as Address,
      abi: balanceAbi,
      functionName: 'balanceOf',
      args: [fixture.creator],
    })
  ).toBe(before);
  expect(await adapter.createdPools(fixture.creator)).toEqual(pools);
  const unavailable = createPublicClient({
    chain,
    transport: http('http://127.0.0.1:1', { retryCount: 0, timeout: 1000 }),
  });
  const offline = new ChainCreationAdapter(
    unavailable as PublicClient,
    wallet as WalletClient,
    fixture.deployment,
    () => scope
  );
  await expect(offline.readFunding(draft, scope)).rejects.toThrow();
  scope.epoch++;
  expect(() => adapter.scope({ ...scope, epoch: scope.epoch - 1 })).toThrow('Wallet changed');
}, 180000);
