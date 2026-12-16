// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { generatePrivateKey } from 'viem/accounts';
import { generatePhrase } from '@/lib/wallet/v2/phrase';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PortfolioWidget } from '@/widgets/portfolio/PortfolioWidget';
import { useViewAdapters } from '@/widgets/shell/useViewAdapters';
import '@/widgets/accounts/shell-route';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import type { LocalWalletEnvironment } from '@/lib/wallet/local';
import { custodyChoiceRepository } from '@/platform/storage/repositories';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { IdentityError } from '@/wallet/identity';
import { LockGate } from '@/widgets/lock';
import { collectPaletteItems } from '@/widgets/shell/desktop/palette/registry';
import { ShellCoreContext, type ShellCore } from '@/widgets/shell/context';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useToast } from '@/components/ui/use-toast';
import { setupHeld, useSetupHold } from '@/widgets/walletSetup/hold';
import { Onboarding } from './Onboarding';
import { EmbeddedSignIn } from './EmbeddedSignIn';
import { WalletSetup } from './WalletSetup';
import { Welcome } from './Welcome';
import { showWalletShell } from './shell-entry';
import {
  emailCodeLength,
  normalizeEmailCode,
  resendSeconds,
  signInDraftRepository,
  signInFailure,
} from './sign-in-state';
import { useSignInCompletion, useSocialReturn, type SignInPending } from './use-sign-in-feedback';
import {
  useOnboardingStep,
  type OnboardingStep,
  type OnboardingStepApi,
} from './use-onboarding-step';

