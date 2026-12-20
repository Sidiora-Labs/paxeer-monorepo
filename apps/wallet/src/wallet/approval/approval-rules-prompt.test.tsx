// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ethers } from 'ethers';
import type { ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import type { WalletPortfolio } from '@/lib/data';
import { queryKeys } from '@/lib/queries/keys';
import { ApprovalHost } from './ApprovalHost';
import { APPROVAL_INERT_MS, type createApprovalHost } from './host';

const ACCOUNT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TO = '0x1111111111111111111111111111111111111111';
const TOKEN = '0x2222222222222222222222222222222222222222';
let root: Root;
let container: HTMLDivElement;
let client: QueryClient;
let confirm: ReturnType<typeof createApprovalHost>['confirm'];
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  localStorage.clear();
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
  vi.useRealTimers();
});
function transaction(fields: Record<string, unknown> = {}): ConfirmRequest {
  return {
    method: 'eth_sendTransaction',
    params: [{ from: ACCOUNT, to: TO, value: '0x1', chainId: '0x7d', ...fields }],
  };
}
async function ask(request: ConfirmRequest = transaction()) {
  let pending!: Promise<boolean>;
  let settled = false;
  await act(async () => {
    pending = confirm(request).then((answer) => {
      settled = true;
      return answer;
    });
  });
  return { pending, settled: () => settled };
}
function dialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  expect(dialogs).toHaveLength(1);
  return dialogs[0];
}
function button(text: string): HTMLButtonElement {
  const found = Array.from(dialog().querySelectorAll('button')).find(
    (entry) => entry.textContent === text
  );
  expect(found).toBeDefined();
  return found!;
}
async function press(text: string) {
  await act(async () => button(text).click());
}
async function advance(ms: number) {
  await act(async () => vi.advanceTimersByTime(ms));
}
function row(label: string) {
  const term = Array.from(dialog().querySelectorAll('dt')).find(
    (entry) => entry.textContent === label
  );
  expect(term, label).toBeDefined();
  return term!.nextElementSibling!.textContent;
}

async function prompt_starts_anew_on_the_rejecting_control_for_every_request() {
  const first = await ask();
  const firstReject = button('Reject');
  expect(document.activeElement).toBe(firstReject);
  const second = await ask(transaction({ value: '0x2' }));
  await advance(APPROVAL_INERT_MS);
  button('Approve').focus();
  await press('Approve');
  await expect(first.pending).resolves.toBe(true);
  expect(button('Reject')).not.toBe(firstReject);
  expect(document.activeElement).toBe(button('Reject'));
  expect(second.settled()).toBe(false);
  await press('Reject');
  await expect(second.pending).resolves.toBe(false);
}
test(
  prompt_starts_anew_on_the_rejecting_control_for_every_request.name,
  prompt_starts_anew_on_the_rejecting_control_for_every_request
);

async function approving_control_is_inert_for_600_ms_after_a_request_appears() {
  expect(APPROVAL_INERT_MS).toBe(600);
  const first = await ask();
  await press('Approve');
  await act(async () => {
    button('Approve').dispatchEvent(new TouchEvent('touchstart', { bubbles: true }));
    button('Approve').dispatchEvent(new TouchEvent('touchend', { bubbles: true }));
    for (const key of ['Enter', ' ']) {
      button('Approve').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      button('Approve').dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
    }
  });
  expect(first.settled()).toBe(false);
  await advance(599);
  await press('Approve');
  expect(first.settled()).toBe(false);
  await advance(1);
  await press('Approve');
  await expect(first.pending).resolves.toBe(true);
  const ahead = await ask();
  const behind = await ask(transaction({ value: '0x2' }));
  await advance(APPROVAL_INERT_MS);
  await press('Approve');
  await expect(ahead.pending).resolves.toBe(true);
  await press('Approve');
  expect(behind.settled()).toBe(false);
  expect(button('Approve').disabled).toBe(true);
  await press('Reject');
  await expect(behind.pending).resolves.toBe(false);
}
test(
  approving_control_is_inert_for_600_ms_after_a_request_appears.name,
  approving_control_is_inert_for_600_ms_after_a_request_appears
);

