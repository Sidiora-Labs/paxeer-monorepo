// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ethers } from 'ethers';
import ts from 'typescript';
import type { WalletPortfolio } from '@/lib/data';
import { queryKeys } from '@/lib/queries/keys';
import { preferencesRepository } from '@/platform/storage/repositories';
import { rootNetwork } from '@/lib/networks';
import {
  CONTRACTS,
  TOKENS,
  ERC20_ABI,
  PECOR_ABI,
  SIDIORA_ROUTER_ABI,
  PECOR_ROUTER_ABI,
} from '@/lib/swap/sdk';
import {
  NATIVE_PAX,
  type SwapToken,
  VAULT_ADAPTER_ID,
  SIDIORA_ADAPTER_ID,
} from '@/lib/swap/constants';
import { quoteNetwork, setSwapNetwork } from '@/lib/swap/network';
import { buildSwap, deriveSwapTransaction, swapApproval } from '@/lib/swap/build';
import { createReviewedRegistry } from '@sidioralabs/paxeer-wallet-core/approval';
import type { SwapQuote, SwapParams, SwapProtocol } from '@/lib/swap/types';
import {
  controllerAbi,
  resolverAbi,
  reverseRegistrarAbi,
  erc721Abi,
  PNS_CHAIN_ID,
  REGISTRATION_DURATION_1Y,
  readPnsContracts,
} from '@/lib/pns';
import {
  buildRegisterName,
  buildRenewName,
  buildSetPrimaryName,
  buildSetWebsite,
  buildTransferName,
} from '@/lib/pns-build';
import { ApprovalHost } from './ApprovalHost';
import type { createApprovalHost } from './host';
import { callFacts } from './call-facts';

const ACCOUNT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const OTHER = `0x${'55'.repeat(20)}`;
const TOKEN = `0x${'66'.repeat(20)}`;
const CONTROLLER = `0x${'11'.repeat(20)}`;
const RESOLVER = `0x${'22'.repeat(20)}`;
const REVERSE = `0x${'33'.repeat(20)}`;
const POOL = `0x${'77'.repeat(20)}`;
const COMMITMENT = `0x${'ab'.repeat(32)}`;
const DIGEST = `0x${'ef'.repeat(32)}`;
const DURATION = REGISTRATION_DURATION_1Y;
const START = new Date('2026-12-02T12:00:00Z');
const launchToken: SwapToken = {
  address: TOKEN,
  symbol: 'LAUNCH',
  name: 'Launch token',
  decimals: 9,
  isLaunchpad: true,
};
const otherLaunch: SwapToken = { ...launchToken, address: OTHER };
const controllerInterface = new ethers.Interface([
  ...controllerAbi,
  'function maxCommitmentAge() view returns (uint256)',
]);
const resolverInterface = new ethers.Interface(resolverAbi);
const nftInterface = new ethers.Interface(erc721Abi);

class NameProvider extends ethers.AbstractProvider {
  reads = 0;

  override async getNetwork() {
    this.reads++;
    return ethers.Network.from(PNS_CHAIN_ID);
  }

  override async getTransactionCount(address: ethers.AddressLike, blockTag?: ethers.BlockTag) {
    this.reads++;
    expect(address).toBe(ACCOUNT);
    expect(blockTag).toBe('pending');
    return 7;
  }

  override async call(tx: ethers.TransactionRequest): Promise<string> {
    this.reads++;
    const to = await ethers.resolveAddress(tx.to!);
    const iface =
      to === CONTROLLER
        ? controllerInterface
        : to === RESOLVER
          ? resolverInterface
          : to === TOKEN
            ? nftInterface
            : undefined;
    if (!iface) throw new Error('Unexpected contract');
    const call = iface.parseTransaction({ data: ethers.hexlify(tx.data!) });
    if (!call) throw new Error('Unexpected call');
    const results: Record<string, readonly unknown[]> = {
      rentPrice: [ethers.parseEther('1'), ethers.parseEther('0.1')],
      available: [true],
      minCommitmentAge: [60n],
      maxCommitmentAge: [86400n],
      makeCommitment: [COMMITMENT],
      contenthash: ['0x'],
      ownerOf: [ACCOUNT],
    };
    const result = results[call.name];
    if (!result) throw new Error('Unexpected read');
    return iface.encodeFunctionResult(call.fragment, result);
  }
}

