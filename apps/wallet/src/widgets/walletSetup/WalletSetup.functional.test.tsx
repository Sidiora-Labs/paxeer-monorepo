// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Onboarding } from '@/components/onboarding/Onboarding';
import type { LocalWalletEnvironment } from '@/lib/wallet/local';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { KonstaRoot } from '@/theme/KonstaRoot';
import {
  WalletProvider,
  useWallet,
  useWalletState,
  type WalletContextValue,
} from '@/wallet/WalletProvider';
import '@/widgets/accounts/shell-route';
import { LockGate } from '@/widgets/lock/LockGate';
import { LOCK_WORDS } from '@/widgets/lock/wording';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { FrameContext, type ShellCore } from '@/widgets/shell/context';
import { useShellChrome, useShellCore } from '@/widgets/shell/useShell';
import { AddOrConnect } from './AddOrConnect';
import { setupHeld, useSetupHold } from './hold';
import { PhraseConfirm } from './PhraseSteps';
import { DiscardPrompt } from './Prompts';
import type { SetupFlow, SetupHost } from './types';
import { WalletSetup } from './WalletSetup';
import { WORDING as W } from './wording';

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const KEY = `${'0'.repeat(63)}1`;
let root: Root | null;
let container: HTMLDivElement;
let environment: LocalWalletEnvironment;
let current: WalletContextValue | null;
let shell: ShellCore | null;
let dirty: ReadonlySet<string>;
let choose: ((flow: SetupFlow) => void) | null;

function wallet(): WalletContextValue {
  if (!current) throw new Error('Wallet context is required');
  return current;
}

function Probe() {
  const value = useWallet();
  const account = useWalletState().activeAccount;
  const held = useSetupHold();
  useLayoutEffect(() => {
    current = value;
  });
  return (
    <output
      data-ready-account={
        value.status === 'ready' && held === null ? account?.address : undefined
      }
    />
  );
}

function ChoiceHost({ host = 'first-run' }: { host?: SetupHost }) {
  const [flow, setFlow] = useState<SetupFlow | null>(null);
  useLayoutEffect(() => {
    choose = setFlow;
  });
  return flow ? (
    <WalletSetup
      flow={flow}
      host={host}
      onDone={() => undefined}
      onCancel={() => setFlow(null)}
    />
  ) : (
    <AddOrConnect
      onChoose={(next) => {
        if (next !== 'embedded') setFlow(next);
      }}
    />
  );
}

function ShellProbe({ children }: { children: ReactNode }) {
  const value = useShellCore();
  const chrome = useShellChrome();
  useLayoutEffect(() => {
    shell = value;
    dirty = chrome.dirty;
  });
  const frame = value.location.sheets.at(-1)?.[0];
  return frame ? (
    <FrameContext.Provider
      value={{
        ...frame,
        kind: 'sheet-page',
        isTop: true,
        sheetId: frame.id,
        scrollRef: { current: null },
      }}
    >
      {children}
    </FrameContext.Provider>
  ) : null;
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.dataset.interface = 'phone';
  document.documentElement.dataset.motion = 'reduced';
  window.history.replaceState(null, '', '/wallet/');
  root = null;
  current = null;
  shell = null;
  choose = null;
  dirty = new Set();
  environment = { store: createMemoryStore() };
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-interface');
  document.documentElement.removeAttribute('data-motion');
  vi.unstubAllGlobals();
});

async function mount(children: ReactNode = <ChoiceHost />) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <KonstaRoot>
        <LocaleProvider>
          <WalletProvider config={null} identity={null} local={environment}>
            <Probe />
            {children}
          </WalletProvider>
        </LocaleProvider>
      </KonstaRoot>
    );
  });
  await until(() => wallet().status !== 'loading');
}

