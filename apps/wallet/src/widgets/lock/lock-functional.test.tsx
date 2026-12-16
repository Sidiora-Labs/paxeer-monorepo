// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryStore, type WalletStore } from '@/lib/wallet/v2/store';
import { VaultError } from '@/lib/wallet/v2/vault';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { clearPinFormat } from '@/platform/storage/pin-format';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { EMAIL, EMAIL_CODE, startGateway, type TestGateway } from '@/wallet/test/gateway';
import { PinStep } from '@/widgets/walletSetup/FinishSteps';
import { describeFailure } from '@/widgets/walletSetup/errors';
import { WORDING } from '@/widgets/walletSetup/wording';
import { collectPaletteItems } from '@/widgets/shell/desktop/palette/registry';
import { LockGate } from './LockGate';
import { PinEntry } from './PinEntry';
import { LockScreen, passkeyFailure } from './LockScreen';
import { requestPasskeyProof } from './PasskeyOptIn';
import { accountHasPasskey } from './provider-gaps';
import { ProofHost, requestProof, resetProofForTests } from './proof';
import { clearSixDigitPinMarker } from './pin-marker';
import { buttonByText, cleanup, click, flush, key, render } from './test-kit';

const PIN = '593827';
const LONG_PIN = '5938274';
const PHRASE = `${'test '.repeat(11)}junk`;
let current: WalletContextValue | null;
let store: WalletStore;
let now: number;
let gateway: TestGateway | undefined;

function Probe() {
  const wallet = useWallet();
  useLayoutEffect(() => {
    current = wallet;
  });
  return null;
}

function wallet(): WalletContextValue {
  if (!current) throw new Error('Wallet context is required');
  return current;
}

function field() {
  const fields = document.querySelectorAll<HTMLElement>('[data-part=pin-field]');
  const node = fields.item(fields.length - 1);
  if (!node) throw new Error('PIN entry is required');
  return node;
}

async function mount(
  children: ReactNode = (
    <LockGate>
      <p data-portfolio="">Portfolio</p>
    </LockGate>
  ),
  embedded = false
) {
  await render(
    <LocaleProvider>
      <WalletProvider
        config={embedded ? gateway!.config : null}
        identity={embedded ? undefined : null}
        identityStorage={sessionStorage}
        local={{ store, now: () => now }}
      >
        <Probe />
        {children}
      </WalletProvider>
    </LocaleProvider>
  );
  await vi.waitFor(() => expect(wallet().status).not.toBe('loading'));
}

async function createAndLock(pin = PIN) {
  await mount();
  await act(async () => wallet().createLocalWallet(PHRASE, pin));
  await act(async () => wallet().lockLocal());
  expect(wallet().status).toBe('locked');
}

async function enter(value: string) {
  for (const digit of value) await key(field(), digit);
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  current = null;
  gateway = undefined;
  store = createMemoryStore();
  now = 1000;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '');
  document.documentElement.dataset.interface = 'desktop';
  document.documentElement.dataset.platform = 'ios';
  clearPinFormat();
  clearSixDigitPinMarker();
  resetProofForTests();
});

afterEach(async () => {
  await cleanup();
  await gateway?.close();
  resetProofForTests();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-interface');
  document.documentElement.removeAttribute('data-platform');
});

async function desktop_lock_with_unknown_length_shows_an_Unlock_button_that_submits() {
  await createAndLock(LONG_PIN);
  const button = buttonByText('Unlock')!;
  expect(button).toBeDefined();
  expect(button.disabled).toBe(true);
  await enter('59382');
  expect(button.disabled).toBe(true);
  await enter('74');
  expect(button.disabled).toBe(false);
  await click(button);
  await vi.waitFor(() => {
    expect(wallet().status).toBe('ready');
    expect(document.querySelector('[data-view=lock]')).toBeNull();
  });
  expect(document.querySelector('[data-portfolio]')?.textContent).toBe('Portfolio');
}