type Transaction = { to: string; data: string; value: bigint; chainId?: number };
let root: Root;
let container: HTMLDivElement;
let client: QueryClient;
let provider: NameProvider;
let confirm: ReturnType<typeof createApprovalHost>['confirm'];

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(START);
  localStorage.clear();
  vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', CONTROLLER);
  vi.stubEnv('NEXT_PUBLIC_PNS_PUBLIC_RESOLVER', RESOLVER);
  vi.stubEnv('NEXT_PUBLIC_PNS_REVERSE_REGISTRAR', REVERSE);
  provider = new NameProvider();
  setSwapNetwork({
    chainId: PNS_CHAIN_ID,
    endpoint: 'approval-cases',
    provider,
    indexerUrl: '/wallet/api/wallet',
    metadataUrl: '/wallet/api/sidiora/metadata',
  });
  client = new QueryClient();
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={client}>
        <ApprovalHost>
          {(handler) => {
            confirm = handler;
            return null;
          }}
        </ApprovalHost>
      </QueryClientProvider>
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  provider.destroy();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function dialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  expect(dialogs).toHaveLength(1);
  return dialogs[0];
}

function rows(): Array<[string, string]> {
  return Array.from(dialog().querySelectorAll('dt'), (term) => [
    term.textContent!,
    term.nextElementSibling!.textContent!,
  ]);
}

function row(label: string): string {
  const found = rows().find(([term]) => term === label);
  expect(found, label).toBeDefined();
  return found![1];
}

async function withPrompt(transaction: Transaction, check: () => void) {
  const reads = provider.reads;
  let pending!: Promise<boolean>;
  await act(async () => {
    pending = confirm({
      method: 'eth_sendTransaction',
      params: [
        {
          from: ACCOUNT,
          to: transaction.to,
          data: transaction.data,
          value: ethers.toQuantity(transaction.value),
          chainId: ethers.toQuantity(transaction.chainId ?? PNS_CHAIN_ID),
          gas: '0x5208',
          maxFeePerGas: ethers.toQuantity(2_000_000_000n),
        },
      ],
    });
  });
  expect(row('Account')).toBe(ACCOUNT);
  expect(row('To')).toBe(transaction.to);
  expect(row('Network fee')).toBe('0.000042 PAX');
  expect(row('Call data')).toContain(
    `${transaction.data.slice(0, 10)} · ${(transaction.data.length - 2) / 2} bytes`
  );
  check();
  expect(dialog().querySelectorAll('a')).toHaveLength(0);
  expect(provider.reads).toBe(reads);
  const reject = Array.from(dialog().querySelectorAll('button')).find(
    (button) => button.textContent === 'Reject'
  );
  expect(reject).toBeDefined();
  await act(async () => reject!.click());
  await expect(pending).resolves.toBe(false);
}

function cacheToken(decimals = 6, decimalsKnown = true) {
  const portfolio: WalletPortfolio = {
    address: ACCOUNT,
    native_balance: {
      symbol: 'PAX',
      balance_raw: '0',
      balance: '0',
      price_usd: null,
      value_usd: null,
    },
    token_holdings: [
      {
        contract_address: TOKENS.USDC.address,
        symbol: 'USDC',
        name: 'USD Coin',
        decimals,
        decimals_known: decimalsKnown,
        balance_raw: '1234567',
        balance: '1.234567',
        price_usd: null,
        value_usd: null,
        icon_url: null,
        token_type: 'ERC-20',
      },
    ],
    total_value_usd: null,
    valuation: {
      status: 'unavailable',
      spot_status: 'unavailable',
      priced_assets: 0,
      total_assets: 2,
      priced_value_usd: null,
      spot_value_usd: null,
      perps_status: 'unavailable',
      freshness: {
        fetched_at: '',
        price_status: 'unknown',
        prices_updated_at: null,
        native_balance_block: null,
      },
    },
    token_count: 1,
    collectible_count: 0,
    transaction_count: 0,
    transfer_count: 0,
    computed_at: '',
  };
  client.setQueryData(queryKeys.portfolio(ACCOUNT), portfolio);
}

