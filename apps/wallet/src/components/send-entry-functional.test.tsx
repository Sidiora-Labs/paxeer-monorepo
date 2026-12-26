// @vitest-environment jsdom
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, useLayoutEffect, useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import { mount, type Mounted } from '@/account/test/render';
import type { FrameInfo, ShellCore } from '@/widgets/shell/context';
import type { ShellFrame } from '@/widgets/shell/navigator';
import type { SendFlow } from '@/widgets/send/SendFlowProvider';

const fixtureDirectory = resolve(__dirname, '../../../../tools/ui-check/surfaces/wallet');
const fixture = (name: string): string => readFileSync(resolve(fixtureDirectory, name), 'utf8');
const domain = JSON.parse(fixture('pns-domain.json')) as {
  name: string;
  resolved_address: { hash: string };
};
const recipient = domain.resolved_address.hash;
const tokenBalances = JSON.parse(fixture('token-balances.json')) as Array<{
  token: { address_hash: string; decimals: string; exchange_rate: string };
}>;
const tokenAddress = tokenBalances[0].token.address_hash;
let PAXEER_CONFIG: typeof import('@/lib/constants').PAXEER_CONFIG;
let addContact: typeof import('@/lib/contacts').addContact;
let loadContacts: typeof import('@/lib/contacts').loadContacts;
let initBlockscout: typeof import('@/lib/data').initBlockscout;
let getMessages: typeof import('@/lib/locale/messages').getMessages;
let parseWalletReadRequest: typeof import('@/lib/wallet-read-contract').parseWalletReadRequest;
let walletReadResponseHeaders: typeof import('@/lib/wallet-read-contract').walletReadResponseHeaders;
let custodyChoiceRepository: typeof import('@/platform/storage/repositories').custodyChoiceRepository;
let preferencesRepository: typeof import('@/platform/storage/repositories').preferencesRepository;
let LocaleProvider: typeof import('@/providers/LocaleProvider').LocaleProvider;
let ApprovedWalletProvider: typeof import('@/wallet/approval/ApprovalHost').ApprovedWalletProvider;
let TestInjectedProvider: typeof import('@/wallet/test/injected').TestInjectedProvider;
let announceInjected: typeof import('@/wallet/test/injected').announceInjected;
let FrameContext: typeof import('@/widgets/shell/context').FrameContext;
let ShellProvider: typeof import('@/widgets/shell/ShellProvider').ShellProvider;
let FrameContent: typeof import('@/widgets/shell/ShellFrame').FrameContent;
let registryConfig: typeof import('@/widgets/shell/registerShellRoute').registryConfig;
let useShellCore: typeof import('@/widgets/shell/useShell').useShellCore;
let useSendFlow: typeof import('@/widgets/send/SendFlowProvider').useSendFlow;
let sendAmountProblem: typeof import('@/widgets/send/steps/AmountStep').sendAmountProblem;
let sendMaxAmount: typeof import('@/widgets/send/steps/AmountStep').sendMaxAmount;
let tokenAmountFromUsd: typeof import('@/widgets/send/steps/AmountStep').tokenAmountFromUsd;
let usdAmountFromToken: typeof import('@/widgets/send/steps/AmountStep').usdAmountFromToken;
let shortAddress: typeof import('@/widgets/send/sendEntry').shortAddress;
let QrScanner: typeof import('./QrScanner').QrScanner;
const originalRpcBase = process.env.NEXT_PUBLIC_PAXEER_RPC_URL;
const originalPnsBase = process.env.NEXT_PUBLIC_PNS_API_BASE;
let applyRecipientPaste: typeof import('@/widgets/send/steps/RecipientStep').applyRecipientPaste;
let server: Server;
let origin: string;
let client: QueryClient;
let peer: import('@/wallet/test/injected').TestInjectedProvider;
let target: EventTarget;
let stopAnnouncement: () => void;
let view: Mounted | null;
let core: ShellCore | null;
let flow: SendFlow | null;
let portfolioFailed: boolean;
let nativeOnly: boolean;
let requests: string[];