async function desktop_Enter_submits_the_same_variable_length_PIN() {
  await createAndLock(LONG_PIN);
  await enter(LONG_PIN);
  await key(field(), 'Enter');
  await vi.waitFor(() => {
    expect(wallet().status).toBe('ready');
    expect(document.querySelector('[data-view=lock]')).toBeNull();
  });
}

async function desktop_variable_PIN_has_a_Continue_button() {
  let submitted: string | null = null;
  function ContinueEntry() {
    const [value, setValue] = useState('');
    return (
      <PinEntry
        value={value}
        onChange={setValue}
        onComplete={(pin) => {
          submitted = pin;
        }}
        length={12}
        minLength={6}
        label="PIN"
      />
    );
  }
  await render(<ContinueEntry />);
  const button = buttonByText('Continue')!;
  expect(button.disabled).toBe(true);
  await enter(LONG_PIN);
  expect(button.disabled).toBe(false);
  await click(button);
  expect(submitted).toBe(LONG_PIN);
}

async function desktop_fixed_PIN_keeps_the_passkey_choice_without_a_keypad() {
  let presses = 0;
  await render(
    <PinEntry
      value=""
      onChange={() => undefined}
      length={6}
      label="PIN"
      passkey={{
        label: 'Use passkey',
        onPress: () => {
          presses += 1;
        },
      }}
    />
  );
  expect(document.querySelector('[data-ui=keypad]')).toBeNull();
  await click(buttonByText('Use passkey'));
  expect(presses).toBe(1);
}

async function reload_lock_shows_six_dots_and_unlocks_on_the_sixth_digit() {
  for (const ui of ['phone', 'desktop'] as const) {
    document.documentElement.dataset.interface = ui;
    await createAndLock();
    clearSixDigitPinMarker();
    await cleanup();
    await mount();
    expect(wallet().status).toBe('locked');
    expect(wallet().pinFormat()).toBe('six');
    expect(document.querySelector('[data-part=pin-dots]')?.children).toHaveLength(6);
    await enter(PIN.slice(0, 5));
    expect(wallet().status).toBe('locked');
    await enter(PIN.slice(5));
    await vi.waitFor(() => {
      expect(wallet().status).toBe('ready');
      expect(document.querySelector('[data-view=lock]')).toBeNull();
    });
    await cleanup();
    localStorage.clear();
    store = createMemoryStore();
  }
}

async function setup_lock_completes_six_digits_without_a_page_reload() {
  await createAndLock();
  expect(document.querySelector('[data-part=pin-dots]')?.children).toHaveLength(6);
  await enter(PIN);
  await vi.waitFor(() => {
    expect(wallet().status).toBe('ready');
    expect(document.querySelector('[data-view=lock]')).toBeNull();
  });
}

async function rejected_PINs_show_the_provider_wait_and_disable_entry() {
  await createAndLock();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await enter('684729');
    await vi.waitFor(() => expect(field().getAttribute('aria-busy')).toBeNull());
    if (attempt < 4)
      expect(document.querySelector('[data-part=pin-line]')?.textContent).toBe(
        'Wrong PIN. Try again.'
      );
  }
  expect(wallet().localState.waitSeconds).toBe(30);
  expect(field().getAttribute('aria-disabled')).toBe('true');
  expect(document.querySelector('[data-part=pin-line]')?.textContent).toBe(
    'Too many attempts. Try again in 0:30.'
  );
  await enter(PIN);
  expect(wallet().status).toBe('locked');
  expect(field().getAttribute('aria-label')).toContain('0 of 6');
}