function quote(protocol: SwapProtocol, tokenIn: SwapToken, tokenOut: SwapToken): SwapQuote {
  return {
    protocol,
    protocolLabel: protocol,
    tokenIn,
    tokenOut,
    amountIn: tokenIn.isNative ? ethers.parseEther('2.5').toString() : '1234567',
    amountOut: tokenOut.isNative ? ethers.parseEther('3.25').toString() : '7654321',
    amountOutDisplay: '7.654321',
    fee: '0',
    feeBps: 0,
    priceImpact: 0,
    sufficient: true,
    ...(protocol === 'sidiora' ? { poolAddress: POOL } : {}),
  };
}

function params(quote: SwapQuote): SwapParams {
  return {
    tokenIn: quote.tokenIn,
    tokenOut: quote.tokenOut,
    amountIn: quote.amountIn,
    recipient: ACCOUNT,
    slippageBps: 125,
  };
}

function swapCases(): Array<{
  quote: SwapQuote;
  iface: ethers.Interface;
  name: string;
  contract: string;
}> {
  const pecor = new ethers.Interface(PECOR_ABI);
  const router = new ethers.Interface(SIDIORA_ROUTER_ABI);
  return [
    {
      quote: quote('pecor', NATIVE_PAX, TOKENS.USDC),
      iface: pecor,
      name: 'swapExactInNative',
      contract: 'PECOR',
    },
    {
      quote: quote('pecor', TOKENS.USDC, NATIVE_PAX),
      iface: pecor,
      name: 'swapExactInToNative',
      contract: 'PECOR',
    },
    {
      quote: quote('pecor', TOKENS.USDC, TOKENS.USDT),
      iface: pecor,
      name: 'swapExactIn',
      contract: 'PECOR',
    },
    {
      quote: quote('pecor', TOKENS.USDC, launchToken),
      iface: pecor,
      name: 'swapExactIn',
      contract: 'PECOR',
    },
    {
      quote: quote('sidiora', TOKENS.USDL, launchToken),
      iface: router,
      name: 'buy',
      contract: 'Router',
    },
    {
      quote: quote('sidiora', launchToken, TOKENS.USDL),
      iface: router,
      name: 'sell',
      contract: 'Router',
    },
    {
      quote: quote('sidiora-multihop', launchToken, otherLaunch),
      iface: router,
      name: 'swapTokenForToken',
      contract: 'Router',
    },
    {
      quote: quote('pecor-v4-multihop', TOKENS.USDC, launchToken),
      iface: new ethers.Interface(PECOR_ROUTER_ABI),
      name: 'swapMultiHop',
      contract: 'PECORRouter',
    },
  ];
}

function expectedAmount(token: SwapToken, amount: bigint): string {
  if (token.isNative) return `${ethers.formatEther(amount)} PAX`;
  const known = Object.values(TOKENS).find(
    (entry) => entry.address.toLowerCase() === token.address.toLowerCase()
  );
  const address = ethers.getAddress(token.address);
  return known
    ? `${ethers.formatUnits(amount, known.decimals)} ${known.symbol} (${address})`
    : `${amount} raw units (${address})`;
}

function baseline(transaction: Transaction): Array<[string, string]> {
  return [
    ['Request', 'Contract call'],
    ['Account', ACCOUNT],
    ['To', transaction.to],
    ...(transaction.value > 0n
      ? [['Amount in PAX', `${ethers.formatEther(transaction.value)} PAX`] as [string, string]]
      : []),
    [
      'Network',
      (transaction.chainId ?? PNS_CHAIN_ID) === PNS_CHAIN_ID
        ? 'Paxeer (125)'
        : `Unknown network (${transaction.chainId})`,
    ],
    ['Network fee', '0.000042 PAX'],
    ['Call data', `${transaction.data.slice(0, 10)} · ${(transaction.data.length - 2) / 2} bytes`],
    ['Gas limit', '21000'],
    ['Max fee per gas', '2.0 gwei'],
  ];
}

