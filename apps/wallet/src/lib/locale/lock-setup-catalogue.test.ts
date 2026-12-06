// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement as h, Fragment, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ts from 'typescript';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { generatePrivateKey } from 'viem/accounts';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { KonstaRoot } from '@/theme/KonstaRoot';
import type { WalletContextValue } from '@/wallet/WalletProvider';
import { preferencesRepository } from '@/platform/storage/repositories';
import { LockScreen, passkeyFailure } from '@/widgets/lock/LockScreen';
import { PinEntry } from '@/widgets/lock/PinEntry';
import { SetPinFlow } from '@/widgets/lock/SetPinFlow';
import { PasskeyOptIn } from '@/widgets/lock/PasskeyOptIn';
import { ProofHost, requestProof, resetProofForTests } from '@/widgets/lock/proof';
import { LOCK_WORDS, lockWords, useLockWords } from '@/widgets/lock/wording';
import { WORDING, setupWords, useSetupWords } from '@/widgets/walletSetup/wording';
import { describeFailure, existsNotice } from '@/widgets/walletSetup/errors';
import { RestoreEntry } from '@/widgets/walletSetup/RestoreEntry';
import { ImportKey } from '@/widgets/walletSetup/ImportKey';
import { DoneStep, PinStep } from '@/widgets/walletSetup/FinishSteps';
import { PhraseShown } from '@/widgets/walletSetup/PhraseSteps';
import { WalletSetup } from '@/widgets/walletSetup/WalletSetup';
import { Welcome } from '@/components/onboarding/Welcome';
import { EmbeddedSignIn } from '@/components/onboarding/EmbeddedSignIn';
import { Onboarding } from '@/components/onboarding/Onboarding';
import { onboardingExtras, useOnboardingCopy } from '@/components/onboarding/onboarding-copy';
import { signInDraftRepository } from '@/components/onboarding/sign-in-state';
import { MESSAGE_CATALOGS } from './messages';
import { SUPPORTED_LOCALES, type Locale } from './index';