async function embedded_fifth_wrong_PIN_shows_a_countdown_and_provider_waits() {
  gateway = await startGateway();
  await mount(undefined, true);
  await act(async () => wallet().verifyEmailCode(EMAIL, EMAIL_CODE));
  expect(wallet().status).toBe('ready');
  expect(collectPaletteItems().some((item) => item.id === 'lock.lock-wallet')).toBe(false);
  await act(async () => wallet().setEmbeddedLock(PIN));
  expect(collectPaletteItems().some((item) => item.id === 'lock.lock-wallet')).toBe(true);
  await act(async () => wallet().lockEmbedded());
  expect(wallet().status).toBe('locked');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await enter('684729');
    await vi.waitFor(() => expect(field().getAttribute('aria-busy')).toBeNull());
  }
  expect(wallet().localState.waitSeconds).toBe(30);
  expect(field().getAttribute('aria-disabled')).toBe('true');
  expect(document.querySelector('[data-part=pin-line]')?.textContent).toBe(
    'Too many attempts. Try again in 0:30.'
  );
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 1000));
  });
  expect(document.querySelector('[data-part=pin-line]')?.textContent).toBe(
    'Too many attempts. Try again in 0:29.'
  );
  for (const [seconds, label] of [
    [60, '1:00'],
    [300, '5:00'],
    [900, '15:00'],
    [3600, '60:00'],
  ] as const) {
    now += wallet().localState.waitSeconds * 1000;
    await act(async () => wallet().refreshLocalState());
    await enter('684729');
    await vi.waitFor(() => expect(field().getAttribute('aria-busy')).toBeNull());
    expect(wallet().localState.waitSeconds).toBe(seconds);
    expect(document.querySelector('[data-part=pin-line]')?.textContent).toBe(
      `Too many attempts. Try again in ${label}.`
    );
  }
}

async function lock_Use_another_account_Sign_in_with_email_reaches_the_email_form() {
  await createAndLock();
  await click(buttonByText('Use another account'));
  expect(buttonByText('Sign in with e-mail')).toBeDefined();
  expect(buttonByText('Use another wallet')).toBeDefined();
  expect(buttonByText('Remove wallet from this device')).toBeDefined();
  await click(buttonByText('Sign in with e-mail'));
  await vi.waitFor(() => expect(document.querySelector('#signin-email')).not.toBeNull());
  expect(wallet().status).toBe('locked');
  expect(wallet().hasLocalWallet).toBe(true);
  await click(buttonByText('Back to locked wallet'));
  expect(document.querySelector('[data-view=lock]')).not.toBeNull();
  expect(wallet().status).toBe('locked');
}

async function Use_another_wallet_opens_welcome_and_keeps_the_encrypted_wallet() {
  await createAndLock();
  await click(buttonByText('Use another account'));
  await click(buttonByText('Use another wallet'));
  await vi.waitFor(() => expect(document.querySelector('[data-view=welcome]')).not.toBeNull());
  expect(wallet().hasLocalWallet).toBe(true);
  expect(wallet().status).toBe('locked');
}

async function embedded_lock_can_open_a_fresh_email_sign_in() {
  gateway = await startGateway();
  await mount(undefined, true);
  await act(async () => wallet().verifyEmailCode(EMAIL, EMAIL_CODE));
  await act(async () => wallet().setEmbeddedLock(PIN));
  await act(async () => wallet().lockEmbedded());
  await click(buttonByText('Use another account'));
  await click(buttonByText('Sign in with e-mail'));
  await vi.waitFor(() => expect(document.querySelector('#signin-email')).not.toBeNull());
  expect(wallet().embeddedLock).toBeNull();
  await act(async () => wallet().sendEmailCode(EMAIL));
  expect(gateway.requests.some((request) => request.path.includes('/otp'))).toBe(true);
}

