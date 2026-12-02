// @vitest-environment jsdom
import { type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ethers } from 'ethers';
import { expect, test } from 'vitest';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { WalletProvider } from '@/providers/WalletProvider';
import { en } from '@/lib/locale/messages';
import { normalizeHistory, normalizeTx, type TxHistoryRow } from '@/lib/queries/transactions';
import type { WalletTransaction, WalletTokenTransferItem } from '@/lib/data';
import { NATIVE_PAX, SWAP_TOKENS } from '@/lib/swap/constants';
import type { SwapParams, SwapQuote } from '@/lib/swap/types';
import { SwapJournal } from '@/widgets/swap/swapJournal';
import { mount } from '@/account/test/render';
import {
  TransactionsWidget,
  ActivityAccess,
  ActivityEmptySearch,
  ActivityPagination,
  JournalActivityRow,
  filterRows,
} from './TransactionsWidget';
import { TransactionRow } from './TransactionRow';
import { ACTIVITY_WORDS } from './wording';

const owner = ethers.getAddress(`0x${'aa'.repeat(20)}`);
const other = ethers.getAddress(`0x${'bb'.repeat(20)}`);
const tokenAddress = ethers.getAddress(`0x${'cc'.repeat(20)}`);

function transaction(overrides: Partial<WalletTransaction> = {}): WalletTransaction {
  return {
    tx_hash: ethers.id('activity transaction'),
    block_number: 1,
    timestamp: new Date().toISOString(),
    from_address: owner,
    to_address: other,
    value_raw: '0',
    value: '0',
    direction: 'out',
    gas_used: '21000',
    gas_price: '1',
    gas_fee: '21000',
    status: true,
    tx_type: 'native_transfer',
    method: null,
    token_transfers: [],
    ...overrides,
  };
}

function transfer(overrides: Partial<WalletTokenTransferItem> = {}): WalletTokenTransferItem {
  return {
    tx_hash: ethers.id('activity transaction'),
    token_address: tokenAddress,
    token_symbol: 'USDC',
    token_name: 'USD Coin',
    token_decimals: 6,
    decimals_known: true,
    from_address: other,
    to_address: owner,
    amount_raw: '1000000',
    amount: '1',
    direction: 'in',
    token_type: 'ERC-20',
    block_number: 1,
    timestamp: new Date().toISOString(),
    log_index: 0,
    ...overrides,
  };
}

function providers(node: ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <LocaleProvider>{node}</LocaleProvider>
    </QueryClientProvider>
  );
}

function renderRow(row: TxHistoryRow) {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    providers(<TransactionRow row={row} walletAddress={owner} />)
  );
  return host;
}

function failed_transaction_row() {
  const row = normalizeTx(
    transaction({ status: false, value_raw: ethers.parseEther('1').toString() })
  );
  expect(row.details).toMatchObject({ status: false, kind: 'native_transfer', fee: '21000' });
  const host = renderRow(row);
  expect(host.textContent).toContain('Failed');
  expect(host.querySelector('.lucide-x')).not.toBeNull();
  expect(host.querySelector('.lucide-arrow-up-right')).not.toBeNull();
  expect(host.querySelector('.text-pax-danger')?.textContent).toBe('Failed');
  expect(host.querySelector('.animate-spin')).toBeNull();
}
test(failed_transaction_row.name, failed_transaction_row);

function transaction_kinds_reach_activity_rows() {
  const approval = renderRow(
    normalizeTx(
      transaction({
        tx_type: 'contract_call',
        method: 'approve',
        to_address: tokenAddress,
        token_transfers: [transfer()],
      })
    )
  );
  expect(approval.textContent).toContain('Approve USDC');
  expect(approval.textContent).not.toContain('Sent');
  expect(approval.textContent).not.toContain('0.0 PAX');
  const call = renderRow(normalizeTx(transaction({ tx_type: 'contract_call', method: 'deposit' })));
  expect(call.textContent).toContain('Contract call');
  expect(call.textContent).toContain('deposit');
  expect(call.textContent).not.toContain('0.0 PAX');
  const swap = renderRow(
    normalizeTx(
      transaction({
        tx_type: 'contract_call',
        method: 'swapExactInNative',
        value_raw: ethers.parseEther('1').toString(),
        token_transfers: [transfer()],
      })
    )
  );
  expect(swap.textContent).toContain('Swap PAX → USDC');
  expect(swap.textContent).not.toContain('Sent');
  const sent = renderRow(
    normalizeTx(transaction({ value_raw: ethers.parseEther('1').toString() }))
  );
  expect(sent.textContent).toContain('Sent');
  expect(sent.textContent).toContain('-1.0 PAX');
  const received = renderRow(
    normalizeTx(
      transaction({
        from_address: other,
        to_address: owner,
        value_raw: ethers.parseEther('2').toString(),
      })
    )
  );
  expect(received.textContent).toContain('Received');
  expect(received.textContent).toContain('+2.0 PAX');
}
test(transaction_kinds_reach_activity_rows.name, transaction_kinds_reach_activity_rows);

function history_pages_preserve_metadata_and_transfer_failures() {
  const tx = transaction({
    status: false,
    tx_type: 'contract_call',
    method: 'deposit',
    token_transfers: [transfer()],
  });
  const cursor = { block_number: 1 };
  const page = normalizeHistory({
    address: owner,
    transactions: [tx],
    token_transfers: [transfer()],
    next_page_params: cursor,
    next_transfer_page_params: cursor,
  });
  expect(page.transactions[0]).toEqual(normalizeTx(tx));
  expect(page.transfers[0].details).toMatchObject({
    status: false,
    kind: 'token_transfer',
    fee: '21000',
  });
  expect(renderRow(page.transfers[0]).textContent).toContain('Failed');
  expect(page.nextPageParams).toEqual(cursor);
  expect(page.nextTransferPageParams).toEqual(cursor);
  expect(filterRows(page.transactions, owner, 'sent', 'deposit')).toHaveLength(1);
  expect(() => normalizeTx(transaction({ value_raw: '1.5' }))).toThrow('unsigned integer');
}
test(
  history_pages_preserve_metadata_and_transfer_failures.name,
  history_pages_preserve_metadata_and_transfer_failures
);