beforeAll(async () => {
  vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', `0x${'11'.repeat(20)}`);
  vi.stubEnv('NEXT_PUBLIC_PNS_PUBLIC_RESOLVER', `0x${'22'.repeat(20)}`);
  vi.stubEnv('NEXT_PUBLIC_PNS_REVERSE_REGISTRAR', `0x${'33'.repeat(20)}`);
  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', origin);
    requests.push(url.pathname);
    response.setHeader('content-type', 'application/json');
    if (request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const rpcFiles: Record<string, string> = {
        eth_chainId: 'rpc-chain.json',
        eth_gasPrice: 'rpc-gas-price.json',
        eth_maxPriorityFeePerGas: 'rpc-gas-price.json',
        eth_getBlockByNumber: 'rpc-block.json',
        eth_getTransactionCount: 'rpc-nonce.json',
      };
      const answer = (call: { id: number; method: string }) => {
        const file = rpcFiles[call.method];
        if (!file) throw new Error(`Unexpected RPC method ${call.method}`);
        return { jsonrpc: '2.0', id: call.id, ...JSON.parse(fixture(file)) };
      };
      const calls = JSON.parse(body);
      response.end(JSON.stringify(Array.isArray(calls) ? calls.map(answer) : answer(calls)));
      return;
    }
    if (url.pathname.startsWith('/pns/')) {
      if (decodeURIComponent(url.pathname) === `/pns/api/v1/domains/${domain.name}`) {
        response.end(fixture('pns-domain.json'));
      } else {
        response.statusCode = 404;
        response.end(fixture('unavailable.json'));
      }
      return;
    }
    const read = parseWalletReadRequest(url);
    for (const [key, value] of Object.entries(walletReadResponseHeaders(read))) {
      response.setHeader(key, value);
    }
    if (portfolioFailed) {
      response.statusCode = 503;
      response.end(fixture('unavailable.json'));
      return;
    }
    const suffix = url.pathname.match(/^\/api\/v2\/addresses\/0x[0-9a-fA-F]{40}(.*)$/)?.[1];
    const file =
      suffix === ''
        ? 'address.json'
        : suffix === '/token-balances'
          ? nativeOnly
            ? 'empty-list.json'
            : 'token-balances.json'
          : suffix === '/counters'
            ? 'counters.json'
            : null;
    if (!file) {
      response.statusCode = 404;
      response.end(fixture('unavailable.json'));
      return;
    }
    response.end(fixture(file));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The HTTP listener has no port');
  origin = `http://127.0.0.1:${address.port}`;
  process.env.NEXT_PUBLIC_PAXEER_RPC_URL = origin;
  process.env.NEXT_PUBLIC_PNS_API_BASE = `${origin}/pns`;
  ({ PAXEER_CONFIG } = await import('@/lib/constants'));
  ({ addContact, loadContacts } = await import('@/lib/contacts'));
  ({ initBlockscout } = await import('@/lib/data'));
  ({ getMessages } = await import('@/lib/locale/messages'));
  ({ parseWalletReadRequest, walletReadResponseHeaders } =
    await import('@/lib/wallet-read-contract'));
  ({ custodyChoiceRepository, preferencesRepository } =
    await import('@/platform/storage/repositories'));
  ({ LocaleProvider } = await import('@/providers/LocaleProvider'));
  ({ ApprovedWalletProvider } = await import('@/wallet/approval/ApprovalHost'));
  ({ TestInjectedProvider, announceInjected } = await import('@/wallet/test/injected'));
  ({ FrameContext } = await import('@/widgets/shell/context'));
  ({ ShellProvider } = await import('@/widgets/shell/ShellProvider'));
  ({ FrameContent } = await import('@/widgets/shell/ShellFrame'));
  ({ registryConfig } = await import('@/widgets/shell/registerShellRoute'));
  ({ useShellCore } = await import('@/widgets/shell/useShell'));
  ({ useSendFlow } = await import('@/widgets/send/SendFlowProvider'));
  ({ sendAmountProblem, sendMaxAmount, tokenAmountFromUsd, usdAmountFromToken } =
    await import('@/widgets/send/steps/AmountStep'));
  ({ shortAddress } = await import('@/widgets/send/sendEntry'));
  ({ QrScanner } = await import('./QrScanner'));
  ({ applyRecipientPaste } = await import('@/widgets/send/steps/RecipientStep'));
  await import('@/widgets/send/shell-route');
}, 120_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  if (originalRpcBase === undefined) delete process.env.NEXT_PUBLIC_PAXEER_RPC_URL;
  else process.env.NEXT_PUBLIC_PAXEER_RPC_URL = originalRpcBase;
  if (originalPnsBase === undefined) delete process.env.NEXT_PUBLIC_PNS_API_BASE;
  else process.env.NEXT_PUBLIC_PNS_API_BASE = originalPnsBase;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/wallet/');
  document.documentElement.dataset.interface = 'desktop';
  custodyChoiceRepository.write('injected');
  peer = new TestInjectedProvider(PAXEER_CONFIG.chainId);
  peer.authorised = true;
  target = new EventTarget();
  stopAnnouncement = announceInjected(target, peer).stop;
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
  initBlockscout({ baseUrl: origin });
  portfolioFailed = false;
  nativeOnly = false;
  requests = [];
  view = null;
  core = null;
  flow = null;
});