async function Forgot_PIN_restore_keeps_the_lock_frame_and_returns_to_PIN() {
  for (const ui of ['phone', 'desktop'] as const) {
    document.documentElement.dataset.interface = ui;
    await createAndLock();
    await click(buttonByText('Forgot PIN?'));
    await click(buttonByText('Restore with recovery phrase'));
    await vi.waitFor(() => expect(buttonByText('Replace')).toBeDefined());
    expect(document.body.textContent).toContain('Replace the wallet on this device?');
    expect(document.querySelector('[data-view=setup-restore]')).toBeNull();
    expect(wallet().status).toBe('locked');
    await click(buttonByText('Replace'));
    await vi.waitFor(() =>
      expect(document.querySelector('[data-view=setup-restore]')).not.toBeNull()
    );
    const recovery = document.querySelector('[data-method=recovery]')!;
    expect(recovery.closest('[data-part=lock-layer]')).not.toBeNull();
    expect(recovery.querySelector('[data-view=setup-restore]')).not.toBeNull();
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    await click(buttonByText('Back'));
    await vi.waitFor(() => expect(document.querySelector('[data-method=pin]')).not.toBeNull());
    expect(wallet().status).toBe('locked');
    await cleanup();
    localStorage.clear();
    store = createMemoryStore();
  }
}

async function removing_the_device_wallet_requires_confirmation_and_a_provider_proof() {
  await createAndLock();
  await click(buttonByText('Use another account'));
  await click(buttonByText('Remove wallet from this device'));
  expect(wallet().hasLocalWallet).toBe(true);
  await click(buttonByText('Cancel'));
  expect(wallet().hasLocalWallet).toBe(true);
  await click(buttonByText('Use another account'));
  await click(buttonByText('Remove wallet from this device'));
  await click(buttonByText('Remove wallet'));
  expect(wallet().hasLocalWallet).toBe(true);
  await enter('684729');
  await vi.waitFor(() => expect(document.querySelector('[aria-invalid=true]')).not.toBeNull());
  expect(wallet().hasLocalWallet).toBe(true);
  await enter(PIN);
  await vi.waitFor(() => expect(wallet().hasLocalWallet).toBe(false));
  await vi.waitFor(() => expect(document.querySelector('[data-view=welcome]')).not.toBeNull());
}

async function setup_PIN_confirm_back_shows_the_enter_step() {
  let left = 0;
  const onUnlock = vi.fn<ComponentProps<typeof PinStep>['onUnlock']>();
  const onPin = vi.fn<ComponentProps<typeof PinStep>['onPin']>(async () => {
    throw new Error('PIN has not been confirmed');
  });
  await render(
    <PinStep
      frame={{
        host: 'first-run',
        onBack: () => {
          left += 1;
        },
      }}
      deviceLock={false}
      onUnlock={onUnlock}
      onPin={onPin}
      failure={null}
      busy={false}
    />
  );
  await enter(PIN);
  expect(document.querySelector('[data-view=set-pin]')?.getAttribute('data-step')).toBe('confirm');
  await enter('59');
  await click(buttonByText('Back'));
  expect(left).toBe(0);
  expect(document.querySelector('[data-view=set-pin]')?.getAttribute('data-step')).toBe('enter');
  expect(field().getAttribute('aria-label')).toContain('0 of 6');
  expect(onPin).not.toHaveBeenCalled();
  expect(onUnlock).not.toHaveBeenCalled();
  await click(buttonByText('Back'));
  expect(left).toBe(1);
  expect(onPin).not.toHaveBeenCalled();
  expect(onUnlock).not.toHaveBeenCalled();
}

async function desktop_setup_confirm_back_clears_confirmation_before_leaving_PIN() {
  let left = 0;
  const onUnlock = vi.fn<ComponentProps<typeof PinStep>['onUnlock']>();
  const onPin = vi.fn<ComponentProps<typeof PinStep>['onPin']>(async () => {
    throw new Error('PIN has not been confirmed');
  });
  await render(
    <PinStep
      frame={{
        host: 'first-run',
        onBack: () => {
          left += 1;
        },
      }}
      deviceLock={false}
      onUnlock={onUnlock}
      onPin={onPin}
      failure={null}
      busy={false}
    />
  );
  await enter(PIN);
  await enter('59');
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('button')].filter(
    (button) => button.textContent?.trim() === 'Back'
  );
  expect(buttons).toHaveLength(1);
  await click(buttons[0]);
  expect(left).toBe(0);
  expect(document.querySelector('[data-view=set-pin]')?.getAttribute('data-step')).toBe('enter');
  expect(field().getAttribute('aria-label')).toContain('0 of 6');
  expect(onPin).not.toHaveBeenCalled();
  expect(onUnlock).not.toHaveBeenCalled();
  await click(buttons[0]);
  expect(left).toBe(1);
  expect(onPin).not.toHaveBeenCalled();
  expect(onUnlock).not.toHaveBeenCalled();
}