async function prompt_shows_spender_and_amount_of_a_token_approval() {
  cacheToken();
  const source = quote('pecor-v4-multihop', TOKENS.USDC, launchToken);
  const approval = swapApproval(source)!;
  expect(approval.amount).toBe(1234567n);
  await withPrompt(approval.transaction, () => {
    expect(row('Request')).toBe('Token approval');
    expect(row('Token contract')).toBe(TOKENS.USDC.address);
    expect(row('Spender')).toBe(`PECORRouter (${CONTRACTS.PECORRouter})`);
    expect(row('Token amount')).toBe('1.234567 USDC');
  });
  const unknown = swapApproval(quote('pecor-v4-multihop', launchToken, TOKENS.USDC))!;
  await withPrompt(unknown.transaction, () => {
    expect(row('Token contract')).toBe(TOKEN);
    expect(row('Token amount')).toBe('1234567 raw units');
  });
  const v4 = swapApproval(quote('pecor-v4-multihop', TOKENS.USDC, launchToken))!;
  await withPrompt(v4.transaction, () => {
    expect(row('Spender')).toBe(`PECORRouter (${CONTRACTS.PECORRouter})`);
    expect(row('Token amount')).toBe('1.234567 USDC');
  });
  for (const [decimals, known] of [
    [6, false],
    [37, true],
    [-1, true],
    [1.5, true],
  ] as const) {
    cacheToken(decimals, known);
    await withPrompt(approval.transaction, () =>
      expect(row('Token amount')).toBe('1234567 raw units')
    );
  }
  cacheToken();
  await withPrompt({ ...approval.transaction, chainId: 126 }, () => {
    expect(row('Token amount')).toBe('1234567 raw units');
    expect(row('Spender')).toBe(CONTRACTS.PECORRouter);
  });
  preferencesRepository.update((current) => ({
    ...current,
    activeChainId: 125000001,
    networks: [
      {
        ...rootNetwork(),
        chainId: 125000001,
        kind: 'virtual',
        rpcUrl: rootNetwork().explorerUrl,
      },
    ],
  }));
  await withPrompt(approval.transaction, () =>
    expect(row('Token amount')).toBe('1234567 raw units')
  );
}

async function prompt_names_an_unlimited_token_approval_as_unlimited() {
  cacheToken();
  const approval = swapApproval(quote('sidiora', TOKENS.USDL, launchToken))!;
  const iface = new ethers.Interface(ERC20_ABI);
  const transaction = {
    ...approval.transaction,
    data: iface.encodeFunctionData('approve', [CONTRACTS.Router, ethers.MaxUint256]),
  };
  const decoded = iface.parseTransaction(transaction)!;
  expect(decoded.name).toBe('approve');
  expect(decoded.args[0]).toBe(CONTRACTS.Router);
  expect(decoded.args[1]).toBe(ethers.MaxUint256);
  await withPrompt(transaction, () => {
    expect(row('Request')).toBe('Token approval');
    expect(row('Token amount')).toBe('Unlimited');
    expect(row('Spender')).toBe(`Router (${CONTRACTS.Router})`);
    expect(dialog().textContent).not.toContain(ethers.MaxUint256.toString());
    expect(dialog().textContent).not.toContain(ethers.formatUnits(ethers.MaxUint256, 6));
  });
}

async function prompt_shows_what_a_swap_call_pays_and_what_it_receives_at_least_on_every_route() {
  for (const entry of swapCases()) {
    const transaction = deriveSwapTransaction(entry.quote, params(entry.quote));
    const decoded = entry.iface.parseTransaction(transaction)!;
    expect(decoded.name).toBe(entry.name);
    const minimum = (BigInt(entry.quote.amountOut) * 9875n) / 10000n;
    await withPrompt(transaction, () => {
      expect(row('Request')).toBe('Swap');
      expect(row('Swap contract')).toBe(`${entry.contract} (${transaction.to})`);
      expect(row('Paid')).toBe(
        entry.name === 'sell'
          ? `${entry.quote.amountIn} raw units (pool token; address not in call data)`
          : expectedAmount(entry.quote.tokenIn, BigInt(entry.quote.amountIn))
      );
      expect(row('Minimum received')).toBe(
        entry.name === 'buy'
          ? `${minimum} raw units (pool token; address not in call data)`
          : expectedAmount(entry.quote.tokenOut, minimum)
      );
      expect(row('Deadline')).toBe('2026-12-02T12:05:00.000Z');
      if (entry.name === 'buy' || entry.name === 'sell') expect(row('Pool')).toBe(POOL);
      if (entry.name === 'swapExactInNative')
        expect(row('Paid')).toBe(`${ethers.formatEther(transaction.value!)} PAX`);
    });
  }
  const native = swapCases()[0];
  const transaction = deriveSwapTransaction(native.quote, params(native.quote));
  await withPrompt({ ...transaction, value: ethers.parseEther('4.5') }, () =>
    expect(row('Paid')).toBe('4.5 PAX')
  );
}