const wallet = vi.hoisted(() => ({ current: {} as Partial<WalletContextValue> }));
vi.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => wallet.current,
  useWalletState: () => ({ activeAccount: null }),
}));
vi.mock('@/components/nav/DesktopHeader', () => ({ DesktopHeader: () => null }));
vi.mock('@/components/nav/DesktopFooter', () => ({ DesktopFooter: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement;
let changeLocale: (locale: Locale) => void;
const noop = () => {};
const frame = { host: 'first-run', steps: { current: 1, total: 3 } } as const;

beforeEach(() => {
  signInDraftRepository.remove();
  preferencesRepository.write({ ...preferencesRepository.read(), language: 'en' });
  document.documentElement.dataset.interface = 'phone';
  wallet.current = {
    status: 'locked',
    mode: 'local',
    busy: false,
    error: null,
    configError: null,
    localAvailable: true,
    embeddedAvailable: true,
    embeddedLock: null,
    hasLocalWallet: true,
    accounts: [],
    injected: [],
    localIdleMinutes: 15,
    localState: {
      hasWallet: true,
      accounts: [],
      activeId: null,
      address: null,
      kind: 'phrase',
      hasPasskey: false,
      locked: true,
      waitSeconds: 0,
    },
    pinFormat: () => 'six',
    refreshLocalState: vi.fn(async () => undefined),
    unlockLocalPin: vi.fn(async () => {
      throw new Error('Unexpected response details');
    }),
    connectLocal: vi.fn(async () => undefined),
  };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
    resetProofForTests();
  });
  root = undefined;
  host.remove();
  signInDraftRepository.remove();
  preferencesRepository.write({ ...preferencesRepository.read(), language: 'en' });
});

function LocaleControl() {
  changeLocale = useLocale().setLocale;
  return null;
}

function WordsProbe() {
  const lock = useLockWords();
  const setup = useSetupWords();
  const onboarding = useOnboardingCopy();
  return h(
    'output',
    { 'data-copy': '' },
    [
      lock.lock.enterPin,
      lock.pin.fieldLabel(2, 6),
      lock.pin.fieldLabel(2, null),
      lock.pin.waiting('0:30'),
      setup.stepLabel(2, 3),
      setup.wordLabel(12),
      setup.confirmNeed(1),
      setup.confirmNeed(2),
      setup.doneIdle(15),
      setup.accountAdded('Savings'),
      onboarding.protectDevice,
    ].join('\n')
  );
}

function Views() {
  const words = useLockWords();
  return h(
    Fragment,
    null,
    h(WordsProbe),
    h(LockScreen, { custody: 'local', onAttempt: noop }),
    h(PinEntry, {
      value: '',
      onChange: noop,
      length: 6,
      label: words.lock.enterPin,
      keypad: 'always',
    }),
    h(SetPinFlow, { onDone: noop, presentation: 'bare' }),
    h(PasskeyOptIn, { onDone: noop, onSkip: noop, presentation: 'bare' }),
    h(RestoreEntry, {
      frame,
      count: 12,
      words: Array<string>(12).fill(''),
      onCount: noop,
      onWords: noop,
      onSubmit: noop,
      onUnlock: noop,
      failure: null,
      busy: false,
    }),
    h(ImportKey, {
      frame,
      value: '',
      onValue: noop,
      onSubmit: noop,
      onUnlock: noop,
      failure: null,
      busy: false,
    }),
    h(DoneStep, { frame, subject: 'phrase', idleMinutes: 15, onOpen: noop }),
    h(Welcome, {
      embeddedAvailable: false,
      configError: 'Unexpected configuration details',
      selfCustodyAvailable: true,
      busy: false,
      error: 'Unexpected connection details',
      onEmbedded: noop,
      onSelfCustody: noop,
    }),
    h(EmbeddedSignIn, { onBack: noop }),
    h(ProofHost)
  );
}

async function mount(locale?: Locale, children: ReactNode = h(Views)) {
  if (locale) preferencesRepository.write({ ...preferencesRepository.read(), language: locale });
  await act(async () => {
    root!.render(
      h(KonstaRoot, null, locale ? h(LocaleProvider, null, h(LocaleControl), children) : children)
    );
  });
}

test.each(SUPPORTED_LOCALES)(
  '%s supplies every entry sentence and preserves placeholders',
  (locale) => {
    const english = MESSAGE_CATALOGS.en.entry;
    const translated = MESSAGE_CATALOGS[locale].entry;
    const invariant = new Set([
      'lock_lock_brand',
      'onboarding_emailPlaceholder',
      'onboarding_google',
      'onboarding_discord',
      'onboarding_github',
      'onboarding_apple',
      'onboarding_twitter',
    ]);
    expect(Object.keys(translated).sort()).toEqual(Object.keys(english).sort());
    for (const key of Object.keys(english) as (keyof typeof english)[]) {
      expect(translated[key].trim(), `${locale}.${key}`).not.toBe('');
      expect((translated[key].match(/\{\w+\}/g) ?? []).sort(), `${locale}.${key}`).toEqual(
        (english[key].match(/\{\w+\}/g) ?? []).sort()
      );
      if (locale !== 'en' && !invariant.has(key)) {
        expect(translated[key], `${locale}.${key}`).not.toBe(english[key]);
      }
    }
  }
);

test.each(SUPPORTED_LOCALES)(
  '%s renders lock, PIN, passkey, setup and first-run wording',
  async (locale) => {
    await mount(locale);
    const catalog = MESSAGE_CATALOGS[locale];
    const lock = lockWords(catalog.entry);
    const setup = setupWords(catalog.entry);
    const onboarding = onboardingExtras(catalog.entry);
    for (const line of [
      lock.lock.enterPin,
      lock.lock.forgotPin,
      lock.setPin.createTitle,
      lock.passkey.title,
      setup.restoreTitle,
      setup.importTitle,
      setup.doneTitle,
      setup.doneIdle(15),
      onboarding.embeddedUnconfigured,
      catalog.onboarding.signInTitle,
      catalog.onboarding.walletNotConnected,
    ])
      expect(host.textContent).toContain(line);
    expect(host.textContent).not.toContain('Unexpected configuration details');
    expect(host.textContent).not.toContain('Unexpected connection details');
    expect(
      host.querySelector('[data-view="setup-restore"] input')?.getAttribute('aria-label')
    ).toBe(setup.wordLabel(1));
    expect(host.querySelector('[data-ui="keypad"]')?.parentElement?.dir).toBe('ltr');
    expect(document.documentElement.dir).toBe(locale === 'ar' ? 'rtl' : 'ltr');
    const pin = host.querySelector('[data-view="lock"] [data-part="pin-field"]')!;
    for (const key of '593827') {
      await act(async () =>
        pin.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      );
    }
    expect(wallet.current.unlockLocalPin).toHaveBeenCalledWith('593827');
    expect(host.textContent).toContain(lock.pin.failed);
    expect(host.textContent).not.toContain('Unexpected response details');
    let proof: ReturnType<typeof requestProof>;
    await act(async () => {
      proof = requestProof('reveal-phrase');
    });
    expect(document.body.textContent).toContain(lock.proof.title);
    expect(document.body.textContent).toContain(lock.proof.reasons['reveal-phrase']);
    await act(async () => resetProofForTests());
    await expect(proof!).resolves.toBeNull();
  }
);

test('standalone views use the original English wording without a locale provider', async () => {
  await mount();
  expect(host.textContent).toContain(LOCK_WORDS.setPin.createTitle);
  expect(host.textContent).toContain(WORDING.restoreTitle);
  expect(host.textContent).toContain('Protect this device with a PIN');
  expect(host.querySelector('[data-copy]')?.textContent).toContain('PIN, 2 of 6 digits entered');
  expect(host.querySelector('[data-copy]')?.textContent).toContain('Step 2 of 3');
});

test.each([undefined, ...SUPPORTED_LOCALES])(
  '%s keeps the private key first and allows import without an account name',
  async (locale) => {
    const onSubmit = vi.fn();
    function ImportForm() {
      const [value, onValue] = useState('');
      return h(ImportKey, {
        frame,
        value,
        onValue,
        onSubmit: () => onSubmit(value),
        onUnlock: noop,
        failure: null,
        busy: false,
      });
    }
    await mount(locale, h(ImportForm));
    const key = host.querySelector('input')!;
    expect(key.hasAttribute('data-key-field')).toBe(true);
    const action = host.querySelector<HTMLButtonElement>('[data-setup-main]')!;
    const actionLabel = () => {
      const visible = action.cloneNode(true) as HTMLElement;
      visible.querySelectorAll('[aria-hidden="true"], .invisible').forEach((node) => node.remove());
      return visible.textContent?.trim();
    };
    const words = setupWords(MESSAGE_CATALOGS[locale ?? 'en'].entry);
    expect(action.disabled).toBe(true);
    expect(actionLabel()).toBe(words.importNeed);

    const privateKey = generatePrivateKey();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        key,
        privateKey
      );
      key.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(key.value).toBe(privateKey);
    expect(host.querySelector<HTMLInputElement>('input:not([data-key-field])')!.value).toBe('');
    expect(action.disabled).toBe(false);
    expect(actionLabel()).toBe(words.importAction);
    await act(async () => action.click());
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(privateKey);
  }
);

