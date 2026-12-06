// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, Profiler, useLayoutEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { FrameContext, type ShellCore } from '@/widgets/shell/context';
import { ShellProvider, DISCARD_OVERLAY } from '@/widgets/shell/ShellProvider';
import { KitDiscardSheet } from '@/widgets/shell/kit';
import { useShellChrome, useShellCore } from '@/widgets/shell/useShell';
import { AddAccount } from './AddAccount';
import { AccountChoices, accountOptions } from './AccountChoices';
import type { SetupFlow } from '@/widgets/walletSetup';
import { IdentitySession } from '@/wallet/identity';
import { IDENTITY_KEY } from '@/wallet/test/gateway';
import { recentRecipientsRepository } from '@/platform/storage/repositories';
import { useSignOut } from './accountFacts';
import { AccountSetupHost, resetAccountSetup } from './setupWindow';
import { Popover } from '@/components/ui/overlay';

let wallet: WalletContextValue;
let core: ShellCore;
let view: Mounted | null = null;
let ui: 'phone' | 'desktop' = 'desktop';
let identity: IdentitySession | null = null;
let signOut: () => Promise<void>;

function Harness({
  onChoose,
}: {
  onChoose?: (flow: SetupFlow | 'embedded') => void;
}) {
  const api = useShellCore();
  const chrome = useShellChrome();
  const currentWallet = useWallet();
  const signOutAction = useSignOut();
  const scrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    core = api;
    wallet = currentWallet;
    signOut = signOutAction.signOut;
  });
  const sheet = api.location.sheets.at(-1);
  const frame = sheet?.at(-1);
  const header = frame ? chrome.headers[frame.id] : undefined;
  return (
    <>
      <div data-shell-window="">
        <main data-shell-main="" tabIndex={-1} />
      </div>
      {frame && sheet ? (
        <FrameContext.Provider
          value={{
            id: frame.id,
            sheetId: sheet[0].id,
            kind: 'sheet-page',
            isTop: true,
            route: frame.route,
            scrollRef,
          }}
        >
          <div role="dialog" aria-label="Add or connect wallet">
            <header data-case-header="">
              {header?.title}
              <button data-case-back="" onClick={() => header?.onBack?.()}>
                Back
              </button>
            </header>
            <button data-sheet-close="" onClick={() => api.closeSheet()}>
              Close
            </button>
            {onChoose ? (
              <AccountChoices onChoose={onChoose} onConnected={() => api.closeSheet()} />
            ) : (
              <AddAccount />
            )}
          </div>
        </FrameContext.Provider>
      ) : null}
      <AccountSetupHost />
      <KitDiscardSheet
        open={api.location.overlay === DISCARD_OVERLAY}
        onDiscard={() => api.resolveDiscard(true)}
        onKeep={() => api.resolveDiscard(false)}
      />
      <output data-dirty="">{chrome.dirty.size}</output>
    </>
  );
}

async function open(emailAvailable = false, onChoose?: (flow: SetupFlow | 'embedded') => void) {
  window.history.replaceState(null, '', '/wallet/?screen=accounts&page=add');
  document.documentElement.dataset.interface = ui;
  const store = createMemoryStore();
  const config = emailAvailable
    ? {
        gatewayUrl: window.location.origin,
        rpcUrl: window.location.origin,
        identityUrl: window.location.origin,
        identityKey: IDENTITY_KEY,
        authRedirectUrl: null,
        chainId: 125,
      }
    : null;
  identity = config
    ? IdentitySession.create(config, { persistSession: false, detectSessionInUrl: false })
    : null;
  view = await mount(
    <LocaleProvider>
      <WalletProvider config={config} identity={identity} local={{ store }}>
        <ShellProvider interface={ui} config={{ hasRoute: () => true, hasPage: () => true }}>
          <Harness onChoose={onChoose} />
        </ShellProvider>
      </WalletProvider>
    </LocaleProvider>
  );
  await view.until(
    () => wallet.status === 'signed-out' && Boolean(view?.query('[data-view="add-or-connect"]'))
  );
  return view;
}

async function clickText(text: string) {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (entry) => entry.textContent?.trim().startsWith(text)
  );
  expect(button, text).toBeDefined();
  await act(async () => button!.click());
}

async function typeIn(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector);
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      value
    );
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  identity?.stop();
  identity = null;
  resetAccountSetup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  ui = 'desktop';
});

