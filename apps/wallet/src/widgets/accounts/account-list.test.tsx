// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect, useMemo, useRef } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { mount, type Mounted } from '@/account/test/render';
import { createMemoryStore, type WalletStore } from '@/lib/wallet/v2/store';
import { VAULT_INDEX_KEY, type VaultIndex } from '@/lib/wallet/v2/accounts';
import { queryKeys } from '@/lib/queries';
import { LocaleProvider } from '@/providers/LocaleProvider';
import {
  WalletProvider,
  useWallet,
  type ListedAccount,
  type WalletContextValue,
} from '@/wallet/WalletProvider';
import { ProofHost, resetProofForTests } from '@/widgets/lock/proof';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { FrameContent } from '@/widgets/shell/ShellFrame';
import { FrameContext, type FrameInfo, type ShellCore } from '@/widgets/shell/context';
import { useShellCore } from '@/widgets/shell/useShell';
import { REMOVE_ACCOUNT_NOTE_MESSAGES } from '@/lib/locale/remove-account-note-messages';
import { accountEditPage, ACCOUNT_WORDS as A } from './accountFacts';
import './shell-route';
import '@/widgets/portfolio/shell-route';

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const OTHER_PHRASE = `${'abandon '.repeat(11)}about`;
const KEY = `${'0'.repeat(63)}1`;
let view: Mounted | null;
let client: QueryClient;
let store: WalletStore;
let current: WalletContextValue | null;
let core: ShellCore;

function wallet() {
  if (!current) throw new Error('Wallet is not mounted');
  return current;
}

function AccountsHost() {
  const value = useWallet();
  const shell = useShellCore();
  const scrollRef = useRef<HTMLDivElement>(null);
  const stack = shell.location.sheets.at(-1);
  const frame = stack?.at(-1);
  const info = useMemo<FrameInfo | null>(
    () =>
      frame
        ? {
            id: frame.id,
            kind: stack!.length === 1 ? 'sheet-root' : 'sheet-page',
            isTop: true,
            sheetId: stack![0].id,
            route: frame.route,
            scrollRef,
          }
        : null,
    [frame, stack]
  );
  useLayoutEffect(() => {
    current = value;
    core = shell;
  });
  return (
    <>
      <FrameContent route={{ name: 'portfolio' }} />
      {frame && info ? (
        <FrameContext.Provider value={info}>
          <div key={frame.id} data-sheet-active="">
            <FrameContent route={frame.route} />
          </div>
        </FrameContext.Provider>
      ) : null}
      <ProofHost />
    </>
  );
}

async function start() {
  view = await mount(
    <QueryClientProvider client={client}>
      <LocaleProvider>
        <WalletProvider
          config={null}
          identity={null}
          eventTarget={new EventTarget()}
          local={{ store }}
          confirm={() => true}
        >
          <ShellProvider interface="phone">
            <AccountsHost />
          </ShellProvider>
        </WalletProvider>
      </LocaleProvider>
    </QueryClientProvider>
  );
  await view.until(() => wallet().status !== 'loading' && wallet().status !== 'connecting');
}

async function firstAccount() {
  await start();
  await act(async () => wallet().restoreLocalWallet(PHRASE, PIN));
  return wallet().activeAccount!;
}
async function derive(account: ListedAccount, name: string) {
  let result!: ListedAccount;
  await act(async () => {
    result = await wallet().addDerivedAccount(account.secretId!, name);
  });
  return result;
}
async function openAccounts() {
  await act(async () => core.openSheet({ name: 'accounts' }));
  await view!.until(() => Boolean(view!.query('[data-accounts-sheet]')));
}
async function edit(account: ListedAccount) {
  await openAccounts();
  const button = view!
    .all<HTMLButtonElement>('[data-accounts-sheet] button')
    .find((entry) => entry.getAttribute('aria-label') === `${A.editAccount}: ${account.name}`);
  expect(button).toBeDefined();
  await act(async () => button!.click());
  await view!.until(() => Boolean(view!.query('[data-account-details]')));
  expect(core.location.sheets.at(-1)?.at(-1)?.route).toEqual({
    name: 'accounts',
    page: accountEditPage(account),
  });
}
function buttonName(button: HTMLButtonElement): string {
  const content = button.cloneNode(true) as HTMLButtonElement;
  content.querySelectorAll('[aria-hidden="true"]').forEach((element) => element.remove());
  return content.textContent ?? '';
}