test('mounted views follow locale changes and Arabic direction', async () => {
  await mount('en');
  await act(async () => changeLocale('ar'));
  expect(document.documentElement.dir).toBe('rtl');
  expect(host.querySelector('[data-view="set-pin"] h2')?.textContent).toBe(
    MESSAGE_CATALOGS.ar.entry.lock_setPin_createTitle
  );
  expect(host.querySelector('[data-copy]')?.textContent).toContain(
    setupWords(MESSAGE_CATALOGS.ar.entry).confirmNeed(2)
  );
  await act(async () => changeLocale('ja'));
  expect(document.documentElement.dir).toBe('ltr');
  expect(host.querySelector('[data-view="setup-restore"] h1')?.textContent).toBe(
    MESSAGE_CATALOGS.ja.entry.setup_restoreTitle
  );
});

test('a retained PIN error follows every language without another unlock attempt', async () => {
  wallet.current = {
    ...wallet.current,
    unlockLocalPin: vi.fn(async () => {
      throw { code: 'PIN_REFUSED', message: 'Unexpected response details' };
    }),
  };
  await mount('en', h(LockScreen, { custody: 'local', onAttempt: noop }));
  const pin = host.querySelector('[data-part="pin-field"]')!;
  for (const key of '593827') {
    await act(async () => pin.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  }
  for (const locale of SUPPORTED_LOCALES) {
    await act(async () => changeLocale(locale));
    expect(host.querySelector('[data-part="pin-line"]')?.textContent).toBe(
      MESSAGE_CATALOGS[locale].entry.lock_pin_wrong
    );
    expect(document.documentElement.dir).toBe(locale === 'ar' ? 'rtl' : 'ltr');
  }
  expect(wallet.current.unlockLocalPin).toHaveBeenCalledTimes(1);
});

test('an unlock failure uses the language selected while the request was pending', async () => {
  let reject!: (cause: unknown) => void;
  wallet.current = {
    ...wallet.current,
    unlockLocalPin: vi.fn(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail;
        })
    ),
  };
  await mount('en', h(LockScreen, { custody: 'local', onAttempt: noop }));
  const pin = host.querySelector('[data-part="pin-field"]')!;
  for (const key of '593827') {
    await act(async () => pin.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  }
  expect(wallet.current.unlockLocalPin).toHaveBeenCalledTimes(1);
  await act(async () => changeLocale('ar'));
  await act(async () => reject(new Error('Unexpected response details')));
  expect(host.querySelector('[data-part="pin-line"]')?.textContent).toBe(
    MESSAGE_CATALOGS.ar.entry.lock_pin_failed
  );
  expect(host.textContent).not.toContain('Unexpected response details');
});