async function prompt_shows_the_legs_of_a_swap_call_with_several_legs() {
  for (const source of [
    quote('sidiora-multihop', launchToken, otherLaunch),
    quote('pecor-v4-multihop', TOKENS.USDC, launchToken),
    quote('pecor-v4-multihop', launchToken, TOKENS.USDC),
  ]) {
    const transaction = deriveSwapTransaction(source, params(source));
    await withPrompt(transaction, () => {
      const legs = rows().filter(([label]) => label.startsWith('Swap leg '));
      expect(legs.map(([label]) => label)).toEqual(['Swap leg 1', 'Swap leg 2']);
      const tokenIn = source.tokenIn.address;
      const tokenOut = source.tokenOut.address;
      const intermediate = `USDL (${TOKENS.USDL.address})`;
      const inLabel = source.tokenIn === TOKENS.USDC ? `USDC (${tokenIn})` : tokenIn;
      const outLabel = source.tokenOut === TOKENS.USDC ? `USDC (${tokenOut})` : tokenOut;
      if (source.protocol === 'sidiora-multihop') {
        expect(legs).toEqual([
          ['Swap leg 1', `${inLabel} → ${intermediate}`],
          ['Swap leg 2', `${intermediate} → ${outLabel}`],
        ]);
      } else {
        const firstAdapter = source.tokenIn.isLaunchpad ? SIDIORA_ADAPTER_ID : VAULT_ADAPTER_ID;
        const lastAdapter = source.tokenOut.isLaunchpad ? SIDIORA_ADAPTER_ID : VAULT_ADAPTER_ID;
        const minimum = (BigInt(source.amountOut) * 9875n) / 10000n;
        expect(legs).toEqual([
          [
            'Swap leg 1',
            `${inLabel} → ${intermediate} · Adapter ${firstAdapter} · Minimum received 0.0 ${intermediate}`,
          ],
          [
            'Swap leg 2',
            `${intermediate} → ${outLabel} · Adapter ${lastAdapter} · Minimum received ${expectedAmount(source.tokenOut, minimum)}`,
          ],
        ]);
      }
    });
  }
}

async function prompt_shows_the_name_and_the_operation_of_a_name_call() {
  const registration = await buildRegisterName(provider, ACCOUNT, 'alice', DURATION);
  const renewal = await buildRenewName(provider, ACCOUNT, 'alice', DURATION);
  for (const [transaction, operation] of [
    [registration.transactions[1], 'Name registration'],
    [renewal.transaction, 'Name renewal'],
  ] as const) {
    await withPrompt(transaction, () => {
      expect(row('Request')).toBe(operation);
      expect(row('Name')).toBe('"alice.pax"');
      expect(row('Duration')).toBe(`${DURATION} seconds`);
      expect(row('Value in PAX')).toBe(`${ethers.formatEther(transaction.value)} PAX`);
      if (operation === 'Name registration') expect(row('Owner')).toBe(ACCOUNT);
    });
  }
  for (const fullName of ['alice.pax', '<a href="https://example.org">name</a>\n.pax']) {
    const primary = await buildSetPrimaryName(provider, ACCOUNT, fullName);
    await withPrompt(primary.transaction, () => {
      expect(row('Request')).toBe('Primary name');
      expect(row('Name')).toBe(JSON.stringify(fullName));
      expect(dialog().querySelector('a')).toBeNull();
    });
  }
}