function phraseWords(): string[] {
  return view!
    .all('[data-account-secret] [data-ui="phrase-word"] > [aria-label]')
    .map((word) => word.textContent ?? '');
}

async function clickText(text: string, within: ParentNode = document) {
  const button = [...within.querySelectorAll<HTMLButtonElement>('button')].find(
    (entry) => buttonName(entry) === text
  );
  expect(button, text).toBeDefined();
  await act(async () => button!.click());
}
async function key(element: Element, value: string) {
  await act(async () => {
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
    );
  });
}
async function givePin(value = PIN) {
  await view!.until(() =>
    Boolean(document.querySelector('[data-view="proof"] [data-part="pin-field"]'))
  );
  for (const digit of value)
    await key(document.querySelector('[data-view="proof"] [data-part="pin-field"]')!, digit);
}
async function showRemoval(account: ListedAccount) {
  await edit(account);
  await clickText(A.remove, view!.container);
  await view!.until(
    () =>
      Boolean(document.querySelector('[data-ui="action-sheet-row"]')) ||
      Boolean(document.querySelector('[data-remove-account]'))
  );
  if (!document.querySelector('[data-remove-account]'))
    await act(async () =>
      (document.querySelector('[data-ui="action-sheet-row"]') as HTMLButtonElement).click()
    );
  await view!.until(() => Boolean(document.querySelector('[data-remove-account]')));
}
async function cancelRemoval() {
  const warning = document.querySelector('[data-remove-account]')!;
  await clickText('Cancel', warning.closest('[role="dialog"], [role="alertdialog"]')!);
  await view!.until(() => !document.querySelector('[data-remove-account]'));
  await act(async () => core.replace({ name: 'accounts' }));
}
async function restart() {
  await view!.unmount();
  view = null;
  current = null;
  window.history.replaceState(null, '', '/wallet/?screen=portfolio');
  await start();
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/wallet/?screen=portfolio');
  document.documentElement.setAttribute('data-interface', 'phone');
  onlineManager.setOnline(false);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  store = createMemoryStore();
  view = null;
  current = null;
  resetProofForTests();
});
afterEach(async () => {
  await view?.unmount();
  client.clear();
  onlineManager.setOnline(true);
  resetProofForTests();
  document.documentElement.removeAttribute('data-interface');
  vi.unstubAllGlobals();
});

async function switching_from_the_sheet_changes_the_portfolio_address() {
  const first = await firstAccount();
  const second = await derive(first, 'Spending');
  await act(async () => wallet().switchAccount(first.id));
  await openAccounts();
  expect(view!.all('[data-account-row]')).toHaveLength(2);
  await view!.click(`[data-sort-id="${second.id}"] [data-account-row] button`);
  await view!.until(() => core.location.sheets.length === 0 && wallet().address === second.address);
  expect(wallet().activeAccount?.id).toBe(second.id);
  expect(
    client
      .getQueryCache()
      .find({ queryKey: queryKeys.portfolio(first.address), exact: true })
      ?.getObserversCount()
  ).toBe(0);
  expect(
    client
      .getQueryCache()
      .find({ queryKey: queryKeys.portfolio(second.address), exact: true })
      ?.getObserversCount()
  ).toBe(1);
  expect(wallet().localState.activeId).toBe(second.id.slice(6));
  await restart();
  expect(wallet().activeAccount?.id).toBe(second.id);
  await act(async () => wallet().unlockLocalPin(PIN));
  expect(wallet().address).toBe(second.address);
}
test(
  switching_from_the_sheet_changes_the_portfolio_address.name,
  switching_from_the_sheet_changes_the_portfolio_address
);