test('proof errors follow the language while the same proof request stays open', async () => {
  await mount('en', h(ProofHost));
  let pending!: ReturnType<typeof requestProof>;
  await act(async () => {
    pending = requestProof('reveal-key', { previousError: { code: 'PIN_REFUSED' } });
  });
  for (const locale of SUPPORTED_LOCALES) {
    await act(async () => changeLocale(locale));
    expect(document.querySelector('[data-view="proof"] [data-part="pin-line"]')?.textContent).toBe(
      MESSAGE_CATALOGS[locale].entry.lock_pin_wrong
    );
  }
  await act(async () => resetProofForTests());
  await expect(pending).resolves.toBeNull();
});

test('setup notices keep their meaning when the language changes', async () => {
  const failure = describeFailure({ code: 'SESSION_LOCKED' }, 'phrase');
  if (failure.kind !== 'message') throw new Error('A setup notice is required');
  const props = { frame, onUnlock: noop, failure, busy: false };
  await mount(
    'en',
    h(
      Fragment,
      null,
      h(RestoreEntry, {
        ...props,
        count: 12,
        words: Array<string>(12).fill(''),
        onCount: noop,
        onWords: noop,
        onSubmit: noop,
      }),
      h(ImportKey, { ...props, value: '', onValue: noop, onSubmit: noop }),
      h(PhraseShown, {
        ...props,
        words: null,
        count: 12,
        onCount: noop,
        onContinue: noop,
        wroteDown: false,
        onWroteDown: noop,
      }),
      h(PinStep, { ...props, deviceLock: true, onPin: async () => undefined })
    )
  );
  for (const locale of SUPPORTED_LOCALES) {
    await act(async () => changeLocale(locale));
    const words = setupWords(MESSAGE_CATALOGS[locale].entry);
    for (const view of ['setup-restore', 'setup-import', 'setup-phrase', 'setup-device-pin']) {
      const content = host.querySelector(`[data-view="${view}"]`)?.textContent;
      expect(content).toContain(words.errorLockedTitle);
      expect(content).toContain(`${words.nothingChanged} ${words.errorLockedBody}`);
      expect(content).toContain(words.unlockIt);
      if (locale !== 'en') expect(content).not.toContain(WORDING.errorLockedTitle);
    }
  }
});