async function until(check: () => boolean) {
  for (let n = 0; n < 200; n += 1) {
    if (check()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error(`Wallet setup did not settle: ${wallet().status}, ${wallet().error ?? ''}`);
}

function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing control ${selector}`);
  return found;
}

function named(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find((button) => {
    if (button.getAttribute('aria-label') === label) return true;
    const content = button.cloneNode(true) as HTMLButtonElement;
    for (const hidden of content.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return content.textContent?.trim() === label;
  });
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}

async function click(target: HTMLElement) {
  await act(async () => target.click());
}
async function start(flow: SetupFlow) {
  if (!choose) throw new Error('Wallet choice is required');
  await act(async () => choose?.(flow));
}
async function input(target: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      target,
      value
    );
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function pin(value = PIN) {
  for (const digit of value)
    await act(async () => {
      element('[data-part="pin-field"]').dispatchEvent(
        new KeyboardEvent('keydown', { key: digit, bubbles: true, cancelable: true })
      );
    });
}
async function setPin(value = PIN) {
  await pin(value);
  expect(element('[data-view="set-pin"]').dataset.step).toBe('confirm');
  await pin(value);
}
async function restoreWords(phrase = PHRASE) {
  const fields = [...document.querySelectorAll<HTMLInputElement>('[data-word-field]')];
  expect(fields).toHaveLength(12);
  for (const [index, word] of phrase.split(' ').entries()) await input(fields[index], word);
  await click(element('[data-setup-main]'));
}
async function createPhrase() {
  await until(() => Boolean(document.querySelector('[data-ui="reveal"]')));
  await click(element('[data-ui="reveal"]'));
  const words = [...document.querySelectorAll('[data-ui="phrase-word"] [aria-label]')].map(
    (word) => word.textContent!
  );
  expect(words).toHaveLength(12);
  await click(element('input[type="checkbox"]'));
  await click(element('[data-setup-main]'));
  for (const section of document.querySelectorAll('[data-view="setup-confirm"] section')) {
    const position = Number(section.getAttribute('aria-label')!.match(/\d+/)![0]) - 1;
    const correct = [...section.querySelectorAll<HTMLButtonElement>('[data-choice]')].find(
      (button) => button.textContent === words[position]
    );
    expect(correct).toBeDefined();
    await click(correct!);
  }
  await click(element('[data-setup-main]'));
}

async function first_run_create_open_wallet_releases_the_flow_to_the_ready_account() {
  await mount(<Onboarding initialStep="create-phrase" />);
  await createPhrase();
  await setPin();
  await until(() => Boolean(document.querySelector('[data-view="setup-done"]')));
  expect(wallet().status).toBe('ready');
  expect(setupHeld()).toBe('first-run');
  await click(named(W.openWallet));
  expect(document.querySelector('[data-wallet-setup]')).toBeNull();
  expect(setupHeld()).toBeNull();
  expect(element('output').dataset.readyAccount).toBe(wallet().address);
  expect(wallet().localState.locked).toBe(false);
}
test(
  first_run_create_open_wallet_releases_the_flow_to_the_ready_account.name,
  first_run_create_open_wallet_releases_the_flow_to_the_ready_account
);

async function first_run_restore_open_wallet_releases_the_flow_to_the_ready_account() {
  await mount(<Onboarding initialStep="restore-phrase" />);
  await restoreWords();
  await setPin();
  await until(() => Boolean(document.querySelector('[data-view="setup-done"]')));
  await click(named(W.openWallet));
  expect(document.querySelector('[data-wallet-setup]')).toBeNull();
  expect(setupHeld()).toBeNull();
  expect(element('output').dataset.readyAccount).toBe(wallet().address);
  expect(wallet().localState.locked).toBe(false);
}
test(
  first_run_restore_open_wallet_releases_the_flow_to_the_ready_account.name,
  first_run_restore_open_wallet_releases_the_flow_to_the_ready_account
);

async function first_run_import_open_wallet_releases_the_flow_to_the_ready_account() {
  await mount(<Onboarding initialStep="import-key" />);
  await input(element('[data-key-field]'), KEY);
  await click(element('[data-setup-main]'));
  await setPin();
  await until(() => Boolean(document.querySelector('[data-view="setup-done"]')));
  await click(named(W.openWallet));
  expect(document.querySelector('[data-wallet-setup]')).toBeNull();
  expect(setupHeld()).toBeNull();
  expect(element('output').dataset.readyAccount).toBe(wallet().address);
  expect(wallet().localState.kind).toBe('single-key');
  expect(wallet().localState.locked).toBe(false);
}
test(
  first_run_import_open_wallet_releases_the_flow_to_the_ready_account.name,
  first_run_import_open_wallet_releases_the_flow_to_the_ready_account
);

async function existing_wallet_add_starts_at_entry_and_cancel_preserves_accounts() {
  await mount();
  await act(async () => wallet().restoreLocalWallet(PHRASE, PIN));
  const before = await environment.store!.get('vault-index');
  for (const flow of ['create', 'restore', 'import'] as const) {
    await start(flow);
    expect(document.body.textContent).not.toContain(W.replaceTitle);
    expect(document.querySelector('[data-slot="setup-card"]')).not.toBeNull();
    expect(document.querySelector('[data-view="set-pin"]')).toBeNull();
    await click(named(W.back));
    expect(document.querySelector('[data-view="add-or-connect"]')).not.toBeNull();
    expect(setupHeld()).toBeNull();
    expect(await environment.store!.get('vault-index')).toEqual(before);
  }
}
test(
  existing_wallet_add_starts_at_entry_and_cancel_preserves_accounts.name,
  existing_wallet_add_starts_at_entry_and_cancel_preserves_accounts
);

for (const flow of ['create', 'restore', 'import'] as const) {
  test(`add_mode_skips_the_pin_step: ${flow}`, async () => {
    await mount();
    await act(async () => wallet().restoreLocalWallet(PHRASE, PIN));
    const original = wallet().accounts[0];
    await start(flow);
    expect(document.body.textContent).not.toContain(W.replaceTitle);
    if (flow === 'create') await createPhrase();
    else if (flow === 'restore')
      await restoreWords(
        'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      );
    else {
      await input(element('[data-key-field]'), KEY);
      await click(element('[data-setup-main]'));
    }
    await until(() => Boolean(document.querySelector('[data-view="setup-done"]')));
    expect(
      document.querySelector(
        '[data-view="set-pin"], [data-view="setup-pin"], [data-view="setup-passkey"]'
      )
    ).toBeNull();
    expect(wallet().accounts).toHaveLength(2);
    expect(wallet().accounts).toContainEqual({ ...original, lastOfSecret: true });
    expect(wallet().activeAccount?.id).not.toBe(original.id);
    expect(document.body.textContent).toContain(W.accountAdded(wallet().activeAccount!.name));
    await act(async () => wallet().switchAccount(original.id));
    expect(wallet().address).toBe(original.address);
  });
}

async function import_adds_and_activates() {
  await mount();
  await act(async () => wallet().restoreLocalWallet(PHRASE, PIN));
  const original = wallet().accounts[0];
  await start('import');
  await input(element('[data-key-field]'), KEY);
  await click(element('[data-setup-main]'));
  await until(() => Boolean(document.querySelector('[data-view="setup-done"]')));
  const imported = wallet().activeAccount!;
  expect(imported.kind).toBe('single-key');
  expect(imported.address.toLowerCase()).toBe('0x7e5f4552091a69125d5dfcb7b8c2659029395bdf');
  expect(wallet().accounts.map((account) => account.id)).toEqual([original.id, imported.id]);
  await act(async () => wallet().lockLocal());
  await act(async () => root?.unmount());
  root = null;
  await mount();
  await act(async () => wallet().unlockLocalPin(PIN));
  expect(wallet().activeAccount?.id).toBe(imported.id);
  expect(wallet().accounts.map((account) => account.id)).toEqual([original.id, imported.id]);
  await act(async () => wallet().switchAccount(original.id));
  expect(wallet().address).toBe(original.address);
}
test(import_adds_and_activates.name, import_adds_and_activates);

for (const flow of ['restore', 'import'] as const) {
  test(`existing_address_offers_switch: ${flow}`, async () => {
    await mount();
    await act(async () => wallet().restoreLocalWallet(PHRASE, PIN));
    const phraseAccount = wallet().activeAccount!;
    await act(async () => wallet().addKeyAccount(KEY));
    const keyAccount = wallet().activeAccount!;
    const target = flow === 'restore' ? phraseAccount : keyAccount;
    await act(async () =>
      wallet().switchAccount(flow === 'restore' ? keyAccount.id : phraseAccount.id)
    );
    const before = await environment.store!.get('vault-index');
    const activeBefore = wallet().activeAccount!.id;
    await start(flow);
    if (flow === 'restore') await restoreWords();
    else {
      await input(element('[data-key-field]'), KEY);
      await click(element('[data-setup-main]'));
    }
    await until(() => document.body.textContent?.includes(W.accountExists) === true);
    expect(wallet().activeAccount?.id).toBe(activeBefore);
    expect(await environment.store!.get('vault-index')).toEqual(before);
    expect(document.body.textContent).not.toContain(W.replaceTitle);
    await click(named(W.switchToAccount));
    await until(() => wallet().activeAccount?.id === target.id);
    // The active account is published before the switch finishes saving its state.
    await until(() => document.querySelector('[data-wallet-setup]') === null);
    expect(wallet().accounts).toHaveLength(2);
    expect(document.querySelector('[data-wallet-setup]')).toBeNull();
    expect(setupHeld()).toBeNull();
  });
}

async function desktop_lock_restore_replace_and_loss_prompts_take_focus_and_complete() {
  document.documentElement.dataset.interface = 'desktop';
  await mount(
    <LockGate>
      <ChoiceHost />
    </LockGate>
  );
  await act(async () => wallet().restoreLocalWallet(PHRASE, PIN));
  const previousAddress = wallet().address;
  await act(async () => wallet().lockLocal());
  await until(() => Boolean(document.querySelector('[data-part="lock-forgot"]')));
  await click(named(LOCK_WORDS.lock.forgotPin));
  await click(named(LOCK_WORDS.lock.restorePhrase));
  await until(() => Boolean(document.querySelector('[data-setup-prompt][open]')));
  const prompt = element<HTMLDialogElement>('[data-setup-prompt]');
  expect(prompt.open).toBe(true);
  expect(prompt.contains(document.activeElement)).toBe(true);
  expect((document.activeElement as HTMLElement).textContent).toBe(W.keepWallet);
  expect(document.querySelector('[data-word-field]')).toBeNull();
  await click(named(W.replaceAction));
  expect(document.querySelector('[data-desktop-header], [data-desktop-footer]')).toBeNull();
  await restoreWords(
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
  );
  await setPin();
  await until(() => document.body.textContent?.includes(W.lossTitlePhrase) === true);
  expect(element<HTMLDialogElement>('[data-setup-prompt]').open).toBe(true);
  expect(named(W.replaceAction).disabled).toBe(true);
  await click(element('input[type="checkbox"]'));
  await click(named(W.replaceAction));
  await until(() => Boolean(document.querySelector('[data-view="setup-done"]')));
  expect(wallet().localState.locked).toBe(false);
  expect(wallet().address).not.toBe(previousAddress);
  await click(named(W.openWallet));
  await until(() => !document.querySelector('[data-part="lock-layer"]'));
  expect(setupHeld()).toBeNull();
  expect(element('output').dataset.readyAccount).toBe(wallet().address);
}
test(
  desktop_lock_restore_replace_and_loss_prompts_take_focus_and_complete.name,
  desktop_lock_restore_replace_and_loss_prompts_take_focus_and_complete
);

async function phone_setup_marks_the_sheet_dirty_and_escape_asks_once() {
  await mount(
    <ShellProvider interface="phone">
      <ShellProbe>
        <ChoiceHost host="shell" />
      </ShellProbe>
    </ShellProvider>
  );
  await act(async () => shell!.openSheet({ name: 'accounts' }, { page: 'add' }));
  await start('import');
  const sheetId = shell!.location.sheets.at(-1)![0].id;
  expect(dirty.has(sheetId)).toBe(false);
  await input(element('[data-key-field]'), 'a');
  expect(dirty.has(sheetId)).toBe(true);
  await act(async () =>
    element('[data-key-field]').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  );
  expect(document.querySelectorAll('[data-ui="action-sheet-head"]')).toHaveLength(1);
  await click(named(W.keepEditing));
  expect(element<HTMLInputElement>('[data-key-field]').value).toBe('a');
  await click(named(W.close));
  await click(named(W.discard));
  expect(document.querySelector('[data-view="add-or-connect"]')).not.toBeNull();
  expect(dirty.has(sheetId)).toBe(false);
  expect(setupHeld()).toBeNull();
}
test(
  phone_setup_marks_the_sheet_dirty_and_escape_asks_once.name,
  phone_setup_marks_the_sheet_dirty_and_escape_asks_once
);

async function confirm_without_phrase_returns_to_create_start() {
  function CreateReturn() {
    const [confirm, setConfirm] = useState(true);
    return confirm ? (
      <PhraseConfirm
        frame={{ host: 'first-run' }}
        words={null}
        onConfirmed={() => {
          throw new Error('A phrase is required');
        }}
        onRestart={() => setConfirm(false)}
      />
    ) : (
      <WalletSetup
        flow="create"
        host="first-run"
        onDone={() => undefined}
        onCancel={() => undefined}
      />
    );
  }
  await mount(<CreateReturn />);
  expect(element('[data-wallet-setup]').dataset.setupStep).toBe('phrase');
  await createPhrase();
  expect(element('[data-wallet-setup]').dataset.setupStep).toBe('pin');
}
test(
  confirm_without_phrase_returns_to_create_start.name,
  confirm_without_phrase_returns_to_create_start
);

async function desktop_discard_prompt_opens_above_a_modal_lock_and_keeps_input() {
  document.documentElement.dataset.interface = 'desktop';
  function PromptHost() {
    const [asking, setAsking] = useState(true);
    return (
      <dialog open data-part="lock-layer">
        <button data-opener="">Setup</button>
        <DiscardPrompt
          open={asking}
          onKeep={() => setAsking(false)}
          onDiscard={() => {
            throw new Error('Stay preserves setup');
          }}
        />
      </dialog>
    );
  }
  await mount(<PromptHost />);
  expect(element<HTMLDialogElement>('[data-setup-prompt]').open).toBe(true);
  expect(element('[data-setup-prompt]').contains(document.activeElement)).toBe(true);
  await click(named(W.keepEditing));
  expect(document.querySelector('[data-setup-prompt]')).toBeNull();
  expect(document.querySelector('[data-opener]')).not.toBeNull();
}
test(
  desktop_discard_prompt_opens_above_a_modal_lock_and_keeps_input.name,
  desktop_discard_prompt_opens_above_a_modal_lock_and_keeps_input
);

async function wallet_created_elsewhere_unlocks_from_setup_through_the_lock_to_the_account() {
  let other: WalletContextValue | null = null;
  function OtherWallet() {
    const value = useWallet();
    useLayoutEffect(() => {
      other = value;
    });
    return null;
  }
  await mount(
    <>
      <LockGate>
        <ChoiceHost />
      </LockGate>
      <WalletProvider config={null} identity={null} local={environment}>
        <OtherWallet />
      </WalletProvider>
    </>
  );
  await until(() => other?.status === 'signed-out');
  expect(wallet().hasLocalWallet).toBe(false);
  await start('create');
  await createPhrase();
  // The other view creates and locks its wallet while first-run setup is already open.
  await act(async () => other!.restoreLocalWallet(PHRASE, PIN));
  await until(() => wallet().hasLocalWallet);
  const existing = other!.activeAccount!;
  await act(async () => other!.lockLocal());
  await until(() => other?.status === 'locked');
  const before = await environment.store!.get('vault-index');
  await setPin();
  await until(() => document.body.textContent?.includes(W.errorLockedTitle) === true);
  expect(await environment.store!.get('vault-index')).toEqual(before);
  expect(document.body.textContent).not.toContain(W.replaceTitle);
  await click(named(W.unlockIt));
  await until(() => Boolean(document.querySelector('[data-part="lock-layer"]')));
  expect(setupHeld()).toBeNull();
  expect(document.querySelector('[data-wallet-setup]')).toBeNull();
  await pin();
  await act(async () =>
    element('[data-part="pin-field"]').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )
  );
  await until(() => wallet().status === 'ready');
  expect(document.querySelector('[data-part="lock-layer"]')).toBeNull();
  expect(wallet().activeAccount?.id).toBe(existing.id);
  expect(wallet().accounts).toEqual([existing]);
  expect(element('output').dataset.readyAccount).toBe(existing.address);
}
test(
  wallet_created_elsewhere_unlocks_from_setup_through_the_lock_to_the_account.name,
  wallet_created_elsewhere_unlocks_from_setup_through_the_lock_to_the_account
);

async function restore_with_an_existing_wallet_unlocks_through_pin_to_the_ready_account() {
  await mount(
    <LockGate>
      <ChoiceHost />
    </LockGate>
  );
  await act(async () => wallet().restoreLocalWallet(PHRASE, PIN));
  const address = wallet().address;
  await act(async () => wallet().lockLocal());
  await start('restore');
  await restoreWords();
  await until(() => document.body.textContent?.includes(W.errorLockedTitle) === true);
  await click(named(W.unlockIt));
  await until(() => Boolean(document.querySelector('[data-part="lock-layer"]')));
  expect(setupHeld()).toBeNull();
  expect(document.querySelector('[data-wallet-setup]')).toBeNull();
  await pin();
  await act(async () =>
    element('[data-part="pin-field"]').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )
  );
  await until(() => wallet().status === 'ready');
  expect(wallet().address).toBe(address);
  expect(element('output').dataset.readyAccount).toBe(address);
  expect(wallet().localState.locked).toBe(false);
}
test(
  restore_with_an_existing_wallet_unlocks_through_pin_to_the_ready_account.name,
  restore_with_an_existing_wallet_unlocks_through_pin_to_the_ready_account
);