test('desktop_account_popover_settles_after_layout_and_naming_changes', async () => {
  const committed = vi.fn();
  let left = 40;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(left, 100, 280, 44)
  );
  function AccountsPopover() {
    const anchor = useRef<HTMLButtonElement>(null);
    const [menu, setMenu] = useState(false);
    return (
      <>
        <button ref={anchor}>Accounts</button>
        <Profiler id="accounts-popover" onRender={committed}>
          <Popover open anchor={anchor} width="anchor" label="Accounts" onClose={() => {}}>
            <div role={menu ? 'menu' : undefined} aria-label={menu ? 'Accounts' : undefined}>
              <button onClick={() => setMenu((value) => !value)}>Account actions</button>
            </div>
          </Popover>
        </Profiler>
      </>
    );
  }
  view = await mount(<AccountsPopover />);
  const panel = document.querySelector<HTMLElement>('[data-overlay="popover"]')!;
  expect(panel.getAttribute('role')).toBe('dialog');
  expect(panel.getAttribute('aria-label')).toBe('Accounts');
  expect(panel.style.width).toBe('280px');
  expect(panel.style.translate).toBe('40px 158px');
  await clickText('Account actions');
  expect(panel.hasAttribute('role')).toBe(false);
  expect(panel.hasAttribute('aria-label')).toBe(false);
  expect(panel.querySelector('[role="menu"]')?.getAttribute('aria-label')).toBe('Accounts');
  await view.until(() => panel.dataset.state === 'open');

  committed.mockClear();
  for (let count = 0; count < 5; count += 1) {
    await act(async () => window.dispatchEvent(new Event('resize')));
  }
  expect(committed).not.toHaveBeenCalled();

  left = 180;
  await act(async () => window.dispatchEvent(new Event('resize')));
  expect(panel.style.translate).toBe('180px 158px');
  expect(committed).toHaveBeenCalledTimes(1);
  await clickText('Account actions');
  expect(panel.getAttribute('role')).toBe('dialog');
  expect(panel.getAttribute('aria-label')).toBe('Accounts');
});

async function choosingCreateOnDesktopClosesAddAndMountsTheWindowFlow() {
  const mounted = await open();
  await clickText('Create a new wallet');
  await mounted.until(() =>
    Boolean(document.querySelector('[data-window-layer] [data-wallet-setup="create"]'))
  );
  expect(mounted.query('[data-accounts-add]')).toBeNull();
  expect(
    document.querySelectorAll('[role="dialog"]:not([data-window-layer]), [role="alertdialog"]')
  ).toHaveLength(0);
  expect(document.body.textContent).not.toContain('Replace wallet');
  expect(wallet.hasLocalWallet).toBe(false);
}
test(
  choosingCreateOnDesktopClosesAddAndMountsTheWindowFlow.name,
  choosingCreateOnDesktopClosesAddAndMountsTheWindowFlow
);

async function cancellingDesktopSetupReopensAdd() {
  const mounted = await open();
  await clickText('Create a new wallet');
  await mounted.until(() => Boolean(document.querySelector('[data-window-layer]')));
  const close = document.querySelector<HTMLButtonElement>('[data-window-close]');
  expect(close).not.toBeNull();
  await act(async () => close!.click());
  await mounted.until(() => Boolean(mounted.query('[data-accounts-add]')));
  expect(document.querySelector('[data-window-layer]')).toBeNull();
  expect(core.location.sheets.at(-1)?.at(-1)?.route).toEqual({ name: 'accounts', page: 'add' });
}
test(cancellingDesktopSetupReopensAdd.name, cancellingDesktopSetupReopensAdd);

async function choosingCreateOnPhoneKeepsTheFlowInTheAddPage() {
  ui = 'phone';
  const mounted = await open();
  await clickText('Create a new wallet');
  expect(mounted.query('[data-accounts-add] [data-wallet-setup="create"]')).not.toBeNull();
  expect(document.querySelector('[data-setup-layer]')).not.toBeNull();
  expect(document.querySelector('[data-window-layer]')).toBeNull();
}
test(
  choosingCreateOnPhoneKeepsTheFlowInTheAddPage.name,
  choosingCreateOnPhoneKeepsTheFlowInTheAddPage
);

async function addAccountWithExistingWalletDoesNotShowTheReplacePrompt() {
  const mounted = await open();
  await act(async () => {
    const phrase = await wallet.generateLocalPhrase();
    await wallet.createLocalWallet(phrase, '593827');
  });
  expect(wallet.hasLocalWallet).toBe(true);
  expect(mounted.container.textContent).toContain('Create a new wallet');
  expect(mounted.container.textContent).toContain('Restore a wallet');
  expect(mounted.container.textContent).toContain('Import a private key');
  await clickText('Import a private key');
  await mounted.until(() => Boolean(document.querySelector('[data-wallet-setup="import"]')));
  expect(document.querySelector('[data-key-field]')).not.toBeNull();
  expect(document.querySelector('[data-view="set-pin"]')).toBeNull();
  expect(document.body.textContent).not.toContain('Replace wallet');
}
test(
  addAccountWithExistingWalletDoesNotShowTheReplacePrompt.name,
  addAccountWithExistingWalletDoesNotShowTheReplacePrompt
);

