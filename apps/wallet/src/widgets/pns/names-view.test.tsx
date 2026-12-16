// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { act, useEffect, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ethers } from 'ethers';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { OPEN_CONFIG } from '@/widgets/shell/navigator';
import { useShellCore } from '@/widgets/shell/useShell';
import type { ShellCore } from '@/widgets/shell/context';
import { DesktopOverlayLayers } from '@/widgets/shell/desktop/DesktopOverlayHost';
import { DesktopPageRegion } from '@/widgets/shell/desktop/DesktopPageRegion';
import { useDesktopScene } from '@/widgets/shell/desktop/useDesktopScene';
import {
  registerShellRoute,
  registryConfig,
  resetShellRoutes,
} from '@/widgets/shell/registerShellRoute';
import { NamesMain } from './NamesMain';
import { NameDetailPage } from './NameDetail';
import { NamesProgressPage } from './NamesProgress';
import { RenewSheet, TransferSheet, WebsiteSheet } from './NamesSheets';
import { useNamesOverlay } from './NamesParts';
import { PnsController } from './pnsRegistration';
import { publishNames, useNamesControllerState, type NamesController } from './namesController';
import { controllerAbi, resolverAbi, erc721Abi } from '@/lib/pns';
import { NAMES_WORDING as W } from './wording';
import { nameActionError, registrationError } from './outcomes';

const http = await vi.hoisted(async () => {
  const { createServer } = await import('node:http');
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('HTTP listener unavailable');
  const origin = `http://127.0.0.1:${address.port}`;
  const originalRpc = process.env.NEXT_PUBLIC_PAXEER_RPC_URL;
  process.env.NEXT_PUBLIC_PAXEER_RPC_URL = origin;
  return { server, origin, originalRpc };
});
import { REGISTRATION_DURATION_1Y } from '@/lib/pns';
import { DURATIONS, labelOf, nameInitials, sanitizeQuery, WEBSITE_DIGEST } from './namesController';
import { cut } from './NamesParts';
import { handPnsQuery, takePnsQuery } from './handoff';

const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');

test('the search field keeps lowercase letters, digits and hyphens only', () => {
  expect(sanitizeQuery('Ab_c-1 .PAX')).toBe('abc-1pax');
  expect(labelOf('alice.pax')).toBe('alice');
  expect(nameInitials('my-name.pax')).toBe('MY');
});

test('durations are the four registration periods', () => {
  expect(DURATIONS.map((d) => d.label)).toEqual(['1 year', '2 years', '3 years', '5 years']);
  expect(DURATIONS.map((d) => d.seconds / REGISTRATION_DURATION_1Y)).toEqual([1, 2, 3, 5]);
});

test('the website digest is 0x and 64 hexadecimal characters', () => {
  expect(WEBSITE_DIGEST.test(`0x${'a'.repeat(64)}`)).toBe(true);
  expect(WEBSITE_DIGEST.test(`0x${'a'.repeat(63)}`)).toBe(false);
  expect(WEBSITE_DIGEST.test(`${'a'.repeat(66)}`)).toBe(false);
});

test('short forms keep the head and the tail', () => {
  const address = `0x${'1234567890'.repeat(4)}`;
  expect(cut(address, 8, 6)).toBe('0x123456...567890');
  expect(cut('0xabc', 8, 6)).toBe('0xabc');
});

test('the hand-over into the flow is read once', () => {
  handPnsQuery('alice', true);
  expect(takePnsQuery()).toEqual({ query: 'alice', focus: true });
  expect(takePnsQuery()).toBeNull();
});

test('every name transaction takes its signer from the one adapter', () => {
  const adapter = read('approval-adapter.ts');
  expect(adapter).toContain('signNameBuild(boundary, build)');
  expect(adapter).toContain('nameReviews(build)');
  expect(adapter).toContain('useWalletActions().getSigner');
  const views = readdirSync(__dirname).filter(
    (file) => /\.tsx?$/.test(file) && !file.includes('.test.') && file !== 'approval-adapter.ts'
  );
  for (const file of views) {
    const source = read(file);
    expect(source, file).not.toContain('useWalletActions');
    expect(source, file).not.toContain('ConfirmDrawer');
  }
  const controller = read('namesController.ts');
  expect(controller).toContain('const getSigner = useNameSigner();');
  for (const call of [
    'buildSetPrimaryName(provider',
    'buildRenewName(provider',
    'buildTransferName(provider',
    'buildSetWebsite(provider',
  ]) {
    expect(controller).toContain(call);
  }
});