async function locked_switch_opens_lock_then_switches() {
  const first = await firstAccount();
  const second = await derive(first, 'Savings');
  await act(async () => wallet().switchAccount(first.id));
  await openAccounts();
  await act(async () => wallet().lockLocal());
  await view!.click(`[data-sort-id="${second.id}"] [data-account-row] button`);
  await view!.until(() => Boolean(document.querySelector('[data-view="proof"]')));
  expect(wallet().address).toBe(first.address);
  expect(wallet().localState.locked).toBe(true);
  await givePin();
  await view!.until(() => wallet().address === second.address && core.location.sheets.length === 0);
  expect(wallet().status).toBe('ready');
  expect(wallet().localState.locked).toBe(false);
}
test(locked_switch_opens_lock_then_switches.name, locked_switch_opens_lock_then_switches);

async function rename_saves_on_enter() {
  const first = await firstAccount();
  const second = await derive(first, 'Spending');
  await act(async () => wallet().switchAccount(first.id));
  await edit(second);
  await view!.type('[data-account-details] input', '');
  await key(view!.query('[data-account-details] input')!, 'Enter');
  expect(view!.container.textContent).toContain(A.nameInvalid);
  expect(wallet().accounts.find((entry) => entry.id === second.id)?.name).toBe('Spending');
  await view!.type('[data-account-details] input', '  Daily spending  ');
  await key(view!.query('[data-account-details] input')!, 'Enter');
  await view!.until(
    () => wallet().accounts.find((entry) => entry.id === second.id)?.name === 'Daily spending'
  );
  expect(wallet().activeAccount?.id).toBe(first.id);
  expect(
    (await store.get<VaultIndex>(VAULT_INDEX_KEY))!.accounts.find(
      (entry) => entry.id === second.id.slice(6)
    )?.name
  ).toBe('Daily spending');
  await restart();
  expect(wallet().accounts.find((entry) => entry.id === second.id)?.name).toBe('Daily spending');
}
test(rename_saves_on_enter.name, rename_saves_on_enter);

async function reorder_by_keyboard() {
  const first = await firstAccount();
  const second = await derive(first, 'Hidden savings');
  const third = await derive(first, 'Spending');
  await act(async () => wallet().setAccountHidden(second.id, true));
  await openAccounts();
  expect(view!.all('[data-account-row]')).toHaveLength(2);
  await clickText(A.edit, view!.container);
  expect(view!.all('[data-account-row]')).toHaveLength(3);
  const handle = view!
    .all<HTMLButtonElement>('button')
    .find((entry) => entry.getAttribute('aria-label') === `${A.move}: ${third.name}`)!;
  handle.focus();
  await key(handle, 'ArrowUp');
  await key(handle, 'ArrowUp');
  expect(document.activeElement).toBe(handle);
  expect(view!.all('[data-sort-id]').map((entry) => entry.getAttribute('data-sort-id'))).toEqual([
    third.id,
    first.id,
    second.id,
  ]);
  await clickText(A.done, view!.container);
  await view!.until(() => !view!.query('[data-reorder-controls]'));
  expect(wallet().accounts.map((entry) => entry.id)).toEqual([third.id, first.id, second.id]);
  expect(wallet().accounts[2].hidden).toBe(true);
  await restart();
  expect(wallet().accounts.map((entry) => entry.id)).toEqual([third.id, first.id, second.id]);
  expect(wallet().accounts[2].hidden).toBe(true);
}
test(reorder_by_keyboard.name, reorder_by_keyboard);