afterEach(async () => {
  await view?.unmount();
  client.clear();
  stopAnnouncement();
  document.documentElement.removeAttribute('data-interface');
  window.history.replaceState(null, '', '/wallet/');
});

function FlowProbe() {
  const current = useSendFlow();
  useLayoutEffect(() => {
    flow = current;
  });
  return null;
}

function SendFrame({
  frame,
  rootId,
  isTop,
}: {
  frame: ShellFrame;
  rootId: string;
  isTop: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const info: FrameInfo = {
    id: frame.id,
    kind: frame.id === rootId ? 'sheet-root' : 'sheet-page',
    sheetId: rootId,
    route: frame.route,
    isTop,
    scrollRef,
  };
  return (
    <FrameContext.Provider value={info}>
      <section
        ref={scrollRef}
        data-test-page={'page' in frame.route ? (frame.route.page ?? 'root') : 'root'}
        hidden={!isTop}
      >
        <FrameContent route={frame.route} presentation="bare" />
        {frame.id === rootId && <FlowProbe />}
      </section>
    </FrameContext.Provider>
  );
}

function Frames() {
  const current = useShellCore();
  useLayoutEffect(() => {
    core = current;
  });
  return current.location.sheets.map((sheet) =>
    sheet.map((frame, index) => (
      <SendFrame
        key={frame.id}
        frame={frame}
        rootId={sheet[0].id}
        isTop={index === sheet.length - 1}
      />
    ))
  );
}

function currentFlow(): SendFlow {
  if (!flow) throw new Error('The send flow is not mounted');
  return flow;
}

async function open(entry: Record<string, string> = {}, waitForAccount = true) {
  const query = new URLSearchParams({ screen: 'send', ...entry });
  window.history.replaceState(null, '', `/wallet/?${query}`);
  view = await mount(
    <LocaleProvider>
      <QueryClientProvider client={client}>
        <ApprovedWalletProvider
          config={{
            chainId: PAXEER_CONFIG.chainId,
            rpcUrl: origin,
            gatewayUrl: origin,
            identityUrl: origin,
            identityKey: 'unused-by-injected-wallet',
            authRedirectUrl: null,
          }}
          identity={null}
          eventTarget={target}
        >
          <ShellProvider interface="desktop" config={registryConfig}>
            <Frames />
          </ShellProvider>
        </ApprovedWalletProvider>
      </QueryClientProvider>
    </LocaleProvider>
  );
  if (waitForAccount) {
    await view.until(() => Boolean(flow?.state.activeAccount), 'connected account');
    if (!portfolioFailed) await view.until(() => currentFlow().resolved, 'resolved entry');
  }
}

function page(): HTMLElement {
  const current = view?.query<HTMLElement>('[data-test-page]:not([hidden])');
  if (!current) throw new Error('No send page is visible');
  return current;
}

function button(name: string, scope: ParentNode = page()): HTMLButtonElement {
  const element = Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(
    (item) => item.getAttribute('aria-label') === name || item.textContent?.trim() === name
  );
  if (!element) throw new Error(`No control named ${name}`);
  return element;
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
}

async function type(selector: string, value: string) {
  const element = page().querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (!element) throw new Error(`No field matches ${selector}`);
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function amount(token = 'pax') {
  await open({ token, to: recipient });
  await view!.until(() => page().dataset.testPage === 'to/amount', 'amount page');
}

async function recipientStep() {
  await open({ token: 'pax' });
  await view!.until(() => page().dataset.testPage === 'to', 'recipient page');
}

async function send_token_plain_open_has_no_checked_row() {
  await open();
  expect(page().querySelectorAll('[role="radio"][aria-checked="true"]')).toHaveLength(0);
  await click(page().querySelector<HTMLElement>('[data-token="pax"] button')!);
  await act(async () => {
    core!.pop();
  });
  await view!.until(() => page().dataset.testPage === 'root');
  expect(page().querySelector('[data-token="pax"] [aria-checked="true"]')).not.toBeNull();
}
test(send_token_plain_open_has_no_checked_row.name, send_token_plain_open_has_no_checked_row);

async function send_token_prefilled_entry_checks_its_token() {
  await open({ token: tokenAddress });
  expect(view!.query(`[data-token="${tokenAddress}"] [aria-checked="true"]`)).not.toBeNull();
  expect(view!.all('[data-send-step="token"] [aria-checked="true"]')).toHaveLength(1);
}
test(send_token_prefilled_entry_checks_its_token.name, send_token_prefilled_entry_checks_its_token);

async function send_entry_waits_for_a_late_account_without_losing_the_recipient() {
  const request = peer.request.bind(peer);
  let releaseAccounts!: () => void;
  const pending = new Promise<void>((resolve) => {
    releaseAccounts = resolve;
  });
  peer.request = async (args) => {
    const answer = await request(args);
    if (args.method === 'eth_accounts') await pending;
    return answer;
  };

  await open({ token: 'pax', to: recipient, amount: '1' }, false);
  await view!.until(() => peer.calls.some(({ method }) => method === 'eth_accounts'), 'reconnect');
  const before = currentFlow();
  expect(before.state.activeAccount).toBeNull();
  await act(async () => releaseAccounts());
  await view!.until(() => Boolean(currentFlow().state.activeAccount), 'late account');
  await view!.until(() => currentFlow().resolved, 'resolved late entry');
  expect(currentFlow().state.form.to).toBe(recipient);
  expect(currentFlow().state.form.amount).toBe('1');
  expect(before.resolved).toBe(false);
  expect(before.state.form.to).toBe('');
  await view!.until(() => currentFlow().state.selectedToken !== null, 'loaded token');
  expect(currentFlow().state.selectedToken?.symbol).toBe('PAX');
}
test(
  send_entry_waits_for_a_late_account_without_losing_the_recipient.name,
  send_entry_waits_for_a_late_account_without_losing_the_recipient
);

async function send_entry_without_an_account_stays_on_the_token_step() {
  peer.authorised = false;
  await open({ token: 'pax' }, false);
  await view!.until(() => currentFlow().state.activeAccount === null, 'no account');
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(currentFlow().resolved).toBe(false);
  expect(page().dataset.testPage).toBe('root');
}
test(
  send_entry_without_an_account_stays_on_the_token_step.name,
  send_entry_without_an_account_stays_on_the_token_step
);

async function send_token_failed_balances_show_native_row_warning_and_retry() {
  portfolioFailed = true;
  await open({ token: 'pax' });
  // A known native token opens the recipient immediately, even while balances load.
  await view!.until(() => page().dataset.testPage === 'to');
  await act(async () => {
    core!.pop();
  });
  await view!.until(() => page().dataset.testPage === 'root');
  await view!.until(() => Boolean(page().querySelector('[data-ui="notice"][data-tone="warning"]')));
  expect(page().querySelector('[data-token="pax"]')).not.toBeNull();
  expect(page().querySelector('[aria-busy="true"]')).toBeNull();
  expect(page().textContent).toContain('Balances could not be loaded');
  const before = requests.length;
  portfolioFailed = false;
  await click(button('Try again'));
  await view!.until(() => currentFlow().state.selectedToken !== null, 'balances after retry');
  expect(currentFlow().resolved).toBe(true);
  expect(requests.length).toBeGreaterThan(before);
  expect(currentFlow().state.selectedToken?.symbol).toBe('PAX');
  expect(view!.query('[data-send-step="token"]')!.textContent).not.toContain(
    'Balances could not be loaded'
  );
}
test(
  send_token_failed_balances_show_native_row_warning_and_retry.name,
  send_token_failed_balances_show_native_row_warning_and_retry
);

async function send_contact_entry_names_the_recipient_on_the_token_step() {
  addContact('Surface holder', recipient);
  await open({ to: recipient });
  expect(page().dataset.testPage).toBe('root');
  expect(page().querySelector('[data-send-recipient]')?.textContent).toBe(
    'Sending to Surface holder'
  );
}
test(
  send_contact_entry_names_the_recipient_on_the_token_step.name,
  send_contact_entry_names_the_recipient_on_the_token_step
);

async function send_contact_with_one_token_opens_the_amount_step() {
  nativeOnly = true;
  addContact('Surface holder', recipient);
  await open({ to: recipient });
  await view!.until(() => page().dataset.testPage === 'to/amount');
  expect(currentFlow().state.form.to).toBe(recipient);
  expect(currentFlow().state.selectedToken?.symbol).toBe('PAX');
}
test(
  send_contact_with_one_token_opens_the_amount_step.name,
  send_contact_with_one_token_opens_the_amount_step
);

async function send_recipient_name_hit_keeps_the_name_and_uses_the_resolved_address() {
  await recipientStep();
  await type('#send-recipient', domain.name);
  expect(button('Next').disabled).toBe(true);
  await view!.until(() => page().textContent?.includes(`Sending to ${domain.name}`) === true);
  expect(page().querySelector<HTMLTextAreaElement>('#send-recipient')?.value).toBe(domain.name);
  expect(page().textContent).toContain(shortAddress(recipient));
  expect(button('Next').disabled).toBe(false);
  await click(button('Next'));
  expect(page().dataset.testPage).toBe('to/amount');
  expect(currentFlow().state.form.to).toBe(recipient);
  expect(currentFlow().recipientLabel).toBe(domain.name);
  expect(requests.filter((path) => path.startsWith('/pns/'))).toEqual([
    `/pns/api/v1/domains/${domain.name}`,
  ]);
}
test(
  send_recipient_name_hit_keeps_the_name_and_uses_the_resolved_address.name,
  send_recipient_name_hit_keeps_the_name_and_uses_the_resolved_address
);

async function send_recipient_name_miss_disables_next_and_explains_the_name() {
  await recipientStep();
  await type('#send-recipient', 'missing.pax');
  await view!.until(() => page().textContent?.includes('No address found for this name') === true);
  expect(button('Next').disabled).toBe(true);
  expect(page().textContent).not.toContain('Enter a valid recipient address');
}
test(
  send_recipient_name_miss_disables_next_and_explains_the_name.name,
  send_recipient_name_miss_disables_next_and_explains_the_name
);

async function send_recipient_name_lookup_uses_the_latest_input_after_the_pause() {
  await recipientStep();
  await type('#send-recipient', 'missing.pax');
  await type('#send-recipient', domain.name);
  await view!.until(() => button('Next').disabled === false);
  expect(requests.filter((path) => path.startsWith('/pns/'))).toEqual([
    `/pns/api/v1/domains/${domain.name}`,
  ]);
  await type('#send-recipient', recipient);
  expect(page().querySelector<HTMLTextAreaElement>('#send-recipient')?.value).toBe(recipient);
  expect(currentFlow().recipientLabel).toBe('');
}
test(
  send_recipient_name_lookup_uses_the_latest_input_after_the_pause.name,
  send_recipient_name_lookup_uses_the_latest_input_after_the_pause
);

async function send_recipient_invalid_paste_shows_the_field_error_immediately() {
  await recipientStep();
  let accepted = true;
  await act(async () => {
    accepted = applyRecipientPaste(
      ' 0x1234 ',
      currentFlow(),
      loadContacts(),
      getMessages('en').send.invalidRecipient
    );
  });
  expect(accepted).toBe(false);
  expect(page().querySelector<HTMLTextAreaElement>('#send-recipient')?.value).toBe('0x1234');
  expect(page().querySelector('#send-recipient')?.getAttribute('aria-invalid')).toBe('true');
  expect(page().querySelector('#send-recipient-description')?.textContent).toBe(
    getMessages('en').send.invalidRecipient
  );
}
test(
  send_recipient_invalid_paste_shows_the_field_error_immediately.name,
  send_recipient_invalid_paste_shows_the_field_error_immediately
);

async function send_recipient_pasted_contact_shows_its_name_and_short_address() {
  addContact('Surface holder', recipient);
  await recipientStep();
  let accepted = false;
  await act(async () => {
    accepted = applyRecipientPaste(
      ` ${recipient}\n`,
      currentFlow(),
      loadContacts(),
      getMessages('en').send.invalidRecipient
    );
  });
  expect(accepted).toBe(true);
  expect(page().querySelector('#send-recipient-description')?.textContent).toBe(
    `Sending to Surface holder · ${shortAddress(recipient)}`
  );
  expect(button('Next').disabled).toBe(false);
  await click(button('Next'));
  expect(currentFlow().recipientLabel).toBe('Surface holder');
}
test(
  send_recipient_pasted_contact_shows_its_name_and_short_address.name,
  send_recipient_pasted_contact_shows_its_name_and_short_address
);

async function send_recipient_current_account_warns_and_allows_next() {
  await recipientStep();
  await type('#send-recipient', peer.wallet.address);
  expect(page().querySelector('#send-recipient-self')?.textContent).toBe(
    'This is your current account'
  );
  expect(page().querySelector('#send-recipient')?.getAttribute('aria-describedby')).toContain(
    'send-recipient-self'
  );
  expect(button('Next').disabled).toBe(false);
  await click(button('Next'));
  expect(page().dataset.testPage).toBe('to/amount');
}
test(
  send_recipient_current_account_warns_and_allows_next.name,
  send_recipient_current_account_warns_and_allows_next
);

async function send_recipient_edit_clears_the_visible_scan_error() {
  await recipientStep();
  await act(async () => {
    currentFlow().scan('not-a-payment-request');
  });
  expect(currentFlow().state.scanError).not.toBe('');
  expect(page().querySelector('#send-recipient')?.getAttribute('aria-invalid')).toBe('true');
  await type('#send-recipient', recipient);
  expect(page().querySelector('#send-recipient')?.getAttribute('aria-invalid')).toBe('false');
  expect(page().querySelector('#send-recipient-description')).toBeNull();
  await click(button('Next'));
  expect(page().dataset.testPage).toBe('to/amount');
}
test(
  send_recipient_edit_clears_the_visible_scan_error.name,
  send_recipient_edit_clears_the_visible_scan_error
);

async function send_amount_invalid_values_block_review_with_typed_labels() {
  await amount(tokenAddress);
  const token = currentFlow().state.selectedToken!;
  const cases = [
    { value: '', code: 'empty', label: 'Enter an amount' },
    { value: '0', code: 'zero', label: 'Enter an amount greater than zero' },
    { value: '1.1234567', code: 'decimals', label: 'Too many decimals (max 6)' },
    {
      value: ethers.formatUnits(BigInt(token.balanceRaw) + 1n, token.decimals),
      code: 'insufficient',
      label: `Insufficient ${token.symbol}`,
    },
    { value: '-1', code: 'invalid', label: 'Enter a valid amount' },
    { value: 'not-a-number', code: 'invalid', label: 'Enter a valid amount' },
  ];
  for (const entry of cases) {
    await type('#send-amount', entry.value);
    expect(sendAmountProblem(entry.value, token)).toBe(entry.code);
    expect(button(entry.label).disabled).toBe(true);
    await act(async () => {
      page()
        .querySelector('#send-amount')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(page().dataset.testPage).toBe('to/amount');
  }
  await type('#send-amount', '1.25');
  expect(button('Review').disabled).toBe(false);
}
test(
  send_amount_invalid_values_block_review_with_typed_labels.name,
  send_amount_invalid_values_block_review_with_typed_labels
);

async function send_amount_missing_token_blocks_review() {
  await amount();
  await act(async () => {
    peer.emit('accountsChanged', []);
  });
  await view!.until(() => currentFlow().state.selectedToken === null);
  expect(sendAmountProblem('1', null)).toBe('noToken');
  expect(button('Choose a token').disabled).toBe(true);
}
test(send_amount_missing_token_blocks_review.name, send_amount_missing_token_blocks_review);

async function send_amount_validation_labels_follow_the_locale() {
  preferencesRepository.update((value) => ({ ...value, language: 'es' }));
  await amount(tokenAddress);
  await type('#send-amount', '1.1234567');
  expect(button('Demasiados decimales (máx. 6)').disabled).toBe(true);
  await type('#send-amount', '0');
  expect(button('Introduce un importe mayor que cero').disabled).toBe(true);
}
test(
  send_amount_validation_labels_follow_the_locale.name,
  send_amount_validation_labels_follow_the_locale
);

async function nativeAmountWithBalance() {
  await amount();
  await view!.until(() => currentFlow().state.selectedToken !== null, 'loaded native balance');
  expect(currentFlow().state.selectedToken?.symbol).toBe('PAX');
  expect(currentFlow().state.selectedToken?.address).toBeUndefined();
}

async function send_amount_max_reserves_the_previewed_fee() {
  await nativeAmountWithBalance();
  await type('#send-amount', '1');
  await view!.until(() =>
    Boolean(currentFlow().feePreview && currentFlow().feePreview !== 'unavailable')
  );
  const preview = currentFlow().feePreview;
  if (!preview || preview === 'unavailable') throw new Error('No fee preview');
  const token = currentFlow().state.selectedToken!;
  await click(button('Max'));
  expect(currentFlow().state.form.amount).toBe(sendMaxAmount(token, preview.feeWei));
  expect(BigInt(preview.feeWei)).toBeGreaterThan(0n);
  expect(ethers.parseEther(currentFlow().state.form.amount) + BigInt(preview.feeWei)).toBe(
    BigInt(token.balanceRaw)
  );
  expect(page().textContent).toContain('Network fee kept back');
  expect(button('Review').disabled).toBe(false);
}
test(send_amount_max_reserves_the_previewed_fee.name, send_amount_max_reserves_the_previewed_fee);

async function send_amount_max_reads_the_native_gas_fee_before_a_preview_exists() {
  await nativeAmountWithBalance();
  expect(currentFlow().feePreview).toBeNull();
  await click(button('Max'));
  await view!.until(() => Boolean(page().querySelector('[data-fee-reserved]')));
  const token = currentFlow().state.selectedToken!;
  expect(ethers.parseEther(currentFlow().state.form.amount)).toBe(
    BigInt(token.balanceRaw) - 210_000n * 102_000_000_000n
  );
  expect(requests.filter((path) => path === '/').length).toBeGreaterThan(0);
}
test(
  send_amount_max_reads_the_native_gas_fee_before_a_preview_exists.name,
  send_amount_max_reads_the_native_gas_fee_before_a_preview_exists
);

async function send_amount_fee_shortfall_disables_review() {
  await nativeAmountWithBalance();
  const token = currentFlow().state.selectedToken!;
  await type('#send-amount', ethers.formatEther(token.balanceRaw));
  await view!.until(() => currentFlow().shortfall !== null);
  expect(button('Not enough PAX for the fee').disabled).toBe(true);
  expect(sendAmountProblem(currentFlow().state.form.amount, token)).toBeNull();
}
test(send_amount_fee_shortfall_disables_review.name, send_amount_fee_shortfall_disables_review);

async function send_amount_fiat_entry_preserves_value_and_rounds_to_token_precision() {
  await amount(tokenAddress);
  await type('#send-amount', '2');
  await click(button('Switch between token and USD'));
  expect(page().querySelector<HTMLInputElement>('#send-amount')?.value).toBe('2.5');
  await type('#send-amount', '10');
  expect(currentFlow().state.form.amount).toBe('8.0');
  expect(page().textContent).toContain('≈ 8.0 TESTLONG');
  await click(button('Switch between token and USD'));
  expect(page().querySelector<HTMLInputElement>('#send-amount')?.value).toBe('8.0');
  expect(tokenAmountFromUsd('10', '3', 6)).toBe('3.333333');
  expect(tokenAmountFromUsd('10', '3', 0)).toBe('3');
  expect(usdAmountFromToken('9007199254740993.123456', '1.25')).toBe('11258999068426241.40432');
  expect(tokenAmountFromUsd('1', '0', 6)).toBeNull();
  expect(tokenAmountFromUsd('invalid', '2', 6)).toBeNull();
}
test(
  send_amount_fiat_entry_preserves_value_and_rounds_to_token_precision.name,
  send_amount_fiat_entry_preserves_value_and_rounds_to_token_precision
);

async function send_amount_invalid_fiat_text_cannot_reuse_the_previous_amount() {
  await nativeAmountWithBalance();
  await type('#send-amount', '1');
  await click(button('Switch between token and USD'));
  expect(currentFlow().state.form.amount).toBe('1');
  expect(button('Review').disabled).toBe(false);
  await type('#send-amount', 'invalid');
  expect(page().querySelector<HTMLInputElement>('#send-amount')?.value).toBe('invalid');
  expect(currentFlow().state.form.amount).toBe('');
  expect(button('Enter a valid amount').disabled).toBe(true);
}
test(
  send_amount_invalid_fiat_text_cannot_reuse_the_previous_amount.name,
  send_amount_invalid_fiat_text_cannot_reuse_the_previous_amount
);

async function send_scanner_camera_failure_uses_product_wording() {
  let closed = false;
  view = await mount(
    <LocaleProvider>
      <QrScanner
        open
        presentation="desktop"
        onClose={() => {
          closed = true;
        }}
        onScan={() => {
          throw new Error('No image has been scanned');
        }}
      />
    </LocaleProvider>
  );
  await view.until(() => document.querySelector('[data-scanner] [data-ui="notice"]') !== null);
  const notice = document.querySelector('[data-scanner] [data-ui="notice"]')!;
  expect(notice.textContent).not.toMatch(/TypeError|mediaDevices|undefined|NotAllowedError/);
  expect(notice.getAttribute('data-tone')).toBe('error');
  expect(document.querySelector('[data-scanner="desktop"]')).not.toBeNull();
  await click(button('Close', document));
  expect(closed).toBe(true);
}
test(
  send_scanner_camera_failure_uses_product_wording.name,
  send_scanner_camera_failure_uses_product_wording
);