async function prompt_shows_the_operation_of_a_name_call_that_carries_no_name() {
  const commitment = await buildRegisterName(provider, ACCOUNT, 'alice', DURATION);
  const website = await buildSetWebsite(provider, ACCOUNT, 'alice', DIGEST);
  const transfer = await buildTransferName(
    provider,
    ACCOUNT,
    {
      id: 'alice',
      name: 'alice.pax',
      tokens: [{ id: '42', contract_hash: TOKEN, type: 'NATIVE_DOMAIN_TOKEN' }],
    },
    OTHER
  );
  for (const [transaction, operation] of [
    [commitment.transaction, 'Name commitment'],
    [website.transaction, 'Name website'],
    [transfer.transaction, 'Token transfer'],
  ] as const) {
    await withPrompt(transaction, () => {
      expect(row('Request')).toBe(operation);
      expect(rows().map(([label]) => label)).not.toContain('Name');
      expect(dialog().textContent).not.toContain('alice');
      if (operation === 'Name commitment') expect(row('Commitment')).toBe(COMMITMENT);
      if (operation === 'Name website') {
        expect(row('Node')).toBe(ethers.namehash('alice.pax'));
        expect(row('Content hash')).toBe(
          resolverInterface.decodeFunctionData('setContenthash', transaction.data).hash
        );
      }
      if (operation === 'Token transfer') {
        expect(row('Sender')).toBe(ACCOUNT);
        expect(row('Recipient')).toBe(OTHER);
        expect(row('Token number')).toBe('42');
        expect(row('Token contract')).toBe(TOKEN);
      }
    });
  }
}

async function prompt_shows_both_transactions_of_a_name_registration_for_what_they_are() {
  const build = await buildRegisterName(provider, ACCOUNT, 'registration', DURATION);
  await withPrompt(build.transactions[0], () => {
    expect(row('Request')).toBe('Name commitment');
    expect(row('Commitment')).toBe(build.registration.commitment);
    expect(rows().map(([label]) => label)).not.toContain('Name');
  });
  await withPrompt(build.transactions[1], () => {
    expect(row('Request')).toBe('Name registration');
    expect(row('Name')).toBe(JSON.stringify(`${build.inputs.label}.pax`));
    expect(row('Owner')).toBe(build.registration.owner);
    expect(row('Duration')).toBe(`${build.registration.duration} seconds`);
    expect(row('Value in PAX')).toBe(`${ethers.formatEther(build.registration.value)} PAX`);
  });
}

async function call_to_another_contract_with_the_selector_of_a_builder_keeps_the_rows_of_today() {
  const nameBuilds = [
    (await buildRenewName(provider, ACCOUNT, 'alice', DURATION)).transaction,
    (await buildSetWebsite(provider, ACCOUNT, 'alice', DIGEST)).transaction,
    (await buildSetPrimaryName(provider, ACCOUNT, 'alice.pax')).transaction,
  ];
  for (const transaction of [
    ...swapCases().map((entry) => deriveSwapTransaction(entry.quote, params(entry.quote))),
    ...nameBuilds,
  ]) {
    for (const altered of [
      { ...transaction, to: OTHER },
      { ...transaction, chainId: 126 },
    ]) {
      await withPrompt(altered, () => expect(rows()).toEqual(baseline(altered)));
    }
  }
  vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', '');
  for (const transaction of nameBuilds)
    await withPrompt(transaction, () => expect(rows()).toEqual(baseline(transaction)));
  const unsupported = {
    to: RESOLVER,
    data: resolverInterface.encodeFunctionData('setAddr', [ethers.ZeroHash, ACCOUNT]),
    value: 0n,
  };
  await withPrompt(unsupported, () => expect(rows()).toEqual(baseline(unsupported)));
}

async function call_data_that_does_not_decode_under_its_selector_is_shown_as_not_decoded() {
  const source = swapCases()[2];
  const swap = deriveSwapTransaction(source.quote, params(source.quote));
  const registration = await buildRegisterName(provider, ACCOUNT, 'alice', DURATION);
  const approval = swapApproval(source.quote)!;
  for (const transaction of [swap, registration.transactions[1], approval.transaction]) {
    const truncated = { ...transaction, data: transaction.data!.slice(0, 74) };
    await withPrompt(truncated, () => {
      const expected = baseline(truncated);
      expected.splice(3 + (truncated.value > 0n ? 1 : 0), 0, [
        'Decoding',
        'Call data could not be decoded',
      ]);
      expect(rows()).toEqual(expected);
    });
  }
  const unrelated = { ...swap, to: OTHER, data: swap.data!.slice(0, 74) };
  await withPrompt(unrelated, () => expect(rows()).toEqual(baseline(unrelated)));
}