async function setup_PIN_locked_failure_unlocks_only_when_pressed() {
  const onUnlock = vi.fn<ComponentProps<typeof PinStep>['onUnlock']>();
  const onPin = vi.fn<ComponentProps<typeof PinStep>['onPin']>(async () => {
    throw new Error('PIN has not been submitted');
  });
  const failure = describeFailure({ code: 'SESSION_LOCKED' }, 'phrase');
  if (failure.kind !== 'message') throw new Error('Expected an unlock notice');
  await render(
    <PinStep
      frame={{ host: 'first-run', onBack: vi.fn() }}
      deviceLock={true}
      onUnlock={onUnlock}
      onPin={onPin}
      failure={failure}
      busy={false}
    />
  );
  const unlock = buttonByText(WORDING.unlockIt);
  expect(unlock).toBeDefined();
  expect(unlock!.disabled).toBe(false);
  expect(onUnlock).not.toHaveBeenCalled();
  expect(onPin).not.toHaveBeenCalled();
  await click(unlock);
  expect(onUnlock).toHaveBeenCalledOnce();
  expect(onPin).not.toHaveBeenCalled();
}

async function embedded_lock_without_passkey_ignores_the_device_wallet_passkey() {
  await createAndLock();
  const localState = { ...wallet().localState, hasPasskey: true };
  const embeddedLock = { address: wallet().address!, keys: [] };
  expect(accountHasPasskey({ localState, embeddedLock }, 'embedded')).toBe(false);
  expect(
    accountHasPasskey(
      { localState, embeddedLock: { ...embeddedLock, hasPasskey: false } },
      'embedded'
    )
  ).toBe(false);
  expect(
    accountHasPasskey(
      { localState, embeddedLock: { ...embeddedLock, hasPasskey: true } },
      'embedded'
    )
  ).toBe(true);
  expect(accountHasPasskey({ localState, embeddedLock }, 'local')).toBe(true);
}

async function passkey_cancellation_keeps_the_choice_without_an_error() {
  expect(passkeyFailure(new VaultError('CANCELLED'), 1)).toEqual({
    method: 'passkey',
    line: null,
    failures: 1,
  });
}

async function refused_passkey_names_the_PIN_alternative() {
  expect(passkeyFailure(new VaultError('REFUSED'), 0)).toEqual({
    method: 'passkey',
    line: 'Passkey not accepted. Try again or use your PIN.',
    failures: 1,
  });
}

async function unavailable_passkey_returns_to_PIN_immediately() {
  for (const code of ['UNAVAILABLE', 'PRF_UNAVAILABLE', 'PASSKEY_MISSING'] as const) {
    expect(passkeyFailure(new VaultError(code), 0)).toEqual({
      method: 'pin',
      line: 'Passkey unlock is not available on this device.',
      failures: 0,
    });
  }
  expect(passkeyFailure(new Error('Unexpected response'), 0).line).toBe(
    'Passkey could not unlock your wallet. Try again or use your PIN.'
  );
  expect(passkeyFailure(new VaultError('REFUSED'), 2)).toEqual({
    method: 'pin',
    line: 'Use your PIN.',
    failures: 3,
  });
}