test('the flow registers its pages and the owner label stays', () => {
  const route = read('shell-route.tsx');
  expect(route).toContain("pages: { register: NamesProgressPage, 'name/:label': NameDetailPage }");
  expect(read('NameDetail.tsx')).toContain("label: 'Owner'");
  expect(read('NamesProgress.tsx')).toContain("label: 'Owner'");
  for (const overlay of ['pns-confirm', 'pns-renew', 'pns-website', 'pns-transfer']) {
    expect(read('NamesMain.tsx') + read('NameDetail.tsx') + read('NamesProgress.tsx')).toContain(
      `'${overlay}'`
    );
  }
});

test('register and renew show their cost before anything is signed', () => {
  const sheets = read('NamesSheets.tsx');
  expect(sheets).toContain("label: 'Registration cost'");
  expect(sheets).toContain("label: 'Cost'");
  expect(sheets).toContain("prepare('renew', label)");
  expect(sheets).toContain('build?.facts.price');
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const owner = '0x0000000000000000000000000000000000000001';
const other = '0x0000000000000000000000000000000000000002';
const contracts = { controller: `0x${'11'.repeat(20)}`, publicResolver: `0x${'22'.repeat(20)}` };
const contractInterface = new ethers.Interface([
  ...controllerAbi,
  ...resolverAbi,
  ...erc721Abi,
  'function maxCommitmentAge() view returns (uint256)',
]);
const domain = JSON.parse(
  readFileSync(
    join(__dirname, '../../../../../tools/ui-check/surfaces/wallet/pns-domain.json'),
    'utf8'
  )
);
domain.tokens = [{ id: '42', contract_hash: `0x${'66'.repeat(20)}`, type: 'NATIVE_DOMAIN_TOKEN' }];
const ownedAnswer = JSON.parse(
  readFileSync(
    join(__dirname, '../../../../../tools/ui-check/surfaces/wallet/pns-owned.json'),
    'utf8'
  )
);
let ownedStatus = 200;
let detailStatus = 200;
let accountRefusal: 'cancel' | 'failure' = 'failure';
let releasePrice: (() => void) | null = null;
let waitPrice: Promise<void> | null = null;
let priceFails = false;
let websiteFails = true;
let ownedRequests = 0;
let detailRequests = 0;
let websiteRequests = 0;
let provider: ethers.JsonRpcProvider;
let client: PnsController;
let root: Root | null = null;
let container: HTMLDivElement;
let names: NamesController;
let shellCore: ShellCore;
const ownedRenders: { domains: number; primary: string | undefined; loading: boolean }[] = [];
type Mode = 'main' | 'detail' | 'renew' | 'website' | 'transfer' | 'progress';

beforeAll(() => {
  http.server.on('request', async (request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.method !== 'POST') {
      const path = new URL(request.url!, http.origin).pathname;
      if (path.endsWith('/addresses:lookup')) {
        ownedRequests++;
        response.writeHead(ownedStatus);
        response.end(JSON.stringify(ownedAnswer));
      } else if (path.includes('/domains/')) {
        detailRequests++;
        response.writeHead(detailStatus);
        response.end(JSON.stringify(domain));
      } else {
        response.end(JSON.stringify({ domain: ownedStatus === 200 ? domain : null }));
      }
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    async function rpcAnswer(body: { id: number; method: string; params: { data: string }[] }) {
      const answer: {
        jsonrpc: string;
        id: number;
        result?: unknown;
        error?: { code: number; message: string };
      } = { jsonrpc: '2.0', id: body.id };
      if (body.method === 'eth_chainId') answer.result = '0x7d';
      else if (body.method === 'eth_getTransactionCount') answer.result = '0x0';
      else if (body.method === 'eth_accounts')
        answer.error = {
          code: accountRefusal === 'cancel' ? 4001 : -32000,
          message: 'Request declined',
        };
      else if (body.method === 'eth_call') {
        const call = contractInterface.parseTransaction(body.params[0]);
        if (call?.name === 'ownerOf')
          answer.result = contractInterface.encodeFunctionResult('ownerOf', [owner]);
        else if (call?.name === 'minCommitmentAge')
          answer.result = contractInterface.encodeFunctionResult('minCommitmentAge', [60n]);
        else if (call?.name === 'maxCommitmentAge')
          answer.result = contractInterface.encodeFunctionResult('maxCommitmentAge', [86400n]);
        else if (call?.name === 'makeCommitment')
          answer.result = contractInterface.encodeFunctionResult('makeCommitment', [
            ethers.id('commitment'),
          ]);
        else if (call?.name === 'available')
          answer.result = contractInterface.encodeFunctionResult('available', [true]);
        else if (call?.name === 'rentPrice') {
          await waitPrice;
          if (priceFails) answer.error = { code: -32000, message: 'Price unavailable' };
          else
            answer.result = contractInterface.encodeFunctionResult('rentPrice', [10n ** 18n, 0n]);
        } else if (call?.name === 'contenthash') {
          websiteRequests++;
          if (websiteFails) answer.error = { code: -32000, message: 'Record unavailable' };
          else
            answer.result = contractInterface.encodeFunctionResult('contenthash', [
              `0x70617831${'ab'.repeat(32)}`,
            ]);
        } else answer.error = { code: -32601, message: 'Method not found' };
      } else answer.error = { code: -32601, message: 'Method not found' };
      return answer;
    }
    const answer = Array.isArray(body)
      ? await Promise.all(body.map(rpcAnswer))
      : await rpcAnswer(body);
    response.end(JSON.stringify(answer));
  });
  provider = new ethers.JsonRpcProvider(http.origin, 125, {
    staticNetwork: true,
    batchMaxCount: 1,
    cacheTimeout: -1,
  });
  client = new PnsController(provider, contracts);
});

afterAll(async () => {
  provider.destroy();
  http.server.closeAllConnections();
  await new Promise<void>((resolve) => http.server.close(() => resolve()));
  if (http.originalRpc === undefined) delete process.env.NEXT_PUBLIC_PAXEER_RPC_URL;
  else process.env.NEXT_PUBLIC_PAXEER_RPC_URL = http.originalRpc;
});

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_PNS_API_BASE', http.origin);
  vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', contracts.controller);
  vi.stubEnv('NEXT_PUBLIC_PNS_PUBLIC_RESOLVER', contracts.publicResolver);
  vi.stubEnv('NEXT_PUBLIC_PNS_REVERSE_REGISTRAR', `0x${'33'.repeat(20)}`);
  vi.stubEnv('NEXT_PUBLIC_PNS_SHELL_DOMAIN', undefined);
  localStorage.clear();
  window.history.replaceState(null, '', '/wallet/');
  document.documentElement.dataset.interface = 'desktop';
  ownedStatus = 200;
  detailStatus = 200;
  accountRefusal = 'failure';
  ownedRequests = detailRequests = websiteRequests = 0;
  priceFails = false;
  websiteFails = true;
  waitPrice = null;
  releasePrice = null;
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  releasePrice?.();
  await act(async () => root?.unmount());
  root = null;
  publishNames(null);
  container.remove();
  vi.unstubAllEnvs();
});