async function prompt_shows_the_largest_fee_that_a_request_allows() {
  const maximum = await ask(
    transaction({
      gas: '0x5208',
      maxFeePerGas: ethers.toQuantity(2_000_000_000n),
      maxPriorityFeePerGas: '0x1',
      nonce: '0x2',
    })
  );
  expect(row('Network fee')).toBe('0.000042 PAX');
  expect(dialog().textContent).not.toContain('Paid in PAX');
  expect(row('Gas limit')).toBe('21000');
  expect(row('Max fee per gas')).toBe('2.0 gwei');
  expect(row('Max priority fee per gas')).toBe('0.000000001 gwei');
  expect(row('Nonce')).toBe('2');
  await press('Reject');
  await maximum.pending;
  const automatic = await ask();
  expect(row('Network fee')).toBe('Paid in PAX');
  await press('Reject');
  await automatic.pending;
  for (const [fields, expected] of [
    [{ gasLimit: '0x5208' }, 'Gas limit: 21000'],
    [{ maxFeePerGas: ethers.toQuantity(2_000_000_000n) }, 'Max fee per gas: 2.0 gwei'],
    [{ maxPriorityFeePerGas: '0x1' }, 'Max priority fee per gas: 0.000000001 gwei'],
  ] as const) {
    const partial = await ask(transaction(fields));
    expect(row('Network fee')).toBe(expected);
    expect(row('Network fee')).not.toContain('PAX');
    await press('Reject');
    await partial.pending;
  }
}
test(
  prompt_shows_the_largest_fee_that_a_request_allows.name,
  prompt_shows_the_largest_fee_that_a_request_allows
);

async function prompt_shows_recipient_amount_and_contract_of_a_token_transfer() {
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
        contract_address: TOKEN,
        symbol: 'TEST',
        name: 'Test token',
        decimals: 6,
        decimals_known: true,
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
  const data = new ethers.Interface(['function transfer(address,uint256)']).encodeFunctionData(
    'transfer',
    [TO, 1234567n]
  );
  const known = await ask(transaction({ to: TOKEN, value: '0x0', data }));
  expect(row('Recipient')).toBe(TO);
  expect(row('Token amount')).toBe('1.234567 TEST');
  expect(row('Token contract')).toBe(TOKEN);
  expect(dialog().textContent).not.toContain('0.0 PAX');
  expect(Array.from(dialog().querySelectorAll('dt'), (entry) => entry.textContent)).not.toContain(
    'Amount in PAX'
  );
  await press('Reject');
  await known.pending;
  const unknown = await ask(transaction({ to: ACCOUNT, value: '0x0', data }));
  expect(row('Recipient')).toBe(TO);
  expect(row('Token amount')).toBe('1234567 raw units');
  expect(row('Token contract')).toBe(ACCOUNT);
  expect(dialog().textContent).not.toContain('0.0 PAX');
  await press('Reject');
  await unknown.pending;
}
test(
  prompt_shows_recipient_amount_and_contract_of_a_token_transfer.name,
  prompt_shows_recipient_amount_and_contract_of_a_token_transfer
);

async function prompt_shows_the_whole_domain_of_typed_data() {
  const salt = `0x${'ab'.repeat(32)}`;
  const domain = {
    name: 'Complete domain',
    version: '2',
    chainId: 125,
    verifyingContract: TOKEN,
    salt,
    extension: { values: ['one', 2] },
  };
  const message = { text: 'Read the whole message', amount: '123' };
  const typed = await ask({
    method: 'eth_signTypedData_v4',
    params: [ACCOUNT, JSON.stringify({ domain, primaryType: 'Note', message })],
  });
  expect(row('Domain name')).toBe(domain.name);
  expect(row('Domain version')).toBe(domain.version);
  expect(row('Domain chain')).toBe('125');
  expect(row('Verifying contract')).toBe(TOKEN);
  expect(row('Domain salt')).toBe(salt);
  expect(row('Domain extension')).toBe(JSON.stringify(domain.extension));
  expect(row('Message')).toContain('Note');
  expect(row('Message')).toContain(JSON.stringify(message, null, 2));
  const terms = Array.from(dialog().querySelectorAll('dt'), (entry) => entry.textContent);
  expect(terms.indexOf('Domain salt')).toBeLessThan(terms.indexOf('Message'));
  await press('Reject');
  await expect(typed.pending).resolves.toBe(false);
}
test(prompt_shows_the_whole_domain_of_typed_data.name, prompt_shows_the_whole_domain_of_typed_data);

async function click_on_the_backdrop_rejects_the_request_shown() {
  const first = await ask();
  const second = await ask(transaction({ value: '0x2' }));
  await act(async () => {
    dialog().parentElement!.click();
  });
  await expect(first.pending).resolves.toBe(false);
  expect(row('Amount')).toBe('0.000000000000000002 PAX');
  expect(second.settled()).toBe(false);
  await press('Reject');
  await expect(second.pending).resolves.toBe(false);
}
test(
  click_on_the_backdrop_rejects_the_request_shown.name,
  click_on_the_backdrop_rejects_the_request_shown
);