async function remove_warns_by_kind() {
  const first = await firstAccount();
  const derived = await derive(first, 'Spending');
  let imported!: ListedAccount;
  let otherPhrase!: ListedAccount;
  await act(async () => {
    imported = await wallet().addKeyAccount(KEY, undefined, 'Imported');
  });
  await act(async () => {
    otherPhrase = await wallet().addPhraseAccount({ phrase: OTHER_PHRASE }, undefined, 'Savings');
  });
  await showRemoval(derived);
  expect(document.querySelector('[data-remove-account]')!.textContent).toContain(
    REMOVE_ACCOUNT_NOTE_MESSAGES.en.reAdd
  );
  expect(document.querySelector('[data-remove-account] input[type="checkbox"]')).toBeNull();
  await cancelRemoval();
  await showRemoval(imported);
  expect(document.querySelector('[data-remove-account]')!.textContent).toContain(A.keyLoss);
  expect(document.querySelector('[data-remove-account] input[type="checkbox"]')).not.toBeNull();
  await cancelRemoval();
  await showRemoval(otherPhrase);
  expect(document.querySelector('[data-remove-account]')!.textContent).toContain(A.phraseLoss);
  expect(document.querySelector('[data-remove-account]')!.textContent).not.toContain(A.deviceAgain);
  expect(wallet().accounts).toHaveLength(4);
}
test(remove_warns_by_kind.name, remove_warns_by_kind);

