// @vitest-environment jsdom
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, useLayoutEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import { mount, type Mounted } from '@/account/test/render';
import type { FrameInfo, ShellCore } from '@/widgets/shell/context';
import type { ShellFrame } from '@/widgets/shell/navigator';
import { useToast } from '@/components/ui/use-toast';
import { ThemeProvider } from '@/theme/ThemeProvider';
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
let useWalletQrReader: typeof import('./QrScanner').useWalletQrReader;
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
let portfolioReady: Promise<void> = Promise.resolve();
let releasePortfolio: (() => void) | null = null;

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
    await portfolioReady;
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
  const settingsRoute = import('@/widgets/settings/shell-route');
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
  ({ useWalletQrReader } = await import('./QrScanner'));
  ({ applyRecipientPaste } = await import('@/widgets/send/steps/RecipientStep'));
  await import('@/widgets/send/shell-route');
  await settingsRoute;
});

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
  portfolioReady = Promise.resolve();
  releasePortfolio = null;
  view = null;
  core = null;
  flow = null;
});

afterEach(async () => {
  releasePortfolio?.();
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

async function open(entry: Record<string, string> = {}, waitForTokens = true) {
  const query = new URLSearchParams({ screen: 'send', ...entry });
  window.history.replaceState(null, '', `/wallet/?${query}`);
  view = await mount(
    <ThemeProvider>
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
    </ThemeProvider>
  );
  await view.until(() => Boolean(flow?.state.activeAccount), 'connected account');
  if (waitForTokens && !portfolioFailed)
    await view.until(() => currentFlow().resolved, 'resolved entry');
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

async function send_amount_input_describes_errors_and_converted_value() {
  await amount(tokenAddress);
  await type('#send-amount', '1');
  const input = page().querySelector<HTMLInputElement>('#send-amount')!;
  expect(input.getAttribute('enterkeyhint')).toBe('done');
  expect(input.getAttribute('aria-describedby')).toContain('send-amount-converted');
  expect(page().querySelector('#send-amount-converted')?.textContent).toBe('≈ $1.25');
  await type('#send-amount', '0');
  expect(input.getAttribute('aria-invalid')).toBe('true');
  const descriptions = input.getAttribute('aria-describedby')!.split(' ');
  expect(
    descriptions.some(
      (id) => document.getElementById(id)?.textContent === 'Enter an amount greater than zero'
    )
  ).toBe(true);
}
test(
  send_amount_input_describes_errors_and_converted_value.name,
  send_amount_input_describes_errors_and_converted_value
);

async function send_amount_shakes_once_per_balance_crossing() {
  await amount(tokenAddress);
  const token = currentFlow().state.selectedToken!;
  const excess = ethers.formatUnits(BigInt(token.balanceRaw) + 1n, token.decimals);
  const cell = page().querySelector<HTMLElement>('[data-send-amount-cell]')!;
  expect(cell.className).not.toContain('animate-shake');
  await type('#send-amount', excess);
  expect(cell.className).toContain('motion-safe:animate-shake');
  await act(async () => {
    cell.dispatchEvent(new Event('animationend', { bubbles: true }));
  });
  expect(cell.className).not.toContain('animate-shake');
  await type('#send-amount', ethers.formatUnits(BigInt(token.balanceRaw) + 2n, token.decimals));
  expect(cell.className).not.toContain('animate-shake');
  await type('#send-amount', '1');
  await type('#send-amount', excess);
  expect(cell.className).toContain('motion-safe:animate-shake');
}
test(
  send_amount_shakes_once_per_balance_crossing.name,
  send_amount_shakes_once_per_balance_crossing
);

async function send_amount_portion_blurs_the_input() {
  await amount(tokenAddress);
  const input = page().querySelector<HTMLInputElement>('#send-amount')!;
  for (const name of ['25%', '50%', '75%', 'Max']) {
    input.focus();
    expect(document.activeElement).toBe(input);
    await click(button(name));
    expect(document.activeElement).not.toBe(input);
    expect(Number(currentFlow().state.form.amount)).toBeGreaterThan(0);
  }
}
test(send_amount_portion_blurs_the_input.name, send_amount_portion_blurs_the_input);

async function send_amount_recipient_control_returns_to_the_recipient() {
  await amount();
  const edit = button('Change recipient');
  expect(edit.querySelector('svg')).not.toBeNull();
  await click(edit);
  await view!.until(
    () => page().dataset.testPage === 'to',
    'recipient page after history navigation'
  );
  expect(page().dataset.testPage).toBe('to');
  expect(page().querySelector<HTMLTextAreaElement>('#send-recipient')?.value).toBe(recipient);
}
test(
  send_amount_recipient_control_returns_to_the_recipient.name,
  send_amount_recipient_control_returns_to_the_recipient
);

async function send_recipient_clear_returns_focus_to_the_field() {
  await recipientStep();
  await type('#send-recipient', recipient);
  button('Clear').focus();
  await click(button('Clear'));
  const input = page().querySelector<HTMLTextAreaElement>('#send-recipient')!;
  expect(input.value).toBe('');
  expect(document.activeElement).toBe(input);
}
test(
  send_recipient_clear_returns_focus_to_the_field.name,
  send_recipient_clear_returns_focus_to_the_field
);

async function send_recipient_typed_contact_shows_the_helper() {
  addContact('Surface holder', recipient);
  await recipientStep();
  await type('#send-recipient', recipient);
  expect(page().querySelector('#send-recipient-description')?.textContent).toBe(
    `Sending to Surface holder · ${shortAddress(recipient)}`
  );
  expect(page().textContent).not.toContain('Sending to:');
}
test(
  send_recipient_typed_contact_shows_the_helper.name,
  send_recipient_typed_contact_shows_the_helper
);

async function send_steps_use_the_selected_language() {
  preferencesRepository.update((value) => ({ ...value, language: 'es' }));
  addContact('Surface holder', recipient);
  await open();
  const small = page().querySelector('[data-token="0x000000000000000000000000000000000000000b"]')!;
  expect(small.textContent).toContain('<0,01');
  expect(small.textContent).not.toContain('$0.01');
  expect(page().textContent).not.toContain('No tokens to send');
  await click(page().querySelector<HTMLElement>('[data-token="pax"] button')!);
  await type('#send-recipient', recipient);
  expect(page().querySelector('#send-recipient-description')?.textContent).toBe(
    `Enviando a Surface holder · ${shortAddress(recipient)}`
  );
  expect(page().textContent).not.toContain('Sending to');
  await click(button(getMessages('es').send.next));
  await type('#send-amount', '0');
  expect(page().textContent).toContain('Introduce un importe mayor que cero');
  expect(page().textContent).not.toContain('Enter an amount');
  expect(page().textContent).not.toContain('Network fee');
}
test(send_steps_use_the_selected_language.name, send_steps_use_the_selected_language);

function ScannerReader({ code }: { code: string }) {
  const [open, setOpen] = useState(true);
  const [value, setValue] = useState('');
  const read = useWalletQrReader(setValue, () => setOpen(false));
  const { toasts } = useToast();
  return (
    <>
      <output data-camera-open={open}>{value}</output>
      <button onClick={() => read(code)}>Read code</button>
      {toasts.map((entry) => (
        <output
          key={entry.id}
          data-toast-tone={entry.variant}
          data-toast-action={Boolean(entry.action || entry.actionButton)}
        >
          {entry.title}
        </output>
      ))}
    </>
  );
}

async function send_scanner_foreign_code_keeps_the_reader_open_with_a_warning() {
  view = await mount(
    <LocaleProvider>
      <ScannerReader code="https://example.test" />
    </LocaleProvider>
  );
  await view.click('button');
  expect(view.query('[data-camera-open="true"]')?.textContent).toBe('');
  expect(view.query('[data-toast-tone="warning"]')?.textContent).toBe(
    'This code is not a wallet address'
  );
  expect(view.query('[data-toast-tone="warning"]')?.getAttribute('data-toast-action')).toBe(
    'false'
  );
}
test(
  send_scanner_foreign_code_keeps_the_reader_open_with_a_warning.name,
  send_scanner_foreign_code_keeps_the_reader_open_with_a_warning
);

async function send_scanner_valid_payment_reads_the_address_and_closes() {
  const code = `ethereum:${recipient}@125?value=1000000000000000000`;
  view = await mount(
    <LocaleProvider>
      <ScannerReader code={code} />
    </LocaleProvider>
  );
  await view.click('button');
  expect(view.query('[data-camera-open="false"]')?.textContent).toBe(code);
}
test(
  send_scanner_valid_payment_reads_the_address_and_closes.name,
  send_scanner_valid_payment_reads_the_address_and_closes
);

async function send_scanner_warning_uses_the_selected_language() {
  preferencesRepository.update((value) => ({ ...value, language: 'es' }));
  view = await mount(
    <LocaleProvider>
      <ScannerReader code="0x1234" />
    </LocaleProvider>
  );
  await view.click('button');
  expect(view.query('[data-camera-open="true"]')).not.toBeNull();
  expect(view.query('[data-toast-tone="warning"]')?.textContent).toBe(
    'Este código no es una dirección de monedero'
  );
}
test(
  send_scanner_warning_uses_the_selected_language.name,
  send_scanner_warning_uses_the_selected_language
);

async function send_token_chain_mismatch_offers_network_settings_as_an_error() {
  await open({ chain: '1' });
  const notice = page().querySelector('[data-ui="notice"][data-tone="error"]');
  expect(notice).not.toBeNull();
  expect(button('Switch network', notice!)).not.toBeNull();
  await click(button('Switch network', notice!));
  await view!.until(
    () => core!.location.sheets.at(-1)?.at(-1)?.route.name === 'settings',
    'network settings after shell navigation'
  );
  expect(core!.location.sheets.at(-1)?.at(-1)?.route).toEqual({
    name: 'settings',
    page: 'network',
  });
}
test(
  send_token_chain_mismatch_offers_network_settings_as_an_error.name,
  send_token_chain_mismatch_offers_network_settings_as_an_error
);

async function send_token_loading_rows_match_the_loaded_rows() {
  portfolioReady = new Promise<void>((resolve) => {
    releasePortfolio = resolve;
  });
  await open({}, false);
  await view!.until(() => page().querySelector('[aria-busy="true"]') !== null);
  const skeletons = page().querySelectorAll('[data-ui="row-skeleton"]');
  expect(skeletons).toHaveLength(4);
  for (const skeleton of skeletons) {
    expect(skeleton.className).toContain('min-h-row-tall');
    expect(skeleton.querySelector('.size-icon-40')).not.toBeNull();
  }
  await act(async () => {
    releasePortfolio!();
  });
  await view!.until(() => currentFlow().resolved);
  expect(page().querySelector('[aria-busy="true"]')).toBeNull();
  expect(page().querySelector('[data-token="pax"] button')?.className).toContain('min-h-row-tall');
}
test(
  send_token_loading_rows_match_the_loaded_rows.name,
  send_token_loading_rows_match_the_loaded_rows
);