const nativeBytes = structuredClone(new Uint8Array());
Object.defineProperties(globalThis, {
  crypto: { configurable: true, value: webcrypto },
  Uint8Array: { configurable: true, writable: true, value: nativeBytes.constructor },
  ArrayBuffer: { configurable: true, writable: true, value: nativeBytes.buffer.constructor },
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let current: WalletContextValue | null;
let environment: LocalWalletEnvironment;
let queries: QueryClient;

function Probe() {
  const value = useWallet();
  useLayoutEffect(() => {
    current = value;
  });
  return null;
}
function wallet(): WalletContextValue {
  if (!current) throw new Error('Wallet is not mounted');
  return current;
}
async function render(children: ReactNode) {
  await act(async () => {
    root.render(<QueryClientProvider client={queries}>{children}</QueryClientProvider>);
  });
}
function Portfolio() {
  const adapters = useViewAdapters();
  return (
    <PortfolioWidget
      onNavigate={adapters.onNavigate}
      onTokenDetail={adapters.onTokenDetail}
      onTxDetail={adapters.onTxDetail}
    />
  );
}
function Entry({ initialStep }: { initialStep?: OnboardingStep }) {
  const value = useWallet();
  const hold = useSetupHold();
  if (value.status === 'loading') return null;
  const shown = showWalletShell({
    hold,
    status: value.status,
    mode: value.mode,
    protectedDevice: value.embeddedLock !== null,
    protectionAnswered: false,
  });
  return (
    <LockGate>
      {shown ? (
        <ShellProvider>
          <Portfolio />
        </ShellProvider>
      ) : (
        <Onboarding initialStep={initialStep} />
      )}
    </LockGate>
  );
}
async function mount(initialStep?: OnboardingStep) {
  await render(
    <WalletProvider config={null} identity={null} local={environment}>
      <Probe />
      <Entry initialStep={initialStep} />
    </WalletProvider>
  );
  await until(() => wallet().status !== 'loading');
}
async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('The wallet did not reach the expected state');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}
function button(text: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll('button')].find((node) => {
    const content = node.cloneNode(true) as HTMLButtonElement;
    content
      .querySelectorAll('[aria-hidden="true"], .invisible')
      .forEach((hidden) => hidden.remove());
    return (
      content.textContent?.trim() === text ||
      node.getAttribute('aria-label') === text ||
      (text === 'Unlock the wallet on this device' &&
        node.getAttribute('aria-label')?.startsWith(`${text},`))
    );
  });
  if (!found) throw new Error(`Missing control: ${text}`);
  return found;
}
async function click(node: HTMLElement) {
  await act(async () => {
    node.click();
  });
}
async function input(node: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function pin(value: string) {
  for (const digit of value)
    await act(async () => {
      container
        .querySelector('[data-part="pin-field"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: digit, bubbles: true }));
    });
  const unlock = container.querySelector<HTMLElement>(
    '[data-part="lock-pin"] [data-part="pin-field"]'
  );
  if (unlock)
    await act(async () => {
      unlock.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
}

function shellVisible() {
  return showWalletShell({
    hold: setupHeld(),
    status: wallet().status,
    mode: wallet().mode,
    protectedDevice: false,
    protectionAnswered: false,
  });
}

beforeEach(() => {
  custodyChoiceRepository.remove();
  signInDraftRepository.remove();
  window.history.replaceState(null, '', '/wallet/');
  document.documentElement.setAttribute('data-interface', 'phone');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  current = null;
  queries = new QueryClient();
  environment = { store: createMemoryStore() };
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  queries.clear();
  container.remove();
  vi.useRealTimers();
});

async function first_run_create_open_wallet_releases_the_flow_unlocked() {
  await mount('create-phrase');
  await until(() =>
    [...container.querySelectorAll('button')].some(
      (node) => node.textContent?.trim() === 'Tap to reveal'
    )
  );
  await click(button('Tap to reveal'));
  const words = [...container.querySelectorAll('[data-ui="phrase-word"]')].map(
    (node) => node.querySelector('[aria-label]')?.textContent?.trim() ?? ''
  );
  const checkbox = container.querySelector<HTMLElement>(
    '[role="checkbox"],input[type="checkbox"]'
  )!;
  await click(checkbox);
  await click(button('Continue'));
  for (const section of container.querySelectorAll('section[aria-label^="Choices for word"]')) {
    const position = Number(section.getAttribute('aria-label')!.match(/\d+/)![0]) - 1;
    const choice = [...section.querySelectorAll('button')].find(
      (node) => node.textContent?.trim() === words[position]
    );
    expect(choice).toBeDefined();
    await click(choice!);
  }
  await click(button('Continue'));
  await pin('593827');
  await pin('593827');
  await until(() => container.textContent!.includes('Open wallet'));
  expect(setupHeld()).toBe('first-run');
  expect(shellVisible()).toBe(false);
  await click(button('Open wallet'));
  expect(container.querySelector('[data-wallet-setup]')).toBeNull();
  expect(setupHeld()).toBeNull();
  expect(wallet().status).toBe('ready');
  expect(shellVisible()).toBe(true);
  expect(container.querySelector('[data-action-band]')).not.toBeNull();
}
test(
  first_run_create_open_wallet_releases_the_flow_unlocked.name,
  first_run_create_open_wallet_releases_the_flow_unlocked
);

async function first_run_restore_open_wallet_releases_the_flow_unlocked() {
  const phrase = generatePhrase().split(' ');
  await mount('restore-phrase');
  for (const [index, word] of phrase.entries())
    await input(
      container.querySelector<HTMLInputElement>(`input[aria-label="Word ${index + 1}"]`)!,
      word
    );
  await click(button('Import'));
  await pin('593827');
  await pin('593827');
  await until(() => container.textContent!.includes('Open wallet'));
  expect(setupHeld()).toBe('first-run');
  await click(button('Open wallet'));
  expect(setupHeld()).toBeNull();
  expect(wallet().status).toBe('ready');
  expect(shellVisible()).toBe(true);
  expect(container.querySelector('[data-action-band]')).not.toBeNull();
}
test(
  first_run_restore_open_wallet_releases_the_flow_unlocked.name,
  first_run_restore_open_wallet_releases_the_flow_unlocked
);

async function first_run_import_open_wallet_releases_the_flow_unlocked() {
  await mount('import-key');
  await input(container.querySelector<HTMLInputElement>('input')!, generatePrivateKey());
  await click(button('Import'));
  await pin('593827');
  await pin('593827');
  await until(() => container.textContent!.includes('Open wallet'));
  expect(setupHeld()).toBe('first-run');
  await click(button('Open wallet'));
  expect(setupHeld()).toBeNull();
  expect(wallet().status).toBe('ready');
  expect(shellVisible()).toBe(true);
  expect(container.querySelector('[data-action-band]')).not.toBeNull();
}
test(
  first_run_import_open_wallet_releases_the_flow_unlocked.name,
  first_run_import_open_wallet_releases_the_flow_unlocked
);

async function embedded_choice_keeps_the_device_unlock_row_and_opens_the_real_lock() {
  await mount();
  await act(async () => {
    await wallet().createLocalWallet(generatePhrase(), '593827');
    wallet().lockLocal();
  });
  await act(async () => {
    root.unmount();
  });
  custodyChoiceRepository.write('embedded');
  window.history.replaceState(null, '', '/wallet/');
  root = createRoot(container);
  await mount();
  expect(wallet().status).toBe('signed-out');
  expect(button('Unlock the wallet on this device')).toBeDefined();
  await click(button('Use a recovery phrase or key'));
  expect(container.textContent).toContain('Replaces the wallet on this device');
  await click(button('Unlock the wallet on this device'));
  await until(() => wallet().status === 'locked');
  expect(container.querySelector('[data-part="lock-layer"]')).not.toBeNull();
  await pin('593827');
  await until(
    () => wallet().status === 'ready' && container.querySelector('[data-action-band]') !== null
  );
  expect(container.querySelector('[data-part="lock-layer"]')).toBeNull();
  expect(shellVisible()).toBe(true);
  expect(container.querySelector('[data-action-band]')).not.toBeNull();
}
test(
  embedded_choice_keeps_the_device_unlock_row_and_opens_the_real_lock.name,
  embedded_choice_keeps_the_device_unlock_row_and_opens_the_real_lock
);

async function restore_existing_wallet_unlock_it_leaves_setup_for_the_real_lock() {
  await mount();
  const phrase = generatePhrase();
  // The restore flow can discover an existing wallet after its entry page was opened.
  window.history.replaceState(null, '', '/wallet/');
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  custodyChoiceRepository.remove();
  await mount('restore-phrase');
  await act(async () => {
    await wallet().createLocalWallet(phrase, '593827');
  });
  for (const [index, word] of phrase.split(' ').entries())
    await input(
      container.querySelector<HTMLInputElement>(`input[aria-label="Word ${index + 1}"]`)!,
      word
    );
  await click(button('Import'));
  await pin('593827');
  await pin('593827');
  await until(() => document.body.textContent!.includes('Replace the wallet on this device?'));
  expect(setupHeld()).toBe('first-run');
  expect(wallet().status).toBe('ready');
  await click(button('Unlock it'));
  await until(() => setupHeld() === null && wallet().status === 'ready');
  expect(container.querySelector('[data-part="lock-layer"]')).toBeNull();
  await until(
    () => wallet().status === 'ready' && container.querySelector('[data-action-band]') !== null
  );
  expect(shellVisible()).toBe(true);
  expect(container.querySelector('[data-action-band]')).not.toBeNull();
}
test(
  restore_existing_wallet_unlock_it_leaves_setup_for_the_real_lock.name,
  restore_existing_wallet_unlock_it_leaves_setup_for_the_real_lock
);

async function reload_on_the_code_step_keeps_the_email_and_code_step() {
  signInDraftRepository.write({ email: 'holder@example.test', resendAt: Date.now() + 30_000 });
  window.history.replaceState(
    { onboarding: 'embedded-code', onboardingPosition: 2 },
    '',
    '/wallet/'
  );
  await mount();
  expect(container.querySelector('[data-view="embedded-code"]')).not.toBeNull();
  expect(container.textContent).toContain('holder@example.test');
  expect(button('Resend code in 0:30').disabled).toBe(true);
  expect(container.querySelector<HTMLInputElement>('#signin-code')!.value).toBe('');
}
test(
  reload_on_the_code_step_keeps_the_email_and_code_step.name,
  reload_on_the_code_step_keeps_the_email_and_code_step
);

async function forward_navigation_keeps_the_history_position() {
  let steps: OnboardingStepApi | null = null;
  function Steps() {
    steps = useOnboardingStep();
    return null;
  }
  await render(<Steps />);
  await act(async () => {
    steps!.go('embedded-signin');
    steps!.go('embedded-code');
  });
  const emailState = { onboarding: 'embedded-signin', onboardingPosition: 1 };
  await act(async () => {
    window.history.replaceState(emailState, '');
    window.dispatchEvent(new PopStateEvent('popstate', { state: emailState }));
  });
  const codeState = { onboarding: 'embedded-code', onboardingPosition: 2 };
  await act(async () => {
    window.history.replaceState(codeState, '');
    window.dispatchEvent(new PopStateEvent('popstate', { state: codeState }));
  });
  expect(steps!.step).toBe('embedded-code');
  await act(async () => {
    steps!.go('self-custody');
  });
  expect(window.history.state.onboardingPosition).toBe(3);
}
test(
  forward_navigation_keeps_the_history_position.name,
  forward_navigation_keeps_the_history_position
);

async function pageshow_persisted_and_visibility_return_clear_social_pending() {
  function Social() {
    const [pending, setPending] = useState<SignInPending>('google');
    useSocialReturn(setPending);
    return (
      <button disabled={pending !== null} onClick={() => setPending('github')}>
        {pending ?? 'Sign in'}
      </button>
    );
  }
  await render(<Social />);
  expect(container.querySelector('button')!.disabled).toBe(true);
  await act(async () => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
  });
  expect(container.querySelector('button')!.disabled).toBe(true);
  await act(async () => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  expect(container.querySelector('button')!.disabled).toBe(false);
  await click(button('Sign in'));
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(container.querySelector('button')!.disabled).toBe(false);
}
test(
  pageshow_persisted_and_visibility_return_clear_social_pending.name,
  pageshow_persisted_and_visibility_return_clear_social_pending
);

async function embedded_setup_times_out_to_try_again_without_raw_error_text() {
  vi.useFakeTimers();
  let retries = 0;
  let backs = 0;
  await render(
    <WalletSetup
      error={null}
      onRetry={() => {
        retries += 1;
      }}
      onBackToStart={() => {
        backs += 1;
      }}
    />
  );
  expect(container.textContent).not.toContain('This is taking longer than usual.');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000);
  });
  expect(container.textContent).toContain('This is taking longer than usual.');
  expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  await click(button('Try again'));
  await click(button('Back to sign-in'));
  expect(retries).toBe(1);
  expect(backs).toBe(1);
  await render(
    <WalletSetup
      error="provider internal text"
      onRetry={() => {
        retries += 1;
      }}
      onBackToStart={() => {
        backs += 1;
      }}
    />
  );
  expect(container.textContent).not.toContain('provider internal text');
}
test(
  embedded_setup_times_out_to_try_again_without_raw_error_text.name,
  embedded_setup_times_out_to_try_again_without_raw_error_text
);

async function embedded_first_sign_in_offers_the_device_pin_and_not_now() {
  let answers = 0;
  await mount();
  await render(
    <WalletSetup
      ready
      onProtect={wallet().setEmbeddedLock}
      error={null}
      onDone={() => {
        answers += 1;
      }}
      onRetry={() => {
        throw new Error('Unexpected retry');
      }}
      onBackToStart={() => {
        throw new Error('Unexpected back');
      }}
    />
  );
  expect(button('Protect this device with a PIN')).toBeDefined();
  await click(button('Protect this device with a PIN'));
  expect(container.querySelector('[data-view="set-pin"]')).not.toBeNull();
  expect(container.textContent).toContain('Create a PIN');
  await click(button('Back'));
  await click(button('Not now'));
  expect(answers).toBe(1);
  expect(
    showWalletShell({
      hold: null,
      status: 'ready',
      mode: 'embedded',
      protectedDevice: false,
      protectionAnswered: false,
    })
  ).toBe(false);
  expect(
    showWalletShell({
      hold: null,
      status: 'ready',
      mode: 'embedded',
      protectedDevice: false,
      protectionAnswered: true,
    })
  ).toBe(true);
}
test(
  embedded_first_sign_in_offers_the_device_pin_and_not_now.name,
  embedded_first_sign_in_offers_the_device_pin_and_not_now
);

async function lock_wallet_is_hidden_without_a_device_lock() {
  await mount();
  expect(collectPaletteItems().filter((item) => item.id === 'lock.lock-wallet')).toEqual([]);
}
test(lock_wallet_is_hidden_without_a_device_lock.name, lock_wallet_is_hidden_without_a_device_lock);

async function inline_sign_in_renders_fields_without_first_run_chrome() {
  await render(
    <WalletProvider config={null} identity={null} local={environment}>
      <EmbeddedSignIn presentation="inline" onBack={() => window.history.back()} />
    </WalletProvider>
  );
  expect(container.querySelector('#signin-email')).not.toBeNull();
  expect(container.querySelector('main')).toBeNull();
  expect(container.querySelector('header')).toBeNull();
  expect(container.querySelector('h1')).toBeNull();
}
test(
  inline_sign_in_renders_fields_without_first_run_chrome.name,
  inline_sign_in_renders_fields_without_first_run_chrome
);

async function welcome_privacy_link_stays_inside_the_wallet() {
  await render(
    <Welcome
      embeddedAvailable
      configError={null}
      selfCustodyAvailable
      busy={false}
      error={null}
      onEmbedded={() => window.history.back()}
      onSelfCustody={() => window.history.back()}
    />
  );
  const link = container.querySelector<HTMLAnchorElement>('a[href="/wallet/privacy/"]');
  expect(link).not.toBeNull();
  expect(link!.getAttribute('target')).toBeNull();
}
test(
  welcome_privacy_link_stays_inside_the_wallet.name,
  welcome_privacy_link_stays_inside_the_wallet
);

function formatted_email_codes_and_both_provider_lengths_are_supported() {
  expect(normalizeEmailCode('123 456')).toBe('123456');
  expect(normalizeEmailCode('123-456')).toBe('123456');
  expect(normalizeEmailCode('12 34-56 78')).toBe('12345678');
  expect(emailCodeLength('6')).toBe(6);
  expect(emailCodeLength('8')).toBe(8);
  expect(emailCodeLength(undefined)).toBeNull();
  expect(emailCodeLength('5')).toBeNull();
  expect(emailCodeLength('11')).toBeNull();
  expect(signInFailure(new IdentityError('email_code_rejected', 'Invalid code'))).toBe('wrong');
  expect(signInFailure(new IdentityError('email_code_rejected', 'This code has expired'))).toBe(
    'expired'
  );
  expect(signInFailure(new IdentityError('email_sign_in_failed', 'Too many requests'))).toBe(
    'limited'
  );
  expect(resendSeconds(30_000, 0)).toBe(30);
  expect(resendSeconds(30_000, 29_001)).toBe(1);
  expect(resendSeconds(30_000, 30_000)).toBe(0);
}
test(
  formatted_email_codes_and_both_provider_lengths_are_supported.name,
  formatted_email_codes_and_both_provider_lengths_are_supported
);

async function embedded_sign_in_success_closes_the_sheet_once_and_shows_signed_in() {
  let shell: ShellCore | null = null;
  let finish: (() => void) | null = null;
  let toastId: string | undefined;
  function Completion() {
    shell = useContext(ShellCoreContext);
    finish = useSignInCompletion('Signed in');
    const { toasts } = useToast();
    toastId = toasts[0]?.id;
    return <p>{toasts[0]?.title}</p>;
  }
  await render(
    <ShellProvider>
      <Completion />
    </ShellProvider>
  );
  await act(async () => {
    shell!.openSheet({ name: 'accounts' });
  });
  expect(shell!.location.sheets).toHaveLength(1);
  await act(async () => {
    finish!();
  });
  await until(() => shell!.location.sheets.length === 0);
  expect(container.textContent).toContain('Signed in');
  const first = toastId;
  await act(async () => {
    finish!();
  });
  expect(toastId).toBe(first);
  expect(shell!.location.sheets).toHaveLength(0);
}
test(
  embedded_sign_in_success_closes_the_sheet_once_and_shows_signed_in.name,
  embedded_sign_in_success_closes_the_sheet_once_and_shows_signed_in
);