async function last_of_phrase_needs_the_backup_tick() {
  const first = await firstAccount();
  await showRemoval(first);
  const warning = document.querySelector('[data-remove-account]')!;
  expect(warning.textContent).toContain(A.phraseLoss);
  expect(warning.textContent).toContain(A.deviceAgain);
  const dialog = warning.closest('dialog, [role="dialog"], [role="alertdialog"]')!;
  const remove = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(
    (entry) => buttonName(entry) === REMOVE_ACCOUNT_NOTE_MESSAGES.en.remove
  )!;
  expect(remove.disabled).toBe(true);
  await act(async () => remove.click());
  expect(document.querySelector('[data-view="proof"]')).toBeNull();
  expect(wallet().accounts).toHaveLength(1);
  await act(async () => warning.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  expect(remove.disabled).toBe(false);
  await act(async () => remove.click());
  await givePin();
  await view!.until(() => wallet().accounts.length === 0);
  expect(await store.get(VAULT_INDEX_KEY)).toBeUndefined();
  expect(core.location.sheets.at(-1)?.at(-1)?.route).toEqual({ name: 'accounts' });
}
test(last_of_phrase_needs_the_backup_tick.name, last_of_phrase_needs_the_backup_tick);

async function hidingAnAccountUpdatesTheListAndKeepsItEditable() {
  const first = await firstAccount();
  const second = await derive(first, 'Savings');
  await edit(second);
  const toggle = view!.query<HTMLInputElement>('[data-account-details] input[type="checkbox"]')!;
  expect(toggle).not.toBeNull();
  await act(async () => toggle.click());
  await view!.until(
    () => wallet().accounts.find((entry) => entry.id === second.id)?.hidden === true
  );
  await act(async () => core.replace({ name: 'accounts' }));
  expect(view!.all('[data-account-row]')).toHaveLength(1);
  await clickText(A.showHidden, view!.container);
  expect(view!.all('[data-account-row]')).toHaveLength(2);
  expect(view!.container.textContent).toContain(A.hidden);
  await restart();
  expect(wallet().accounts.find((entry) => entry.id === second.id)?.hidden).toBe(true);
}
test(
  hidingAnAccountUpdatesTheListAndKeepsItEditable.name,
  hidingAnAccountUpdatesTheListAndKeepsItEditable
);

async function removingADerivedAccountKeepsItsPhraseAndReturnsToTheList() {
  const first = await firstAccount();
  const second = await derive(first, 'Spending');
  await showRemoval(second);
  const warning = document.querySelector('[data-remove-account]')!;
  expect(warning.querySelector('input[type="checkbox"]')).toBeNull();
  const dialog = warning.closest('dialog, [role="dialog"], [role="alertdialog"]')!;
  await clickText(REMOVE_ACCOUNT_NOTE_MESSAGES.en.remove, dialog);
  await givePin();
  await view!.until(() => wallet().accounts.length === 1);
  expect(wallet().activeAccount?.id).toBe(first.id);
  expect(core.location.sheets.at(-1)?.at(-1)?.route).toEqual({ name: 'accounts' });
  const index = await store.get<VaultIndex>(VAULT_INDEX_KEY);
  expect(index?.secrets.map((secret) => secret.id)).toEqual([first.secretId]);
  await view!.until(() => Boolean(view!.query('[data-accounts-sheet]')));
  expect(view!.all('[data-account-row]')).toHaveLength(1);
}
test(
  removingADerivedAccountKeepsItsPhraseAndReturnsToTheList.name,
  removingADerivedAccountKeepsItsPhraseAndReturnsToTheList
);

async function importedKeyRemovalRequiresItsBackupAndFreshProof() {
  const first = await firstAccount();
  let imported!: ListedAccount;
  await act(async () => {
    imported = await wallet().addKeyAccount(KEY, undefined, 'Imported');
  });
  await showRemoval(imported);
  const warning = document.querySelector('[data-remove-account]')!;
  const dialog = warning.closest('dialog, [role="dialog"], [role="alertdialog"]')!;
  const remove = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(
    (entry) => buttonName(entry) === REMOVE_ACCOUNT_NOTE_MESSAGES.en.remove
  )!;
  expect(remove.disabled).toBe(true);
  expect(warning.textContent).toContain(A.backupKey);
  await act(async () => warning.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await act(async () => remove.click());
  await view!.until(() => Boolean(document.querySelector('[data-view="proof"]')));
  expect(wallet().accounts).toHaveLength(2);
  await givePin();
  await view!.until(() => wallet().accounts.length === 1);
  expect(wallet().activeAccount?.id).toBe(first.id);
  expect((await store.get<VaultIndex>(VAULT_INDEX_KEY))?.secrets).toHaveLength(1);
}
test(
  importedKeyRemovalRequiresItsBackupAndFreshProof.name,
  importedKeyRemovalRequiresItsBackupAndFreshProof
);

async function theSecretViewReadsTheSelectedPhraseAndHidesOnBlur() {
  const first = await firstAccount();
  let second!: ListedAccount;
  await act(async () => {
    second = await wallet().addPhraseAccount({ phrase: OTHER_PHRASE }, undefined, 'Savings');
  });
  await edit(first);
  await clickText('Show recovery phrase', view!.container);
  await view!.until(() => Boolean(view!.query('[data-account-secret]')));
  const covered = phraseWords();
  expect(covered).not.toEqual(PHRASE.split(' '));
  await clickText(A.reveal, view!.container);
  await givePin();
  await view!.until(() => phraseWords().join(' ') === PHRASE);
  expect(wallet().activeAccount?.id).toBe(second.id);
  await act(async () => window.dispatchEvent(new Event('blur')));
  expect(phraseWords().join(' ')).not.toBe(PHRASE);
}
test(
  theSecretViewReadsTheSelectedPhraseAndHidesOnBlur.name,
  theSecretViewReadsTheSelectedPhraseAndHidesOnBlur
);

async function oneThreeAndTwelveAccountsKeepTheirOrderAndHiddenState() {
  const first = await firstAccount();
  await openAccounts();
  expect(view!.all('[data-account-row]')).toHaveLength(1);
  for (let index = 2; index <= 12; index += 1) {
    await derive(first, `Account ${index}`);
    if (index === 3) expect(view!.all('[data-account-row]')).toHaveLength(3);
  }
  expect(view!.all('[data-account-row]')).toHaveLength(12);
  const hidden = wallet().accounts[5];
  await act(async () => wallet().setAccountHidden(hidden.id, true));
  expect(view!.all('[data-account-row]')).toHaveLength(11);
  await clickText(A.showHidden, view!.container);
  expect(view!.all('[data-account-row]')).toHaveLength(12);
  expect(view!.all('[data-sort-id]').map((entry) => entry.getAttribute('data-sort-id'))).toEqual(
    wallet().accounts.map((account) => account.id)
  );
}
test(
  oneThreeAndTwelveAccountsKeepTheirOrderAndHiddenState.name,
  oneThreeAndTwelveAccountsKeepTheirOrderAndHiddenState
);
