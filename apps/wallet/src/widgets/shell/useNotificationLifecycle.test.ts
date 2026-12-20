// @vitest-environment jsdom

import { webcrypto } from 'node:crypto';
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import { submittedTransfer } from '@sidioralabs/paxeer-wallet';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { PAXEER_CONFIG } from '@/lib/constants';
import { queryKeys } from '@/lib/queries/keys';
import { loadRecentRecipients, saveRecentRecipient } from '@/lib/recentRecipients';
import * as notificationTriggers from '@/lib/notification-triggers';
import {
  custodyChoiceRepository,
  notificationStateRepository,
  portfolioFiltersRepository,
  recentRecipientsRepository,
  submittedTransfersRepository,
  transferObservationsRepository,
  type JsonValue,
} from '@/platform/storage/repositories';
import { selectStorageAccount } from '@/platform/storage/registry';
import { swapJournalStorage } from '@/platform/storage/swap-records';
import {
  WalletProvider,
  useWallet,
  type WalletContextValue,
  type ListedAccount,
} from '@/wallet/WalletProvider';
import { useTokenFilters, type TokenFiltersState } from '@/widgets/portfolio/useTokenFilters';
import { SwapJournal } from '@/widgets/swap/swapJournal';
import { TOKENS } from '@/lib/swap/sdk/addresses';
import { saveTransferObservation, transferStorageKey } from '@/components/transferOrigin';
import { useNotificationLifecycle } from './useNotificationLifecycle';

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const ALPHA = TOKENS.USDC.address.toLowerCase();
const BETA = TOKENS.USDT.address.toLowerCase();
let root: Root | null;
let container: HTMLDivElement;
let store: ReturnType<typeof createMemoryStore>;
let queries: QueryClient;
let events: EventTarget;
let current: WalletContextValue | null;
let filters: TokenFiltersState | null;
let services: boolean;

function wallet(): WalletContextValue {
  if (!current) throw new Error('Wallet context is unavailable');
  return current;
}

function tokenFilters(): TokenFiltersState {
  if (!filters) throw new Error('Token filters are unavailable');
  return filters;
}

function Services() {
  useNotificationLifecycle();
  return null;
}

function Probe() {
  const value = useWallet();
  const valueFilters = useTokenFilters();
  useLayoutEffect(() => {
    current = value;
    filters = valueFilters;
  });
  return services ? createElement(Services) : null;
}

async function render() {
  await act(async () => {
    root ??= createRoot(container);
    root.render(
      createElement(
        QueryClientProvider,
        { client: queries },
        createElement(WalletProvider, {
          config: null,
          identity: null,
          eventTarget: events,
          local: { store },
          confirm: () => true,
          children: createElement(Probe),
        })
      )
    );
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(wallet().status).not.toBe('loading');
    expect(wallet().status).not.toBe('connecting');
  });
}

async function unmount() {
  await act(async () => root?.unmount());
  root = null;
  current = null;
  filters = null;
}

function cacheCount(address: string, count: number) {
  queries.setQueryData(queryKeys.txCount(address), count);
}

async function twoAccounts() {
  await render();
  await act(async () => wallet().restoreLocalWallet(PHRASE, PIN));
  const first = wallet().activeAccount!;
  let second!: ListedAccount;
  await act(async () => {
    second = await wallet().addDerivedAccount(first.secretId!, 'Savings');
    await wallet().switchAccount(second.id);
  });
  cacheCount(first.address, 3);
  cacheCount(second.address, 91);
  services = true;
  await render();
  return { first, second };
}

async function select(account: ListedAccount) {
  // The public query cache owns the count consumed by the notification hook.
  await act(async () => {
    cacheCount(account.address, notificationStateRepository.read(account.address).lastTxCount ?? 0);
    await wallet().switchAccount(account.id);
  });
}

