// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { REMOVE_ACCOUNT_NOTE_MESSAGES } from '@/lib/locale/remove-account-note-messages';
import { preferencesRepository } from '@/platform/storage/repositories';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import type { ListedAccount } from '@/wallet/WalletProvider';
import { ACCOUNT_WORDS as A } from './accountFacts';
import { RemoveAccountFlow, accountRemovalWarning } from './RemoveAccountFlow';

let layout: 'phone' | 'desktop';
let view: Mounted | undefined;
let changeLocale: (locale: Locale) => void;
const removeAccount = vi.fn();
const onClose = vi.fn();
const onRemoved = vi.fn();

vi.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ removeAccount }) }));
vi.mock('@/widgets/lock', () => ({ useProof: () => vi.fn() }));
vi.mock('@/widgets/shell/useShell', () => ({
  useShell: () => ({ interface: layout, hold: () => () => {}, toast: vi.fn() }),
}));

const derived: ListedAccount = {
  id: 'local:second',
  mode: 'local',
  address: `0x${'2'.repeat(40)}`,
  name: 'Account 2',
  secretId: 'phrase',
  kind: 'phrase',
  path: "m/44'/60'/0'/0/1",
  hidden: false,
  lastOfSecret: false,
};
const cases = [
  {
    label: 'derived account',
    account: derived,
    message: 'This account can be re-added from your recovery phrase',
    backup: false,
  },
  {
    label: 'last phrase account',
    account: { ...derived, lastOfSecret: true },
    message: A.phraseLoss,
    backup: true,
  },
  {
    label: 'imported key',
    account: { ...derived, kind: 'single-key' as const, path: null, lastOfSecret: true },
    message: A.keyLoss,
    backup: true,
  },
];

function LocaleControl() {
  changeLocale = useLocale().setLocale;
  return null;
}

beforeEach(() => {
  layout = 'phone';
  vi.clearAllMocks();
  preferencesRepository.update((current) => ({ ...current, language: 'en' }));
});

afterEach(async () => {
  await view?.unmount();
  view = undefined;
  preferencesRepository.update((current) => ({ ...current, language: 'en' }));
});

async function open(account = derived, locale: Locale = 'en') {
  preferencesRepository.update((current) => ({ ...current, language: locale }));
  view = await mount(
    <LocaleProvider>
      <LocaleControl />
      <RemoveAccountFlow
        open
        account={account}
        lastOnDevice={false}
        onClose={onClose}
        onRemoved={onRemoved}
      />
    </LocaleProvider>
  );
}

async function click(selector: string) {
  const button = document.querySelector<HTMLButtonElement>(selector);
  expect(button).not.toBeNull();
  await act(async () => button!.click());
}

test.each(cases)(
  'phone explains the $label on the first sheet and second dialog',
  async ({ account, message, backup }) => {
    await open(account);
    const head = document.querySelector('[data-ui="action-sheet-head"]');
    expect(head?.querySelector('h2')?.textContent).toBe('Remove account?');
    expect(head?.querySelector('p')?.textContent).toBe(message);
    expect(document.querySelector('[data-ui="action-sheet-row"]')?.textContent).toBe('Remove');
    expect(document.querySelector('[data-ui="action-sheet-cancel"]')?.textContent).toBe('Cancel');
    expect(document.querySelector('[data-remove-account]')).toBeNull();
    await click('[data-ui="action-sheet-row"]');
    const body = document.querySelector('[data-remove-account]');
    expect(body?.textContent).toContain(message);
    expect(body?.closest('[role="dialog"]')?.textContent).toContain('Remove account? (Account 2)');
    expect(body?.querySelector('input[type="checkbox"]') !== null).toBe(backup);
    expect(removeAccount).not.toHaveBeenCalled();
  }
);

test.each(cases)(
  'desktop explains the $label and preserves backup requirements',
  async ({ account, message, backup }) => {
    layout = 'desktop';
    await open(account);
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.querySelector('h2')?.textContent).toBe('Remove account? (Account 2)');
    expect(dialog?.querySelector('[data-remove-account]')?.textContent).toContain(message);
    expect(dialog?.querySelector<HTMLButtonElement>('[data-overlay-action]')?.disabled).toBe(
      backup
    );
    expect(document.querySelector('[data-ui="action-sheet-head"]')).toBeNull();
  }
);

test('Cancel closes the first confirmation without removing the account', async () => {
  await open();
  await click('[data-ui="action-sheet-cancel"]');
  expect(document.querySelector('[data-ui="action-sheet-head"]')).toBeNull();
  expect(onClose).toHaveBeenCalledOnce();
  expect(removeAccount).not.toHaveBeenCalled();
  expect(onRemoved).not.toHaveBeenCalled();
});

test.each(SUPPORTED_LOCALES)(
  'uses the active %s explanation on all confirmation surfaces',
  async (locale) => {
    await open(derived, locale);
    const words = REMOVE_ACCOUNT_NOTE_MESSAGES[locale];
    expect(document.querySelector('[data-ui="action-sheet-head"] p')?.textContent).toBe(
      words.reAdd
    );
    await click('[data-ui="action-sheet-row"]');
    expect(document.querySelector('[data-remove-account]')?.textContent).toContain(words.reAdd);
    await view!.unmount();
    view = undefined;
    layout = 'desktop';
    await open(derived, locale);
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(words.reAdd);
    for (const { account } of cases.slice(1)) {
      expect(accountRemovalWarning(account, false, locale).message).toBe(
        account.kind === 'single-key' ? words.keyLoss : words.phraseLoss
      );
    }
  }
);

test('updates the visible explanation when the locale changes', async () => {
  await open();
  await act(async () => changeLocale('es'));
  expect(document.querySelector('[data-ui="action-sheet-head"] p')?.textContent).toBe(
    'Puedes volver a añadir esta cuenta con tu frase de recuperación'
  );
  expect(document.querySelector('[data-ui="action-sheet-cancel"]')?.textContent).toBe('Cancelar');
});