test('a delayed phrase failure follows the current language without restarting setup', async () => {
  let reject!: (cause: unknown) => void;
  wallet.current = {
    ...wallet.current,
    generateLocalPhrase: vi.fn(
      () =>
        new Promise<string>((_, fail) => {
          reject = fail;
        })
    ),
  };
  await mount(
    'en',
    h(WalletSetup, {
      flow: 'create',
      host: 'first-run',
      onDone: noop,
      onCancel: noop,
    })
  );
  await act(async () => changeLocale('fr'));
  await act(async () => reject(new Error('Unexpected response details')));
  expect(host.textContent).toContain(MESSAGE_CATALOGS.fr.entry.setup_errorUnknownTitle);
  expect(host.textContent).not.toContain('Unexpected response details');
  await act(async () => changeLocale('ko'));
  expect(host.textContent).toContain(MESSAGE_CATALOGS.ko.entry.setup_errorUnknownTitle);
  expect(wallet.current.generateLocalPhrase).toHaveBeenCalledTimes(1);
});

test('a sign-in failure follows the current language after sending a code', async () => {
  let reject!: (cause: unknown) => void;
  wallet.current = {
    ...wallet.current,
    sendEmailCode: vi.fn(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail;
        })
    ),
  };
  await mount('en', h(EmbeddedSignIn, { onBack: noop }));
  const email = host.querySelector<HTMLInputElement>('#signin-email')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      email,
      'person@example.com'
    );
    email.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () =>
    email.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
      })
    )
  );
  expect(wallet.current.sendEmailCode).toHaveBeenCalledWith('person@example.com');
  await act(async () => changeLocale('ja'));
  await act(async () =>
    reject({ code: 'over_email_send_rate_limit', message: 'Unexpected response details' })
  );
  for (const locale of SUPPORTED_LOCALES) {
    await act(async () => changeLocale(locale));
    expect(host.querySelector('#signin-error')?.textContent).toBe(
      MESSAGE_CATALOGS[locale].entry.onboarding_tooManyRequests
    );
  }
  expect(wallet.current.sendEmailCode).toHaveBeenCalledTimes(1);
  expect(host.textContent).not.toContain('Unexpected response details');
});