for (const interfaceName of ['phone', 'desktop'] as const) {
  test(`existing_device_wallet_keeps_device_choices_available: ${interfaceName}`, async () => {
    ui = interfaceName;
    const onChoose = vi.fn();
    const mounted = await open(false, onChoose);
    await act(async () => {
      await wallet.addPhraseAccount({ phrase: `${'test '.repeat(11)}junk` }, '593827');
    });
    expect(wallet.hasLocalWallet).toBe(true);
    expect(mounted.container.textContent).not.toContain('A wallet is already on this device');
    await clickText('Create a new wallet');
    await clickText('Restore a wallet');
    await clickText('Import a private key');
    expect(onChoose.mock.calls).toEqual([['create'], ['restore'], ['import']]);
    expect(wallet.accounts).toHaveLength(1);
  });

  test(`import_adds_and_activates_from_accounts: ${interfaceName}`, async () => {
    ui = interfaceName;
    const mounted = await open();
    await act(async () => {
      await wallet.addPhraseAccount({ phrase: `${'test '.repeat(11)}junk` }, '593827');
    });
    const original = wallet.activeAccount!;
    await clickText('Import a private key');
    await mounted.until(() => Boolean(document.querySelector('[data-key-field]')));
    await typeIn('[data-key-field]', `${'0'.repeat(63)}1`);
    await act(async () =>
      document.querySelector<HTMLButtonElement>('[data-setup-main]')!.click()
    );
    await mounted.until(() => Boolean(document.querySelector('[data-view="setup-done"]')));
    expect(wallet.accounts).toHaveLength(2);
    expect(wallet.activeAccount?.kind).toBe('single-key');
    expect(wallet.accounts.map((account) => account.id)).toContain(original.id);
    expect(document.querySelector('[data-view="set-pin"]')).toBeNull();
    await clickText('Open wallet');
    await mounted.until(() => core.location.sheets.length === 0);
    expect(document.querySelector('[data-wallet-setup]')).toBeNull();
    expect(document.querySelector('[data-window-layer]')).toBeNull();
  });

  test(`new_account_from_phrase_needs_no_setup: ${interfaceName}`, async () => {
    ui = interfaceName;
    const mounted = await open();
    await act(async () => {
      await wallet.addPhraseAccount({ phrase: `${'test '.repeat(11)}junk` }, '593827');
      await wallet.addKeyAccount(`${'0'.repeat(63)}1`);
    });
    const original = wallet.accounts[0];
    const imported = wallet.accounts[1];
    await act(async () => core.openSheet({ name: 'accounts' }));
    await act(async () => core.pushSheetPage('add'));
    expect(mounted.container.textContent).toContain(`New account from ${original.name}`);
    expect(mounted.container.textContent).not.toContain(`New account from ${imported.name}`);
    await clickText(`New account from ${original.name}`);
    await mounted.until(() => wallet.accounts.length === 3);
    const derived = wallet.accounts.find((account) => account.path === "m/44'/60'/0'/0/1");
    expect(derived?.secretId).toBe(original.secretId);
    expect(derived?.address).toBe('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
    expect(wallet.activeAccount?.id).toBe(imported.id);
    expect(wallet.accounts.map((account) => account.id)).toContain(original.id);
    expect(wallet.accounts.map((account) => account.id)).toContain(imported.id);
    expect(document.querySelector('[data-wallet-setup], [data-view="set-pin"]')).toBeNull();
    await mounted.until(() => core.location.sheets.at(-1)?.length === 1);
    expect(core.location.sheets.at(-1)?.at(-1)?.route).toEqual({ name: 'accounts' });
  });
}

async function phoneAddAccountSheetCloseWithPhraseTypedOpensDiscard() {
  ui = 'phone';
  const mounted = await open();
  await clickText('Restore a wallet');
  await typeIn('[data-setup-layer] input', 'abandon');
  expect(mounted.text('[data-dirty]')).toBe('1');
  await mounted.click('[data-sheet-close]');
  expect(core.location.overlay).toBe(DISCARD_OVERLAY);
  expect(document.querySelectorAll('[data-ui="action-sheet-head"]')).toHaveLength(1);
  await act(async () => core.resolveDiscard(false));
  await mounted.until(() => core.location.overlay === null);
  const input = document.querySelector<HTMLInputElement>('[data-setup-layer] input');
  expect(input?.value).toBe('abandon');
  await act(async () =>
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  );
  expect(document.body.textContent).toContain('Leave wallet setup?');
  expect(document.querySelectorAll('[data-kit-panel="dialog"]')).toHaveLength(1);
  await clickText('Stay');
  expect(input?.value).toBe('abandon');
}
test(
  phoneAddAccountSheetCloseWithPhraseTypedOpensDiscard.name,
  phoneAddAccountSheetCloseWithPhraseTypedOpensDiscard
);

function accountOptionsMatchAvailabilityAndCustody() {
  const base = {
    localAvailable: true,
    hasLocalWallet: false,
    mode: null,
    embeddedAvailable: true,
  };
  expect(accountOptions(base)).toEqual({ device: true, email: true });
  expect(accountOptions({ ...base, hasLocalWallet: true }).device).toBe(true);
  expect(accountOptions({ ...base, hasLocalWallet: true, localAvailable: false }).device).toBe(false);
  expect(accountOptions({ ...base, localAvailable: false }).device).toBe(false);
  expect(accountOptions({ ...base, mode: 'embedded' })).toEqual({ device: true, email: false });
  expect(accountOptions({ ...base, embeddedAvailable: false }).email).toBe(false);
}
test(accountOptionsMatchAvailabilityAndCustody.name, accountOptionsMatchAvailabilityAndCustody);

async function emailSignInUsesOneHeaderAndBackReturnsToTheAddList() {
  for (const interfaceName of ['phone', 'desktop'] as const) {
    ui = interfaceName;
    const mounted = await open(true);
    await clickText('Sign in with email');
    expect(mounted.text('[data-case-header]')).toContain('Sign in with email');
    expect(mounted.all('[data-account-sign-in] input')).toHaveLength(1);
    expect(
      mounted.query('[data-account-sign-in] header, [data-account-sign-in] h1')
    ).toBeNull();
    expect(
      mounted.query('[data-accounts-add] [data-desktop-header], [data-accounts-add] .min-h-dvh')
    ).toBeNull();
    await mounted.click('[data-case-back]');
    expect(mounted.query('[data-account-sign-in]')).toBeNull();
    expect(mounted.container.textContent).toContain('Create a new wallet');
    await clickText('Sign in with email');
    await mounted.type('#account-signin-email', 'holder@example.test');
    expect(mounted.text('[data-dirty]')).toBe('1');
    await mounted.click('[data-case-back]');
    expect(document.body.textContent).toContain('Leave wallet setup?');
    await clickText('Stay');
    expect(mounted.query<HTMLInputElement>('#account-signin-email')?.value).toBe(
      'holder@example.test'
    );
    await mounted.unmount();
    view = null;
    identity?.stop();
    identity = null;
  }
}
test(
  emailSignInUsesOneHeaderAndBackReturnsToTheAddList.name,
  emailSignInUsesOneHeaderAndBackReturnsToTheAddList
);

async function lockingALocalWalletPreservesRecentRecipients() {
  await open();
  await act(async () => {
    const phrase = await wallet.generateLocalPhrase();
    await wallet.createLocalWallet(phrase, '593827');
  });
  const recipients = [{ address: wallet.address!, timestamp: 1 }];
  recentRecipientsRepository.write(recipients);
  await act(async () => signOut());
  expect(wallet.status).toBe('locked');
  expect(recentRecipientsRepository.read()).toEqual(recipients);
}
test(
  lockingALocalWalletPreservesRecentRecipients.name,
  lockingALocalWalletPreservesRecentRecipients
);

async function browserBackDuringPhoneSetupKeepsTheEnteredPhraseUntilDiscard() {
  ui = 'phone';
  const mounted = await open();
  await act(async () => core.openSheet({ name: 'accounts' }));
  await act(async () => core.pushSheetPage('add'));
  await clickText('Restore a wallet');
  await typeIn('[data-setup-layer] input', 'abandon');
  await act(async () => window.history.back());
  await mounted.until(
    () => document.body.textContent?.includes('Leave wallet setup?') === true
  );
  await mounted.until(() => new URL(window.location.href).searchParams.get('page') === 'add');
  expect(document.querySelector<HTMLInputElement>('[data-setup-layer] input')?.value).toBe(
    'abandon'
  );
  await clickText('Stay');
  expect(document.querySelector<HTMLInputElement>('[data-setup-layer] input')?.value).toBe(
    'abandon'
  );
  expect(core.location.sheets.at(-1)?.at(-1)?.route).toEqual({ name: 'accounts', page: 'add' });
}
test(
  browserBackDuringPhoneSetupKeepsTheEnteredPhraseUntilDiscard.name,
  browserBackDuringPhoneSetupKeepsTheEnteredPhraseUntilDiscard
);