async function passkey_opt_in_requests_proof_with_add_passkey() {
  await mount(<ProofHost />);
  let pending!: ReturnType<typeof requestPasskeyProof>;
  await act(async () => {
    pending = requestPasskeyProof();
  });
  expect(document.querySelector('[data-view=proof]')?.textContent).toContain(
    'Confirm to add a passkey on this device.'
  );
  expect(document.querySelector('[data-view=proof]')?.textContent).not.toContain(
    'Confirm to change the lock'
  );
  await click(buttonByText('Cancel'));
  await expect(pending).resolves.toBeNull();
}

async function lock_renders_PIN_entry_before_the_passkey_check_resolves() {
  let initialField: Element | null = null;
  function ObserveInitialLock() {
    useLayoutEffect(() => {
      initialField = document.querySelector('[data-part=pin-field]');
    }, []);
    return <LockScreen custody="local" onAttempt={() => undefined} />;
  }
  await mount(<ObserveInitialLock />);
  expect(initialField).not.toBeNull();
  expect(document.querySelector('[data-method=loading]')).toBeNull();
}

async function proof_uses_the_persisted_six_digit_format() {
  await createAndLock();
  await cleanup();
  clearSixDigitPinMarker();
  await mount(<ProofHost />);
  let pending!: ReturnType<typeof requestProof>;
  await act(async () => {
    pending = requestProof('change-pin');
  });
  expect(document.querySelector('[data-part=pin-dots]')?.children).toHaveLength(6);
  await enter(PIN);
  await expect(pending).resolves.toEqual({ kind: 'pin', pin: PIN });
  await flush();
}

async function Lock_wallet_is_hidden_without_a_device_lock() {
  await mount();
  expect(collectPaletteItems().some((item) => item.id === 'lock.lock-wallet')).toBe(false);
  await act(async () => wallet().createLocalWallet(PHRASE, PIN));
  expect(collectPaletteItems().some((item) => item.id === 'lock.lock-wallet')).toBe(true);
  await act(async () => wallet().removeLocalWallet({ kind: 'pin', pin: PIN }));
  expect(collectPaletteItems().some((item) => item.id === 'lock.lock-wallet')).toBe(false);
}

for (const caseFunction of [
  desktop_lock_with_unknown_length_shows_an_Unlock_button_that_submits,
  desktop_Enter_submits_the_same_variable_length_PIN,
  desktop_variable_PIN_has_a_Continue_button,
  desktop_fixed_PIN_keeps_the_passkey_choice_without_a_keypad,
  reload_lock_shows_six_dots_and_unlocks_on_the_sixth_digit,
  setup_lock_completes_six_digits_without_a_page_reload,
  rejected_PINs_show_the_provider_wait_and_disable_entry,
  embedded_fifth_wrong_PIN_shows_a_countdown_and_provider_waits,
  lock_Use_another_account_Sign_in_with_email_reaches_the_email_form,
  Use_another_wallet_opens_welcome_and_keeps_the_encrypted_wallet,
  embedded_lock_can_open_a_fresh_email_sign_in,
  Forgot_PIN_restore_keeps_the_lock_frame_and_returns_to_PIN,
  removing_the_device_wallet_requires_confirmation_and_a_provider_proof,
  setup_PIN_confirm_back_shows_the_enter_step,
  desktop_setup_confirm_back_clears_confirmation_before_leaving_PIN,
  setup_PIN_locked_failure_unlocks_only_when_pressed,
  embedded_lock_without_passkey_ignores_the_device_wallet_passkey,
  passkey_cancellation_keeps_the_choice_without_an_error,
  refused_passkey_names_the_PIN_alternative,
  unavailable_passkey_returns_to_PIN_immediately,
  passkey_opt_in_requests_proof_with_add_passkey,
  lock_renders_PIN_entry_before_the_passkey_check_resolves,
  proof_uses_the_persisted_six_digit_format,
  Lock_wallet_is_hidden_without_a_device_lock,
])
  test(caseFunction.name, caseFunction);