function Flow({
  account,
  mode,
  focusSearch = false,
}: {
  account: string;
  mode: Mode;
  focusSearch?: boolean;
}) {
  const value = useNamesControllerState({
    account,
    chainId: 125,
    client,
    getSigner: () => provider.getSigner(owner),
    isCurrent: () => account === owner,
  });
  const shell = useShellCore();
  const overlay = useNamesOverlay(`pns-${mode}`);
  ownedRenders.push({
    domains: value.ownedDomains.length,
    primary: value.primaryDomain?.name,
    loading: value.loadingOwned,
  });
  useLayoutEffect(() => {
    names = value;
    shellCore = shell;
  });
  useEffect(() => {
    publishNames(value);
  });
  let content: ReactNode;
  if (mode === 'detail')
    content = <NameDetailPage route={{ name: 'pns', page: 'name/surface-holder' }} />;
  else if (mode === 'progress') content = <NamesProgressPage />;
  else if (mode === 'renew')
    content = (
      <RenewSheet
        names={value}
        overlay={overlay}
        label="surface-holder"
        expiry={domain.expiry_date}
      />
    );
  else if (mode === 'website') content = <WebsiteSheet names={value} overlay={overlay} />;
  else if (mode === 'transfer')
    content = (
      <TransferSheet
        names={value}
        overlay={overlay}
        label="surface-holder"
        onTransferred={() => shell.pop()}
      />
    );
  else content = <NamesMain names={value} focusSearch={focusSearch} />;
  return (
    <>
      {content}
      <button onClick={overlay.show}>Open form</button>
    </>
  );
}

