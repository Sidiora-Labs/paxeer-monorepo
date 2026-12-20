// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as workerThreads from 'node:worker_threads';
import { act, useEffect, useLayoutEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import { WalletInterface, type ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import { ApprovalHost, useReviewedRequest } from '@/wallet/approval/ApprovalHost';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { OPEN_CONFIG } from '@/widgets/shell/navigator';
import * as pns from '@/lib/pns';
import {
  controllerAbi,
  resolverAbi,
  erc721Abi,
  PNS_CHAIN_ID,
  type PNSDetailedDomain,
} from '@/lib/pns';
import * as builders from '@/lib/pns-build';
import { PnsController, PnsRegistrationJournal } from './pnsRegistration';
import { useNamesControllerState, type NamesController } from './namesController';
import {
  ConfirmSheet,
  RenewSheet,
  TransferSheet,
  WebsiteSheet,
  PrimaryNameReview,
} from './NamesSheets';
import type { NameRegister } from './approval-adapter';

vi.hoisted(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
});

const ACCOUNT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const OTHER = `0x${'55'.repeat(20)}`;
const CONTROLLER = `0x${'11'.repeat(20)}`;
const RESOLVER = `0x${'22'.repeat(20)}`;
const REVERSE = `0x${'33'.repeat(20)}`;
const TOKEN = `0x${'66'.repeat(20)}`;
const COMMITMENT = `0x${'ab'.repeat(32)}`;
const HASH = `0x${'cd'.repeat(32)}`;
const DIGEST = `0x${'ef'.repeat(32)}`;
const DOMAIN: PNSDetailedDomain = {
  id: 'alice',
  name: 'alice.pax',
  owner: { hash: ACCOUNT },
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
  readonly transactions = new Map<string, ethers.TransactionResponse>();
  readonly receipts = new Map<string, ethers.TransactionReceipt>();
  time = 1700000000;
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
    expect(String(address).toLowerCase()).toBe(ACCOUNT.toLowerCase());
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

  override async getBlockNumber() {
    return 100;
  }
  override async getTransaction(hash: string) {
    return this.transactions.get(hash) ?? null;
  }
  override async getTransactionReceipt(hash: string) {
    return this.receipts.get(hash) ?? null;
  }
  override async getBlock(blockTag?: ethers.BlockTag) {
    this.reads.push({ method: 'getBlock', args: [blockTag] });

    return new ethers.Block(
      {
        hash: HASH,
        number: 100,
        timestamp: this.time,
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

class NameSigner extends ethers.Wallet {
  readonly requests: ethers.TransactionRequest[] = [];
  constructor(readonly node: NameProvider) {
    super(ethers.Wallet.fromPhrase(`${'test '.repeat(11)}junk`).privateKey, node);
  }
  override async sendTransaction(tx: ethers.TransactionRequest) {
    await wallet.sendTransaction({
      to: String(tx.to) as `0x${string}`,
      data: String(tx.data) as `0x${string}`,
      value: BigInt(tx.value ?? 0),
      chainId: Number(tx.chainId),
      nonce: tx.nonce!,
      ...(tx.gasLimit == null ? {} : { gas: BigInt(tx.gasLimit) }),
    });
    this.requests.push(tx);
    const raw = await this.signTransaction({
      ...tx,
      type: 0,
      gasLimit: tx.gasLimit ?? 200000n,
      gasPrice: 1n,
    });
    const signed = ethers.Transaction.from(raw);
    const hash = signed.hash!;
    const response = new ethers.TransactionResponse(
      {
        hash,
        blockNumber: 100,
        blockHash: HASH,
        index: 0,
        type: 0,
        to: String(tx.to),
        from: ACCOUNT,
        nonce: tx.nonce!,
        data: String(tx.data),
        value: BigInt(tx.value ?? 0),
        chainId: 125n,
        gasLimit: signed.gasLimit,
        gasPrice: 1n,
        maxPriorityFeePerGas: null,
        maxFeePerGas: null,
        signature: signed.signature!,
        accessList: null,
        authorizationList: null,
      },
      this.node
    );
    const receipt = new ethers.TransactionReceipt(
      {
        hash,
        to: String(tx.to),
        from: ACCOUNT,
        contractAddress: null,
        index: 0,
        blockHash: HASH,
        blockNumber: 100,
        logsBloom: `0x${'00'.repeat(256)}`,
        logs: [],
        gasUsed: 100000n,
        cumulativeGasUsed: 100000n,
        gasPrice: 1n,
        type: 0,
        status: 1,
        root: null,
      },
      this.node
    );
    this.node.transactions.set(hash, response);
    this.node.receipts.set(hash, receipt);
    this.node.state.nonce++;
    if (String(tx.data).startsWith(controllerInterface.getFunction('commit')!.selector))
      this.node.state.committedAt = BigInt(this.node.time);
    return new Proxy(response, {
      get(target, key) {
        if (key === 'wait') return async () => receipt;
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }
}

type Mode = 'register' | 'renew' | 'transfer' | 'website' | 'primary';
let mode: Mode;
let root: Root;
let container: HTMLDivElement;
let provider: NameProvider;
let signer: NameSigner;
let client: PnsController;
let names: NamesController;
let wallet: WalletInterface;
let confirmRequest: (request: ConfirmRequest) => Promise<boolean>;
let cancelAll: () => void;
let prompts = 0;
let observer: MutationObserver;
const registrations: Array<{ review: Parameters<NameRegister>[0]; released: boolean }> = [];
const requests: ConfirmRequest[] = [];
const completedBuilds: builders.NameBuild[] = [];
const getSigner = async () => signer;
const isCurrent = () => true;

function Flow() {
  const register = useReviewedRequest();
  const [open, setOpen] = useState(false);
  const value = useNamesControllerState({
    account: ACCOUNT,
    chainId: 125,
    client,
    getSigner,
    isCurrent,
    register(review, options) {
      const entry = { review, released: false };
      registrations.push(entry);
      const release = register(review, options);
      return () => {
        entry.released = true;
        release();
      };
    },
  });
  useLayoutEffect(() => {
    names = value;
  });
  useEffect(() => {
    value.setQuery('alice');
    void value.openDetail('alice.pax');
  }, []);
  useEffect(() => {
    if (value.registration.reviewing) setOpen(true);
  }, [value.registration.reviewing]);
  const overlay = { open, show: () => setOpen(true), hide: () => setOpen(false) };
  return (
    <>
      <button onClick={overlay.show}>Review</button>
      {mode === 'register' ? (
        <ConfirmSheet names={value} overlay={overlay} />
      ) : mode === 'renew' ? (
        <RenewSheet names={value} overlay={overlay} label="alice" expiry={undefined} />
      ) : mode === 'transfer' ? (
        <TransferSheet names={value} overlay={overlay} label="alice" onTransferred={() => {}} />
      ) : mode === 'website' ? (
        <WebsiteSheet names={value} overlay={overlay} />
      ) : (
        <>
          <button onClick={() => void value.handleSetPrimary('alice.pax')}>Set primary</button>
          <PrimaryNameReview names={value} />
        </>
      )}
      <output>{value.registration.intent?.status}</output>
    </>
  );
}
function tree() {
  return (
    <LocaleProvider>
      <ApprovalHost>
        {(confirm, cancel) => {
          confirmRequest = confirm;
          cancelAll = cancel;
          return (
            <ShellProvider interface="desktop" config={OPEN_CONFIG}>
              <Flow />
            </ShellProvider>
          );
        }}
      </ApprovalHost>
    </LocaleProvider>
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: Reflect.get(workerThreads, 'locks'),
  });
  vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', CONTROLLER);
  vi.stubEnv('NEXT_PUBLIC_PNS_PUBLIC_RESOLVER', RESOLVER);
  vi.stubEnv('NEXT_PUBLIC_PNS_REVERSE_REGISTRAR', REVERSE);
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/wallet/?screen=pns');
  document.documentElement.dataset.interface = 'desktop';
  mode = 'register';
  prompts = 0;
  registrations.length = requests.length = completedBuilds.length = 0;
  provider = new NameProvider();
  signer = new NameSigner(provider);
  client = new PnsController(provider, { controller: CONTROLLER, publicResolver: RESOLVER });
  vi.spyOn(pns, 'fetchOwnedDomains').mockResolvedValue([]);
  vi.spyOn(pns, 'fetchAddressName').mockResolvedValue(null);
  vi.spyOn(pns, 'fetchDomainDetail').mockResolvedValue(DOMAIN);
  vi.spyOn(pns, 'getWebsite').mockResolvedValue(null);
  const complete = builders.completeRegisterName;
  vi.spyOn(builders, 'completeRegisterName').mockImplementation(async (...args) => {
    const outcome = await complete(...args);
    if (outcome.status === 'ready') completedBuilds.push(outcome.build);
    return outcome;
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const seen = new WeakSet<Element>();
  observer = new MutationObserver(() => {
    for (const dialog of document.querySelectorAll('dialog')) {
      if (dialog.textContent?.includes('Approve request') && !seen.has(dialog)) {
        seen.add(dialog);
        prompts++;
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  wallet = new WalletInterface({
    async request({ method, params }) {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [ACCOUNT];
      if (method === 'eth_chainId') return '0x7d';
      if (method !== 'eth_sendTransaction' || !Array.isArray(params))
        throw new Error('Unexpected request');
      const request: ConfirmRequest = { method, params };
      requests.push(request);
      if (!(await confirmRequest(request))) throw new Error('Transaction declined');
      return ethers.id(`signature-${requests.length}`);
    },
    on() {},
    removeListener() {},
  });
});
afterEach(async () => {
  cancelAll?.();
  await act(async () => root?.unmount());
  observer?.disconnect();
  container?.remove();
  wallet?.dispose();
  provider.destroy();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
async function until(check: () => boolean) {
  await expect
    .poll(
      async () => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
        return check();
      },
      { timeout: 5000 }
    )
    .toBe(true);
}
function button(text: string) {
  const button = [...document.querySelectorAll('button')].find((item) => item.textContent === text);
  if (!button) throw new Error(`Missing button: ${text}`);
  return button;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
async function mount() {
  await act(async () => root.render(tree()));
  await until(() => !!names.search.result && !names.registration.busy && !!names.detailDomain);
}
async function openRegistration() {
  await mount();
  await click('Review');
  await until(() => !!names.registration.build && !button('Confirm').disabled);
}
async function commit() {
  await openRegistration();
  const build = names.registration.build!;
  expect(build.operation).toBe('commit');
  expect(registrations).toEqual([]);
  await click('Confirm');
  await until(() => names.registration.intent?.status === 'waiting');
  return build;
}
function expected(build: builders.NameBuild) {
  const { gas, ...transaction } = build.transaction;
  return { ...transaction, ...(gas === undefined ? {} : { gasLimit: gas }) };
}
function assertSigned(build: builders.NameBuild, index: number) {
  expect(signer.requests[index]).toEqual(expected(build));
  expect(registrations[index].review).toEqual(builders.nameReviews(build)[0]);
  expect(registrations[index].released).toBe(true);
  expect(prompts).toBe(0);
}

test('reviewed_name_registration_meets_no_prompt_for_its_first_transaction', async () => {
  const build = await commit();
  expect(signer.requests).toHaveLength(1);
  assertSigned(build, 0);
  const saved = new PnsRegistrationJournal(ACCOUNT, 125, CONTROLLER).current()!;
  expect(saved.registration).toEqual(
    build.operation === 'commit'
      ? {
          ...build.registration,
          duration: build.registration.duration.toString(),
          value: build.registration.value.toString(),
        }
      : null
  );
});

test('second_transaction_of_a_name_registration_meets_no_prompt_while_the_flow_is_mounted', async () => {
  await commit();
  provider.time += 61;
  await until(() => names.registration.intent?.status === 'done');
  expect(signer.requests).toHaveLength(2);
  assertSigned(completedBuilds.at(-1)!, 1);
  expect(registrations).toHaveLength(2);
});

test('resumed_name_registration_shows_its_review_before_it_registers', async () => {
  await commit();
  await act(async () => root?.unmount());
  provider.time += 61;
  const registered = registrations.length;
  root = createRoot(container);
  await mount();
  await until(
    () => names.registration.build?.operation === 'register' && !button('Confirm').disabled
  );
  expect(signer.requests).toHaveLength(1);
  expect(registrations).toHaveLength(registered);
  expect(document.body.textContent).toContain('alice.pax');
  expect(document.body.textContent).toContain('Registration cost');
  expect(document.body.textContent).toContain('Value');
  const build = names.registration.build!;
  await click('Confirm');
  await until(() => names.registration.intent?.status === 'done');
  expect(signer.requests).toHaveLength(2);
  assertSigned(build, 1);
});

test.each(['mounted', 'resumed'] as const)(
  '%s_name_registration_reviews_a_repriced_reveal_before_signing',
  async (flow) => {
    provider.state.base = ethers.parseEther('100');
    provider.state.premium = 0n;
    await commit();
    const journal = new PnsRegistrationJournal(ACCOUNT, 125, CONTROLLER);
    const original = journal.current()!;
    expect(original.registration!.value).toBe(ethers.parseEther('110').toString());
    if (flow === 'resumed') await act(async () => root.unmount());
    provider.state.base = ethers.parseEther('120');
    provider.time += 61;
    if (flow === 'resumed') {
      root = createRoot(container);
      await mount();
    }
    await until(
      () =>
        names.registration.reviewing &&
        names.registration.build?.operation === 'register' &&
        !names.registration.building &&
        !button('Confirm').disabled
    );
    const build = names.registration.build!;
    expect(build.operation).toBe('register');
    if (build.operation !== 'register') throw new Error('Expected registration review');
    expect(build.inputs).toEqual({
      ...original.registration,
      duration: BigInt(original.registration!.duration),
      value: ethers.parseEther('132'),
    });
    expect(build.facts.price.total).toBe(ethers.parseEther('120'));
    expect(build.transaction.value).toBe(ethers.parseEther('132'));
    expect(build.transaction.data).toBe(original.registration!.callData);
    expect(document.body.textContent).toContain('120.00 PAX');
    expect(document.body.textContent).toContain('132.00 PAX');
    expect(journal.current()!.registration).toEqual(original.registration);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });
    expect(signer.requests).toHaveLength(1);
    expect(registrations).toHaveLength(1);
    expect(prompts).toBe(0);
    await click('Confirm');
    await until(() => names.registration.intent?.status === 'done');
    expect(signer.requests).toHaveLength(2);
    expect(registrations).toHaveLength(2);
    assertSigned(build, 1);
    const saved = journal.current()!;
    expect(saved.secret).toBe(original.secret);
    expect(saved.commitmentHash).toBe(original.commitmentHash);
    expect(saved.transactions[0]).toEqual(original.transactions[0]);
    expect(saved.registration!.value).toBe(build.transaction.value.toString());
    expect(saved.transactions[1]).toMatchObject({
      kind: 'reveal',
      nonce: build.transaction.nonce,
      data: build.transaction.data,
      value: build.transaction.value.toString(),
    });
  }
);

test('name_reveal_that_becomes_stale_at_confirmation_requires_a_new_price_review', async () => {
  provider.state.base = ethers.parseEther('100');
  provider.state.premium = 0n;
  await commit();
  await act(async () => root.unmount());
  provider.time += 61;
  root = createRoot(container);
  await mount();
  await until(
    () => names.registration.build?.operation === 'register' && !button('Confirm').disabled
  );
  const old = names.registration.build!;
  provider.state.base = ethers.parseEther('120');
  await click('Confirm');
  await until(
    () =>
      names.registration.reviewing &&
      names.registration.build?.operation === 'register' &&
      names.registration.build !== old &&
      !names.registration.building &&
      !names.registration.busy &&
      !button('Confirm').disabled
  );
  const build = names.registration.build!;
  expect(signer.requests).toHaveLength(1);
  expect(registrations).toHaveLength(2);
  expect(registrations[1].review).toEqual(builders.nameReviews(old)[0]);
  expect(registrations[1].released).toBe(true);
  expect(prompts).toBe(0);
  expect(document.body.textContent).toContain('Review it again before confirming');
  expect(document.body.textContent).toContain('120.00 PAX');
  expect(document.body.textContent).toContain('132.00 PAX');
  expect(build.transaction.value).toBe(ethers.parseEther('132'));
  expect(build.transaction.data).toBe(old.transaction.data);
  await click('Confirm');
  await until(() => names.registration.intent?.status === 'done');
  expect(signer.requests).toHaveLength(2);
  expect(signer.requests[1]).toEqual(expected(build));
  expect(registrations).toHaveLength(3);
  expect(registrations[2].review).toEqual(builders.nameReviews(build)[0]);
  expect(registrations[2].released).toBe(true);
  expect(prompts).toBe(0);
});

async function type(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function openAction(operation: Exclude<Mode, 'register'>) {
  mode = operation;
  await act(async () => root.render(tree()));
  if (operation === 'primary') await click('Set primary');
  else {
    await click('Review');
    if (operation === 'website') await type('#pns-website-digest', DIGEST);
    if (operation === 'transfer') {
      await type('#pns-transfer-recipient', OTHER);
      await click('Continue');
    }
  }
  await until(() => names.actionBuild?.operation === operation && !names.actionBuilding);
  return names.actionBuild!;
}

test('reviewed_renewal_transfer_website_and_primary_name_meet_no_prompt', async () => {
  await mount();
  const labels = {
    renew: 'Renew',
    transfer: 'Transfer',
    website: 'Set website',
    primary: 'Confirm',
  };
  for (const [index, operation] of (
    ['renew', 'transfer', 'website', 'primary'] as const
  ).entries()) {
    const build = await openAction(operation);
    expect(registrations).toHaveLength(index);
    await click(labels[operation]);
    await until(() => !names.actionLoading && signer.requests.length === index + 1);
    assertSigned(build, index);
  }
});

test('stale_name_build_signs_nothing_and_opens_a_fresh_review', async () => {
  await mount();
  const old = await openAction('renew');
  provider.state.base = old.transaction.value + 1n;
  await click('Renew');
  await until(() => !!names.actionBuild && names.actionBuild !== old && !names.actionBuilding);
  expect(signer.requests).toEqual([]);
  expect(registrations).toHaveLength(1);
  expect(registrations[0].released).toBe(true);
  expect(document.body.textContent).toContain('Review it again before confirming');
  expect(names.actionBuild!.transaction.value).toBeGreaterThan(old.transaction.value);
  expect(prompts).toBe(0);
});

test('every_name_transaction_is_signed_through_the_build', () => {
  const files = readdirSync(__dirname).filter(
    (file) => /\.tsx?$/.test(file) && !file.includes('.test.')
  );
  for (const file of files) {
    const text = readFileSync(join(__dirname, file), 'utf8');
    expect(text, file).not.toMatch(/\b(?:renewName|transferName|setWebsite|setPrimaryName)\s*\(/);
    if (file !== 'approval-adapter.ts') {
      expect(text, file).not.toMatch(/\.sendTransaction\s*\(/);
      expect(text, file).not.toMatch(/\bsignNameBuild\s*\(/);
      expect(text, file).not.toMatch(/\bregister\s*\(/);
    }
  }
  const adapter = readFileSync(join(__dirname, 'approval-adapter.ts'), 'utf8');
  expect(adapter).toContain('nameReviews(build)');
  expect(adapter).toContain('signNameBuild(boundary, build)');
});