async function reopen() {
  await unmount();
  await render();
  expect(wallet().status).toBe('ready');
  expect(wallet().localState.locked).toBe(false);
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  selectStorageAccount(null);
  root = null;
  current = null;
  filters = null;
  services = false;
  store = createMemoryStore();
  queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  events = new EventTarget();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await unmount();
  queries.clear();
  container.remove();
  selectStorageAccount(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function hidden_tokens_are_per_account() {
  const { first, second } = await twoAccounts();
  await act(async () => tokenFilters().toggleTokenVisibility(ethers.getAddress(BETA)));
  expect(tokenFilters().hiddenTokens).toEqual(new Set([BETA]));
  await select(first);
  expect(tokenFilters().hiddenTokens.size).toBe(0);
  await act(async () => {
    tokenFilters().toggleHideDust();
    tokenFilters().toggleTokenVisibility(ALPHA);
  });
  expect(
    tokenFilters().applyFilters([
      { contract_address: ALPHA, value_usd: 10 },
      { contract_address: BETA, value_usd: 0.5 },
    ])
  ).toEqual([]);
  await select(second);
  expect(tokenFilters().hiddenTokens).toEqual(new Set([BETA]));
  expect(tokenFilters().hideDust).toBe(false);
  expect(
    tokenFilters().applyFilters([
      { contract_address: ALPHA, value_usd: 0.5 },
      { contract_address: BETA, value_usd: 10 },
    ])
  ).toEqual([{ contract_address: ALPHA, value_usd: 0.5 }]);
  await reopen();
  expect(wallet().activeAccount?.id).toBe(second.id);
  expect(tokenFilters().hiddenTokens).toEqual(new Set([BETA]));
  await select(first);
  expect(tokenFilters().hiddenTokens).toEqual(new Set([ALPHA]));
  expect(tokenFilters().hideDust).toBe(true);
}

async function no_new_transaction_notice_after_switch() {
  const { first, second } = await twoAccounts();
  const handleCount = vi.spyOn(notificationTriggers, 'handleTxCount');
  expect(notificationStateRepository.read(second.address).lastTxCount).toBe(91);
  await act(async () => {
    cacheCount(first.address, 3);
    await wallet().switchAccount(first.id);
  });
  expect(handleCount).not.toHaveBeenCalled();
  expect(notificationStateRepository.read().lastTxCount).toBe(3);
  expect(notificationStateRepository.read(second.address).lastTxCount).toBe(91);
  await act(async () => {
    cacheCount(first.address, 4);
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(handleCount).toHaveBeenCalledExactlyOnceWith(4);
  handleCount.mockClear();
  await select(second);
  expect(handleCount).not.toHaveBeenCalled();
  expect(notificationStateRepository.read().lastTxCount).toBe(91);
  expect(notificationStateRepository.read(first.address).lastTxCount).toBe(4);
  await reopen();
  expect(notificationStateRepository.read().lastTxCount).toBe(91);
  expect(notificationStateRepository.read(first.address).lastTxCount).toBe(4);
  await act(async () => wallet().lockLocal());
  handleCount.mockClear();
  await act(async () => {
    cacheCount(second.address, 92);
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(handleCount).not.toHaveBeenCalled();
  expect(notificationStateRepository.read(second.address).lastTxCount).toBe(91);
}

async function recent_recipients_per_account() {
  const { first, second } = await twoAccounts();
  expect(wallet().activeAccount?.id).toBe(second.id);
  saveRecentRecipient(first.address, 'Daily');
  const secondRecipients = loadRecentRecipients();
  expect(recentRecipientsRepository.read(second.address)).toEqual(secondRecipients);
  expect(recentRecipientsRepository.read(first.address)).toEqual([]);
  await select(first);
  expect(loadRecentRecipients()).toEqual([]);
  saveRecentRecipient(second.address, 'Savings');
  saveRecentRecipient(ethers.getAddress(second.address), 'Savings renamed');
  const firstRecipients = loadRecentRecipients();
  expect(firstRecipients).toHaveLength(1);
  expect(firstRecipients[0].label).toBe('Savings renamed');
  await select(second);
  expect(loadRecentRecipients()).toEqual(secondRecipients);
  await reopen();
  expect(loadRecentRecipients()).toEqual(secondRecipients);
  await select(first);
  expect(loadRecentRecipients()).toEqual(firstRecipients);
}

function storeJournals(account: ListedAccount, index: number) {
  const observation = submittedTransfer({
    hash: ethers.id(account.id),
    chainId: 125,
    intent: { sender: account.address, recipient: TOKENS.USDC.address, amountRaw: '1' },
  });
  saveTransferObservation(observation, {
    chainId: 125,
    rpcUrl: PAXEER_CONFIG.rpcUrl,
    explorerUrl: PAXEER_CONFIG.explorerBase,
    statusUrl: PAXEER_CONFIG.explorerBase,
  });
  const transferKey = `125:${account.address.toLowerCase()}`;
  submittedTransfersRepository.update((records) => ({
    ...records,
    [transferKey]: JSON.parse(JSON.stringify(observation.identity)) as JsonValue,
  }));
  const journal = new SwapJournal(swapJournalStorage, account.address, 125);
  const quote = {
    protocol: 'pecor' as const,
    protocolLabel: 'PECOR',
    tokenIn: TOKENS.USDC,
    tokenOut: TOKENS.USDT,
    amountIn: String(1_000_000 * index),
    amountOut: '1000000',
    amountOutDisplay: '1',
    fee: '0',
    feeBps: 0,
    priceImpact: 0,
    sufficient: true,
  };
  const intent = journal.begin(quote, {
    tokenIn: quote.tokenIn,
    tokenOut: quote.tokenOut,
    amountIn: quote.amountIn,
    slippageBps: 50,
    recipient: account.address,
  });
  return { journal, intent, transferKey, observationKey: transferStorageKey(observation.identity) };
}

async function account_removal_drops_its_records() {
  const { first, second } = await twoAccounts();
  saveRecentRecipient(first.address);
  await act(async () => tokenFilters().toggleTokenVisibility(BETA));
  const secondJournals = storeJournals(second, 2);
  const secondFilters = portfolioFiltersRepository.read();
  expect(secondFilters).toEqual(portfolioFiltersRepository.read(second.address));
  const secondRecipients = loadRecentRecipients();
  const secondNotifications = notificationStateRepository.read();
  await select(first);
  saveRecentRecipient(second.address);
  await act(async () => tokenFilters().toggleTokenVisibility(ALPHA));
  const firstJournals = storeJournals(first, 1);
  await select(second);
  await act(async () => wallet().removeAccount(first.id, { kind: 'pin', pin: PIN }));
  expect(wallet().activeAccount?.id).toBe(second.id);
  for (const repository of [
    portfolioFiltersRepository,
    recentRecipientsRepository,
    notificationStateRepository,
  ]) {
    expect(
      localStorage.getItem(`${repository.registration.key}:${first.address.toLowerCase()}`)
    ).toBeNull();
  }
  expect(portfolioFiltersRepository.read()).toEqual(secondFilters);
  expect(loadRecentRecipients()).toEqual(secondRecipients);
  expect(notificationStateRepository.read()).toMatchObject({
    lastTxCount: secondNotifications.lastTxCount,
    seenFeatures: secondNotifications.seenFeatures,
  });
  expect(submittedTransfersRepository.read()[firstJournals.transferKey]).toBeUndefined();
  expect(submittedTransfersRepository.read()[secondJournals.transferKey]).toBeDefined();
  expect(transferObservationsRepository.read()[firstJournals.observationKey]).toBeUndefined();
  expect(transferObservationsRepository.read()[secondJournals.observationKey]).toBeDefined();
  expect(firstJournals.journal.current()).toBeNull();
  expect(secondJournals.journal.current()).toEqual(secondJournals.intent);
  expect(custodyChoiceRepository.read()).toBe('local');
  await reopen();
  expect(portfolioFiltersRepository.read()).toEqual(secondFilters);
  expect(loadRecentRecipients()).toEqual(secondRecipients);
  expect(firstJournals.journal.current()).toBeNull();
  await act(async () => wallet().removeAccount(second.id, { kind: 'pin', pin: PIN }));
  expect(wallet().status).toBe('signed-out');
  expect(secondJournals.journal.current()).toBeNull();
  expect(submittedTransfersRepository.read()).toEqual({});
  expect(transferObservationsRepository.read()).toEqual({});
  for (const repository of [
    portfolioFiltersRepository,
    recentRecipientsRepository,
    notificationStateRepository,
  ]) {
    expect(
      localStorage.getItem(`${repository.registration.key}:${second.address.toLowerCase()}`)
    ).toBeNull();
  }
}

test(hidden_tokens_are_per_account.name, hidden_tokens_are_per_account);
test(no_new_transaction_notice_after_switch.name, no_new_transaction_notice_after_switch);
test(recent_recipients_per_account.name, recent_recipients_per_account);
test(account_removal_drops_its_records.name, account_removal_drops_its_records);