async function filtered_activity_keeps_older_pages_reachable() {
  const rows = [normalizeTx(transaction())];
  expect(filterRows(rows, owner, 'received', 'missing')).toHaveLength(0);
  let pages = 0;
  const view = await mount(
    providers(
      <ActivityEmptySearch more title={ACTIVITY_WORDS.en.noLoadedMatch}>
        <ActivityPagination
          canShowMore
          paging={false}
          pageError={false}
          onMore={() => {
            pages++;
          }}
          onRetry={() => {
            pages++;
          }}
          wording={en.activity}
          retry={en.common.retry}
        />
      </ActivityEmptySearch>
    )
  );
  try {
    expect(view.container.textContent).toContain('No match in loaded activity');
    expect(view.text('button')).toBe(en.activity.showMore);
    await view.click('button');
    expect(pages).toBe(1);
  } finally {
    await view.unmount();
  }
}
test(
  filtered_activity_keeps_older_pages_reachable.name,
  filtered_activity_keeps_older_pages_reachable
);

async function journal_failures_open_without_a_transaction_hash() {
  const quote: SwapQuote = {
    protocol: 'pecor',
    protocolLabel: 'Pecor',
    tokenIn: NATIVE_PAX,
    tokenOut: SWAP_TOKENS[2],
    amountIn: ethers.parseEther('1').toString(),
    amountOut: '1000000',
    amountOutDisplay: '1',
    fee: '0',
    feeBps: 0,
    priceImpact: 0,
    sufficient: true,
  };
  const params: SwapParams = {
    tokenIn: quote.tokenIn,
    tokenOut: quote.tokenOut,
    amountIn: quote.amountIn,
    slippageBps: 50,
    recipient: owner,
  };
  const journal = new SwapJournal(window.sessionStorage, owner, 125);
  window.sessionStorage.removeItem(journal.key);
  const failed = journal.begin(quote, params);
  failed.error = 'Swap stopped';
  journal.save(failed);
  let opened: string | null = null;
  const view = await mount(
    providers(
      <JournalActivityRow
        intent={journal.current()!}
        onOpen={(intent) => {
          opened = intent.id;
        }}
        wording={en.activity}
      />
    )
  );
  try {
    expect(view.container.textContent).toContain('Failed');
    expect(view.container.textContent).not.toContain('Pending');
    expect(view.query('.lucide-x')).not.toBeNull();
    expect(view.query('.animate-spin')).toBeNull();
    await view.click('button');
    expect(opened).toBe(failed.id);
  } finally {
    await view.unmount();
  }

  failed.transactions.push({
    kind: 'swap',
    leg: 0,
    nonce: 0,
    to: other,
    data: '0x',
    value: quote.amountIn,
    startBlock: 1,
    scannedThrough: 1,
    hash: null,
    receipt: null,
  });
  journal.save(failed);
  const pending = renderToStaticMarkup(
    providers(
      <JournalActivityRow
        intent={journal.current()!}
        onOpen={() => {
          opened = failed.id;
        }}
        wording={en.activity}
      />
    )
  );
  expect(pending).toContain('Pending');
  expect(pending).toContain('animate-spin');
  failed.transactions[0].receipt = {
    status: 0,
    blockNumber: 1,
    blockHash: ethers.id('activity block'),
    logs: [],
  };
  journal.save(failed);
  const reverted = renderToStaticMarkup(
    providers(
      <JournalActivityRow
        intent={journal.current()!}
        onOpen={() => {
          opened = failed.id;
        }}
        wording={en.activity}
      />
    )
  );
  expect(reverted).toContain('Failed');
  expect(reverted).not.toContain('animate-spin');
  journal.acknowledge();
  expect(journal.current()).toBeNull();
  window.sessionStorage.removeItem(journal.key);
}
test(
  journal_failures_open_without_a_transaction_hash.name,
  journal_failures_open_without_a_transaction_hash
);

function activity_without_an_account_shows_sign_in_and_unlock() {
  const signedOut = renderToStaticMarkup(
    providers(
      <WalletProvider config={null}>
        <ActivityAccess status="signed-out" mode={null} onAttempt={() => {}} />
      </WalletProvider>
    )
  );
  expect(signedOut).toContain('signin-email');
  expect(signedOut).not.toContain('No transactions yet');
  const locked = renderToStaticMarkup(
    providers(
      <WalletProvider config={null}>
        <ActivityAccess status="locked" mode="local" onAttempt={() => {}} />
      </WalletProvider>
    )
  );
  expect(locked).toContain('pin-entry');
  expect(locked).not.toContain('No transactions yet');
}
test(
  activity_without_an_account_shows_sign_in_and_unlock.name,
  activity_without_an_account_shows_sign_in_and_unlock
);

async function signed_out_widget_enters_sign_in() {
  const view = await mount(
    providers(
      <WalletProvider config={null}>
        <TransactionsWidget />
      </WalletProvider>
    )
  );
  try {
    await view.until(() => view.query('#signin-email') !== null, 'sign-in entry');
    expect(view.container.textContent).not.toContain('No transactions yet');
    expect(view.query('[data-ui="activity-toolbar"]')).toBeNull();
  } finally {
    await view.unmount();
  }
}
test(signed_out_widget_enters_sign_in.name, signed_out_widget_enters_sign_in);