async function renderFlow(mode: Mode = 'main', account = owner, focusSearch = false) {
  await act(async () => {
    root ??= createRoot(container);
    root.render(
      <ShellProvider config={OPEN_CONFIG} interface="desktop">
        <Flow account={account} mode={mode} focusSearch={focusSearch} />
      </ShellProvider>
    );
  });
}

async function settle(check: () => boolean) {
  await expect
    .poll(
      async () => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
        return check();
      },
      { timeout: 4000 }
    )
    .toBe(true);
}

function button(label: string, region: ParentNode = document.body): HTMLButtonElement {
  const found = [...region.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent?.trim() === label
  );
  if (!found) throw new Error(`Button unavailable: ${label}`);
  return found;
}
async function press(label: string, region: ParentNode = document.body) {
  await act(async () => button(label, region).click());
}
async function type(id: string, text: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function names_owned_failure_is_retryable_and_does_not_claim_empty() {
  ownedStatus = 503;
  await renderFlow();
  await act(async () => names.setTab('mynames'));
  await settle(() => !!names.ownedError);
  expect(container.textContent).toContain(W.ownedFailed);
  expect(container.textContent).not.toContain('No names yet');
  const requests = ownedRequests;
  ownedStatus = 200;
  await press(W.tryAgain);
  await settle(() => names.ownedLoaded && !names.ownedError);
  expect(ownedRequests).toBeGreaterThan(requests);
  expect(container.textContent).toContain('surface-holder.pax');
}

async function names_account_change_clears_the_previous_names_immediately() {
  await renderFlow();
  await settle(() => names.ownedLoaded);
  expect(names.ownedDomains).toHaveLength(1);
  expect(names.primaryDomain?.name).toBe('surface-holder.pax');
  ownedRenders.length = 0;
  await renderFlow('main', other);
  expect(ownedRenders[0]).toEqual({ domains: 0, primary: undefined, loading: true });
  expect(names.account).toBe(other);
}

async function names_detail_failure_retries_and_missing_name_opens_registration() {
  detailStatus = 503;
  await renderFlow('detail');
  await settle(() => !!names.detailError);
  expect(container.textContent).toContain(W.detailFailed);
  expect(container.textContent).not.toContain(W.notFound);
  const requests = detailRequests;
  detailStatus = 404;
  await press(W.tryAgain);
  await settle(() => !names.loadingDetail && !names.detailError);
  expect(detailRequests).toBeGreaterThan(requests);
  expect(container.textContent).toContain(W.notFound);
  expect(container.textContent).toContain('surface-holder.pax has no owner yet.');
  await press(W.registerIt);
  expect(names.query).toBe('surface-holder');
  expect(names.tab).toBe('register');
}

async function names_website_failure_stays_inside_the_facts_and_retries() {
  await renderFlow('detail');
  await settle(() => !!names.websiteError);
  const facts = container.querySelector('[aria-label="Name facts"]')!;
  expect(facts.textContent).toContain('Website—');
  expect(facts.textContent).toContain(W.websiteReadFailed);
  expect(facts.querySelector('button[aria-label^="Open website"]')).toBeNull();
  const requests = websiteRequests;
  await press(W.tryAgain, facts);
  await settle(() => websiteRequests > requests && !!names.websiteError);
}

async function names_unconfigured_website_has_no_navigation_control() {
  websiteFails = false;
  await renderFlow('detail');
  await settle(() => names.websiteRecord !== null);
  const facts = container.querySelector('[aria-label="Name facts"]')!;
  expect(facts.textContent).toContain('Website');
  expect(facts.querySelector('[aria-label^="Open website"]')).toBeNull();
  expect(facts.querySelector('a[target="_blank"]')).toBeNull();
}

async function names_handoff_focuses_the_search_field_after_mount() {
  await renderFlow();
  handPnsQuery('alice', true);
  const handed = takePnsQuery()!;
  await act(async () => names.setQuery(handed.query));
  await renderFlow('main', owner, handed.focus);
  expect(document.activeElement).toBe(document.getElementById('pns-search'));
  expect((document.activeElement as HTMLInputElement).value).toBe('alice');
}

async function names_actions_suppress_cancellation_and_use_plain_failures() {
  await renderFlow();
  await act(async () => names.openDetail('surface-holder.pax'));
  const actions = [
    () => names.handleSetPrimary('surface-holder.pax'),
    () => names.handleRenew('surface-holder'),
    () => names.handleSetWebsite(`0x${'ab'.repeat(32)}`),
    () => names.handleTransfer(other),
  ];
  const inputs = ['surface-holder.pax', 'surface-holder', `0x${'ab'.repeat(32)}`, other];
  const operations = ['primary', 'renew', 'website', 'transfer'] as const;
  websiteFails = false;
  accountRefusal = 'cancel';
  for (const [index, action] of actions.entries()) {
    await act(async () =>
      names.prepareAction(operations[index], inputs[index], names.detailDomain)
    );
    expect(names.actionBuild?.operation).toBe(operations[index]);
    await act(async () => {
      expect(await action()).toBe(false);
    });
    expect(names.actionError).toBe('');
  }
  accountRefusal = 'failure';
  for (const [index, action] of actions.entries()) {
    await act(async () =>
      names.prepareAction(operations[index], inputs[index], names.detailDomain)
    );
    expect(names.actionBuild?.operation).toBe(operations[index]);
    await act(async () => {
      expect(await action()).toBe(false);
    });
    expect(names.actionError).toBe(
      [W.primaryFailed, W.renewFailed, W.websiteFailed, W.transferFailed][index]
    );
  }
}

async function names_renew_waits_for_a_price_and_retains_failed_submissions() {
  waitPrice = new Promise<void>((resolve) => {
    releasePrice = resolve;
  });
  await renderFlow('renew');
  await press('Open form');
  expect(button(W.gettingPrice).disabled).toBe(true);
  await act(async () => {
    releasePrice!();
  });
  await settle(
    () => !![...document.querySelectorAll('button')].find((item) => item.textContent === 'Renew')
  );
  await press('Renew');
  await settle(() => !!names.actionError);
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain(W.renewFailed);
  expect(button(W.tryAgain, dialog).disabled).toBe(false);
  expect(shellCore.location.overlay).toBe('pns-renew');
}

async function names_renew_price_failure_disables_signing_and_can_retry_the_price() {
  priceFails = true;
  await renderFlow('renew');
  await press('Open form');
  await settle(
    () =>
      !![...document.querySelectorAll('button')].find(
        (item) => item.textContent === W.priceUnavailable
      )
  );
  expect(button(W.priceUnavailable).disabled).toBe(true);
  priceFails = false;
  await press(W.tryAgain);
  await settle(
    () => !![...document.querySelectorAll('button')].find((item) => item.textContent === 'Renew')
  );
  expect(button('Renew').disabled).toBe(false);
}

async function names_website_submit_retains_digest_and_the_failure_in_the_form() {
  websiteFails = false;
  await renderFlow('website');
  await act(async () => names.openDetail('surface-holder.pax'));
  await press('Open form');
  const digest = `0x${'ab'.repeat(32)}`;
  await type('pns-website-digest', digest);
  await settle(() => names.actionBuild?.operation === 'website');
  expect(button('Set website').disabled).toBe(false);
  await press('Set website');
  await settle(() => !!names.actionError);
  expect((document.getElementById('pns-website-digest') as HTMLInputElement).value).toBe(digest);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(W.websiteFailed);
  expect(button(W.tryAgain).disabled).toBe(false);
}

async function names_transfer_refuses_the_owner_and_preserves_input_when_dismissed() {
  await renderFlow('transfer');
  await act(async () => names.openDetail('surface-holder.pax'));
  await press('Open form');
  await type('pns-transfer-recipient', owner);
  expect(button('Continue').disabled).toBe(true);
  expect(document.body.textContent).toContain(W.ownAddress);
  await type('pns-transfer-recipient', other);
  await press('Cancel');
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('Discard changes?');
  await press('Keep editing');
  expect((document.getElementById('pns-transfer-recipient') as HTMLInputElement).value).toBe(other);
  await press('Continue');
  await settle(() => names.actionBuild?.operation === 'transfer');
  expect(button('Transfer').disabled).toBe(false);
  await press('Transfer');
  await settle(() => !!names.actionError);
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(W.transferFailed);
  expect(button(W.tryAgain).disabled).toBe(false);
  await press('Cancel');
  await press('Discard');
  await settle(() => shellCore.location.overlay === null);
  await press('Open form');
  expect((document.getElementById('pns-transfer-recipient') as HTMLInputElement).value).toBe('');
}

async function names_first_signature_failure_returns_to_confirmation_for_the_same_term() {
  await renderFlow('progress');
  await act(async () => {
    names.setQuery('alice');
    names.setDuration(DURATIONS[2]);
  });
  await settle(() => !!names.search.validated());
  await act(async () => names.registration.prepareReview('alice', DURATIONS[2].seconds));
  expect(names.registration.build?.operation).toBe('commit');
  await act(async () => {
    expect(await names.startRegistration()).toBe(true);
  });
  expect(names.registration.intent).toBeNull();
  expect(names.regStep).toBe('error');
  await press(W.tryAgain);
  await settle(() => document.querySelector('[role="dialog"]') !== null);
  expect(document.body.textContent).toContain('Register alice.pax');
  expect(document.body.textContent).toContain('3 years');
  expect(container.textContent).not.toContain('No registration in progress');
}

function names_registration_outcomes_hide_codes_and_library_messages() {
  expect(
    registrationError(
      ethers.makeError('execution reverted', 'CALL_EXCEPTION', {
        action: 'call',
        data: null,
        reason: null,
        transaction: { to: contracts.controller, data: '0x' },
        invocation: null,
        revert: null,
      })
    )
  ).toBe(W.reverted);
  expect(registrationError(new TypeError('Failed to fetch'))).toBe(W.network);
  expect(registrationError(new Error('Internal journal error'))).toBe(W.registrationFailed);
  for (const action of ['primary', 'renew', 'website', 'transfer'] as const) {
    expect(nameActionError({ code: 4001 }, action)).toBe('');
    expect(nameActionError({ code: 'ACTION_REJECTED' }, action)).toBe('');
  }
}

for (const criterion of [
  names_owned_failure_is_retryable_and_does_not_claim_empty,
  names_account_change_clears_the_previous_names_immediately,
  names_detail_failure_retries_and_missing_name_opens_registration,
  names_website_failure_stays_inside_the_facts_and_retries,
  names_unconfigured_website_has_no_navigation_control,
  names_handoff_focuses_the_search_field_after_mount,
  names_actions_suppress_cancellation_and_use_plain_failures,
  names_renew_waits_for_a_price_and_retains_failed_submissions,
  names_renew_price_failure_disables_signing_and_can_retry_the_price,
  names_website_submit_retains_digest_and_the_failure_in_the_form,
  names_transfer_refuses_the_owner_and_preserves_input_when_dismissed,
  names_first_signature_failure_returns_to_confirmation_for_the_same_term,
  names_registration_outcomes_hide_codes_and_library_messages,
])
  test(criterion.name, criterion);

function FramedNamesRoot() {
  return <Flow account={owner} mode="main" />;
}
function FramedNamesHost() {
  const scene = useDesktopScene();
  const core = useShellCore();
  useLayoutEffect(() => {
    shellCore = core;
  });
  return (
    <>
      <DesktopPageRegion scene={scene} />
      <DesktopOverlayLayers scene={scene} />
    </>
  );
}

async function names_retry_opens_one_confirmation_above_the_preserved_root() {
  resetShellRoutes();
  registerShellRoute({
    screen: 'discover',
    kind: 'tab',
    parent: 'discover',
    component: () => null,
  });
  registerShellRoute({
    screen: 'pns',
    kind: 'pushed',
    parent: 'discover',
    component: FramedNamesRoot,
    pages: { register: NamesProgressPage },
  });
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={registryConfig} interface="desktop">
        <FramedNamesHost />
      </ShellProvider>
    );
  });
  await act(async () => shellCore.switchTab('discover'));
  await act(async () => shellCore.push({ name: 'pns' }));
  await act(async () => {
    names.setQuery('alice');
    names.setDuration(DURATIONS[2]);
  });
  await settle(() => !!names.search.validated());
  await press('Register alice.pax');
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  await settle(() => !!names.registration.build && !button('Confirm').disabled);
  await press('Confirm');
  await settle(
    () => names.regStep === 'error' && !!container.querySelector('[data-view="pns-register"]')
  );
  await press(W.tryAgain);
  await settle(() => document.querySelector('[role="dialog"]') !== null);
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('alice.pax');
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('3 years');
}

test(
  names_retry_opens_one_confirmation_above_the_preserved_root.name,
  names_retry_opens_one_confirmation_above_the_preserved_root
);