test('provider failures become catalogue sentences without exposing their details', async () => {
  await mount('es');
  const pin = host.querySelector('[data-view="lock"] [data-part="pin-field"]')!;
  for (const key of '593827') {
    await act(async () => pin.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  }
  expect(wallet.current.unlockLocalPin).toHaveBeenCalledWith('593827');
  expect(host.textContent).toContain(MESSAGE_CATALOGS.es.entry.lock_pin_failed);
  expect(host.textContent).not.toContain('Unexpected response details');
  for (const locale of SUPPORTED_LOCALES) {
    const words = setupWords(MESSAGE_CATALOGS[locale].entry);
    for (const code of [
      'PIN_REFUSED',
      'PROOF_REQUIRED',
      'PIN_WAITING',
      'SESSION_LOCKED',
      'VAULT_REFUSED',
      'invalid_phrase',
      'NOT_AVAILABLE',
      'STORE_UNAVAILABLE',
      'UNSUPPORTED',
      'UNKNOWN',
    ]) {
      const failure = describeFailure(
        { code, message: 'Unexpected response details' },
        'phrase',
        words
      );
      expect(failure.kind).toBe('message');
      if (failure.kind === 'message') {
        expect(failure.title).not.toBe('Unexpected response details');
        expect(Object.values(words)).toContain(failure.title);
      }
    }
    expect(existsNotice(words).title).toBe(words.errorExistsTitle);
    expect(
      passkeyFailure(
        new Error('Unexpected response details'),
        0,
        lockWords(MESSAGE_CATALOGS[locale].entry).lock
      ).line
    ).toBe(MESSAGE_CATALOGS[locale].entry.lock_lock_passkeyError);
  }
});

test('embedded setup uses a catalogue reason for a provider error', async () => {
  wallet.current = {
    ...wallet.current,
    status: 'signed-out',
    mode: null,
    error: 'Unexpected response details',
  };
  preferencesRepository.write({ ...preferencesRepository.read(), language: 'fr' });
  await act(async () =>
    root!.render(
      h(
        KonstaRoot,
        null,
        h(
          LocaleProvider,
          null,
          h<NonNullable<Parameters<typeof Onboarding>[0]>>(Onboarding, {
            initialStep: 'embedded-setup',
          })
        )
      )
    )
  );
  expect(host.textContent).toContain(MESSAGE_CATALOGS.fr.entry.onboarding_setupReason);
  expect(host.textContent).not.toContain('Unexpected response details');
});

const viewPaths = [
  'widgets/lock/LockGate.tsx',
  'widgets/lock/LockScreen.tsx',
  'widgets/lock/PasskeyOptIn.tsx',
  'widgets/lock/PinEntry.tsx',
  'widgets/lock/SetPinFlow.tsx',
  'widgets/lock/proof.tsx',
  'widgets/walletSetup/AddOrConnect.tsx',
  'widgets/walletSetup/FinishSteps.tsx',
  'widgets/walletSetup/ImportKey.tsx',
  'widgets/walletSetup/PhraseSteps.tsx',
  'widgets/walletSetup/Prompts.tsx',
  'widgets/walletSetup/RestoreEntry.tsx',
  'widgets/walletSetup/SetupFrame.tsx',
  'widgets/walletSetup/WalletSetup.tsx',
  'components/onboarding/EmbeddedSignIn.tsx',
  'components/onboarding/Onboarding.tsx',
  'components/onboarding/SelfCustodyOptions.tsx',
  'components/onboarding/StatusPage.tsx',
  'components/onboarding/Welcome.tsx',
];

test('entry views contain no user-visible literals outside the catalogue', () => {
  const visibleAttributes =
    /^(aria-label|aria-roledescription|title|label|placeholder|alt|description|message|busyLabel|closeLabel|cancelLabel)$/;
  const english = new Set(Object.values(MESSAGE_CATALOGS.en.entry));
  const violations: string[] = [];
  for (const path of viewPaths) {
    const file = resolve(process.cwd(), 'src', path);
    const source = ts.createSourceFile(
      path,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    );
    function visit(node: ts.Node) {
      if (ts.isJsxText(node) && /[\p{L}]/u.test(node.text))
        violations.push(`${path}: ${node.text.trim()}`);
      if (
        ts.isJsxAttribute(node) &&
        visibleAttributes.test(node.name.getText(source)) &&
        node.initializer &&
        ts.isStringLiteral(node.initializer) &&
        node.initializer.text.trim()
      ) {
        violations.push(`${path}: ${node.initializer.text}`);
      }
      if (ts.isStringLiteral(node) && english.has(node.text))
        violations.push(`${path}: ${node.text}`);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  expect(violations).toEqual([]);
});

test('wording adapters only reference keys present in all ten catalogues', () => {
  const keys = new Set<string>();
  for (const path of [
    'widgets/lock/wording.ts',
    'widgets/walletSetup/wording.ts',
    'components/onboarding/onboarding-copy.ts',
  ]) {
    const source = ts.createSourceFile(
      path,
      readFileSync(resolve(process.cwd(), 'src', path), 'utf8'),
      ts.ScriptTarget.Latest,
      true
    );
    function visit(node: ts.Node) {
      if (ts.isPropertyAccessExpression(node) && node.expression.getText(source) === 'messages')
        keys.add(node.name.text);
      if (
        ts.isElementAccessExpression(node) &&
        node.expression.getText(source) === 'messages' &&
        ts.isStringLiteral(node.argumentExpression)
      )
        keys.add(node.argumentExpression.text);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  expect([...keys].sort()).toEqual(Object.keys(MESSAGE_CATALOGS.en.entry).sort());
  for (const locale of SUPPORTED_LOCALES)
    for (const key of keys) {
      expect(MESSAGE_CATALOGS[locale].entry).toHaveProperty(key);
    }
});