async function prompt_decodes_with_the_interfaces_of_the_builders() {
  const source = readFileSync(
    join(__dirname, '../../../../../sdk/wallet-core/src/approval/call-facts.ts'),
    'utf8'
  );
  expect(source).not.toMatch(/['"`]\s*function\s+\w+\s*\(/);
  expect(source).not.toMatch(/['"`]0x[\da-f]{8}['"`]/i);
  const ast = ts.createSourceFile('call-facts.ts', source, ts.ScriptTarget.Latest, true);
  const imports = new Map<string, string[]>();
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings))
      imports.set(
        statement.moduleSpecifier.text,
        bindings.elements.map((entry) => entry.name.text)
      );
  }
  expect(imports.get('../swap/sdk/index.js')).toEqual(
    expect.arrayContaining(['ERC20_ABI', 'PECOR_ABI', 'SIDIORA_ROUTER_ABI', 'PECOR_ROUTER_ABI'])
  );
  expect(imports.get('../names/index.js')).toEqual(
    expect.arrayContaining(['controllerAbi', 'resolverAbi', 'reverseRegistrarAbi', 'erc721Abi'])
  );
  function checkNode(node: ts.Node) {
    if (
      ts.isNewExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'Interface'
    ) {
      expect(node.arguments).toHaveLength(1);
      expect(ts.isIdentifier(node.arguments![0])).toBe(true);
      expect(node.arguments![0].getText(ast)).toMatch(
        /^(ERC20_ABI|PECOR_ABI|SIDIORA_ROUTER_ABI|PECOR_ROUTER_ABI|controllerAbi|resolverAbi|reverseRegistrarAbi|erc721Abi)$/
      );
    }
    ts.forEachChild(node, checkNode);
  }
  checkNode(ast);
  for (const entry of swapCases()) {
    const transaction = deriveSwapTransaction(entry.quote, params(entry.quote));
    const args = entry.iface.decodeFunctionData(entry.name, transaction.data!);
    const encoded = entry.iface.encodeFunctionData(entry.name, args);
    expect(encoded).toBe(transaction.data);
    expect(callFacts({ ...transaction, data: encoded, chainId: PNS_CHAIN_ID })).toMatchObject({
      kind: 'swap',
      request: 'Swap',
    });
  }
  const registration = await buildRegisterName(provider, ACCOUNT, 'alice', DURATION);
  const nameCases = [
    {
      transaction: registration.transactions[0],
      iface: controllerInterface,
      name: 'commit',
      request: 'Name commitment',
    },
    {
      transaction: registration.transactions[1],
      iface: controllerInterface,
      name: 'register',
      request: 'Name registration',
    },
    {
      transaction: (await buildRenewName(provider, ACCOUNT, 'alice', DURATION)).transaction,
      iface: controllerInterface,
      name: 'renew',
      request: 'Name renewal',
    },
    {
      transaction: (await buildSetWebsite(provider, ACCOUNT, 'alice', DIGEST)).transaction,
      iface: resolverInterface,
      name: 'setContenthash',
      request: 'Name website',
    },
    {
      transaction: (await buildSetPrimaryName(provider, ACCOUNT, 'alice.pax')).transaction,
      iface: new ethers.Interface(reverseRegistrarAbi),
      name: 'setName',
      request: 'Primary name',
    },
    {
      transaction: (
        await buildTransferName(
          provider,
          ACCOUNT,
          {
            id: 'alice',
            name: 'alice.pax',
            tokens: [{ id: '42', contract_hash: TOKEN, type: 'NATIVE_DOMAIN_TOKEN' }],
          },
          OTHER
        )
      ).transaction,
      iface: nftInterface,
      name: 'transferFrom',
      request: 'Token transfer',
    },
    {
      transaction: {
        ...swapApproval(quote('pecor', TOKENS.USDC, TOKENS.USDT))!.transaction,
        chainId: PNS_CHAIN_ID,
      },
      iface: new ethers.Interface(ERC20_ABI),
      name: 'approve',
      request: 'Token approval',
    },
  ];
  for (const entry of nameCases) {
    const data = entry.iface.encodeFunctionData(
      entry.name,
      entry.iface.decodeFunctionData(entry.name, entry.transaction.data)
    );
    expect(data).toBe(entry.transaction.data);
    expect(callFacts({ ...entry.transaction, data })).toMatchObject({ request: entry.request });
  }
  expect(readPnsContracts()).toEqual({
    controller: CONTROLLER,
    publicResolver: RESOLVER,
    reverseRegistrar: REVERSE,
  });
}

async function token_transfer_keeps_its_rows() {
  cacheToken();
  const data = new ethers.Interface(ERC20_ABI).encodeFunctionData('transfer', [OTHER, 1234567n]);
  for (const [to, amount] of [
    [TOKENS.USDC.address, '1.234567 USDC'],
    [TOKEN, '1234567 raw units'],
  ] as const) {
    await withPrompt({ to, data, value: 0n }, () => {
      expect(row('Request')).toBe('Contract call');
      expect(row('Recipient')).toBe(OTHER);
      expect(row('Token amount')).toBe(amount);
      expect(row('Token contract')).toBe(to);
      expect(rows().map(([label]) => label)).toEqual([
        'Request',
        'Account',
        'To',
        'Recipient',
        'Token amount',
        'Token contract',
        'Network',
        'Network fee',
        'Call data',
        'Gas limit',
        'Max fee per gas',
      ]);
      expect(row('Call data')).toBe(
        `${data.slice(0, 10)} · 68 bytes · transfer · ${OTHER} · 1234567`
      );
    });
  }
  const knownErc20 = {
    to: TOKENS.USDC.address,
    value: 0n,
    data: nftInterface.encodeFunctionData('transferFrom', [ACCOUNT, OTHER, 42n]),
  };
  await withPrompt(knownErc20, () => expect(rows()).toEqual(baseline(knownErc20)));
}

test(
  prompt_shows_spender_and_amount_of_a_token_approval.name,
  prompt_shows_spender_and_amount_of_a_token_approval
);
test(
  prompt_names_an_unlimited_token_approval_as_unlimited.name,
  prompt_names_an_unlimited_token_approval_as_unlimited
);
test(
  prompt_shows_what_a_swap_call_pays_and_what_it_receives_at_least_on_every_route.name,
  prompt_shows_what_a_swap_call_pays_and_what_it_receives_at_least_on_every_route
);
test(
  prompt_shows_the_legs_of_a_swap_call_with_several_legs.name,
  prompt_shows_the_legs_of_a_swap_call_with_several_legs
);
test(
  prompt_shows_the_name_and_the_operation_of_a_name_call.name,
  prompt_shows_the_name_and_the_operation_of_a_name_call
);
test(
  prompt_shows_the_operation_of_a_name_call_that_carries_no_name.name,
  prompt_shows_the_operation_of_a_name_call_that_carries_no_name
);
test(
  prompt_shows_both_transactions_of_a_name_registration_for_what_they_are.name,
  prompt_shows_both_transactions_of_a_name_registration_for_what_they_are
);
test(
  call_to_another_contract_with_the_selector_of_a_builder_keeps_the_rows_of_today.name,
  call_to_another_contract_with_the_selector_of_a_builder_keeps_the_rows_of_today
);
test(
  call_data_that_does_not_decode_under_its_selector_is_shown_as_not_decoded.name,
  call_data_that_does_not_decode_under_its_selector_is_shown_as_not_decoded
);
test(
  prompt_decodes_with_the_interfaces_of_the_builders.name,
  prompt_decodes_with_the_interfaces_of_the_builders
);
test(token_transfer_keeps_its_rows.name, token_transfer_keeps_its_rows);

test('a swap builder transaction is decoded and consumed once without additional reads', async () => {
  const source = {
    ...quote('pecor', NATIVE_PAX, TOKENS.USDC),
    network: quoteNetwork(Date.now() + 30000),
  };
  const build = await buildSwap(source, params(source), ACCOUNT);
  const tx = build.transactions[0].transaction;
  const reads = provider.reads;
  expect(callFacts(tx)).toMatchObject({ kind: 'swap', request: 'Swap' });
  const registry = createReviewedRegistry();
  registry.registerReviewed(build);
  expect(
    registry.takeReviewed({ account: ACCOUNT, transaction: { ...tx, value: tx.value + 1n } })
  ).toBe(false);
  expect(registry.takeReviewed({ account: ACCOUNT, transaction: tx })).toBe(true);
  expect(registry.takeReviewed({ account: ACCOUNT, transaction: tx })).toBe(false);
  registry.registerReviewed(build);
  vi.advanceTimersByTime(30000);
  expect(registry.takeReviewed({ account: ACCOUNT, transaction: tx })).toBe(false);
  expect(provider.reads).toBe(reads);
});
