// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const wallet = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => wallet.current,
}));

// The setup flows are the setup module's; here only their mount point is checked.
vi.mock('@/widgets/walletSetup', () => ({
  WalletSetup: ({
    flow,
    host,
    onCancel,
    replace,
  }: {
    flow: string;
    host: string;
    onCancel(): void;
    replace?: boolean;
  }) => (
    <main data-view={`setup-${flow}`} data-host={host} data-replace={String(Boolean(replace))}>
      <button type="button" onClick={onCancel}>
        Cancel setup
      </button>
    </main>
  ),
}));

import { signInDraftRepository } from './sign-in-state';
import { signInReturnRepository } from '@/app/auth/return-address';
import { firstRunHeld } from './first-run-hold';
import { Onboarding } from './Onboarding';
import { ONBOARDING_STEPS } from './use-onboarding-step';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;

function walletState(overrides: Record<string, unknown> = {}) {
  return {
    status: 'disconnected',
    mode: null,
    busy: false,
    error: null,
    configError: null,
    embeddedAvailable: true,
    localAvailable: true,
    injected: [],
    connectInjected: vi.fn(async () => undefined),
    ...overrides,
  };
}

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<Onboarding />);
  });
}

function button(name: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll('button')).find(
    (element) => element.getAttribute('aria-label') === name || element.textContent?.trim() === name
  );
  if (!found) throw new Error(`no button named ${name}`);
  return found;
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
}

beforeEach(() => {
  window.history.replaceState(null, '');
  signInDraftRepository.remove();
  signInReturnRepository.remove();
  wallet.current = walletState();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
  vi.useRealTimers();
});

function welcome_renders_both_ways_in() {
  return (async () => {
    await mount();
    const primary = container.querySelector<HTMLButtonElement>('button.pax-wallet-choice');
    expect(primary).not.toBeNull();
    expect(primary!.disabled).toBe(false);
    expect(button('Use a recovery phrase or key').disabled).toBe(false);
    expect(container.querySelector('[data-view="welcome"] h1')?.textContent).toBe('Paxeer Wallet');
  })();
}
test(welcome_renders_both_ways_in.name, welcome_renders_both_ways_in);

function welcome_disables_the_primary_and_says_unavailable_without_managed_custody() {
  return (async () => {
    wallet.current = walletState({ embeddedAvailable: false });
    await mount();
    expect(container.querySelector<HTMLButtonElement>('button.pax-wallet-choice')!.disabled).toBe(
      true
    );
    expect(container.textContent).toContain('Unavailable');
    await act(async () => root?.unmount());

    wallet.current = walletState({ embeddedAvailable: true });
    root = createRoot(container);
    await act(async () => {
      root!.render(<Onboarding />);
    });
    expect(container.querySelector<HTMLButtonElement>('button.pax-wallet-choice')!.disabled).toBe(
      false
    );
    expect(container.textContent).not.toContain('Unavailable');
  })();
}
test(
  welcome_disables_the_primary_and_says_unavailable_without_managed_custody.name,
  welcome_disables_the_primary_and_says_unavailable_without_managed_custody
);

function back_from_the_first_step_returns_to_the_welcome() {
  return (async () => {
    await mount();
    await click(container.querySelector<HTMLButtonElement>('button.pax-wallet-choice')!);
    expect(container.querySelector('[data-view="embedded-signin"]')).not.toBeNull();
    expect(container.textContent).toContain('Sign in to Paxeer');

    await act(async () => {
      button('Back').click();
      // history.back() resolves asynchronously in the browser; jsdom fires popstate on its own tick.
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(container.querySelector('[data-view="welcome"]')).not.toBeNull();
    expect(window.history.state?.onboarding).toBe('welcome');
  })();
}
test(
  back_from_the_first_step_returns_to_the_welcome.name,
  back_from_the_first_step_returns_to_the_welcome
);

function history_holds_step_names_only() {
  return (async () => {
    await mount();
    expect(window.history.state?.onboarding).toBe('welcome');
    await click(container.querySelector<HTMLButtonElement>('button.pax-wallet-choice')!);
    const input = container.querySelector<HTMLInputElement>('#signin-email')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'someone@example.test');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const state = window.history.state as Record<string, unknown>;
    expect(state.onboarding).toBe('embedded-signin');
    expect(ONBOARDING_STEPS).toContain(state.onboarding);
    expect(Object.keys(state)).toEqual(['onboarding', 'onboardingPosition']);
    expect(JSON.stringify(state)).not.toContain('someone');
  })();
}
test(history_holds_step_names_only.name, history_holds_step_names_only);

function a_browser_wallet_row_connects_that_wallet() {
  return (async () => {
    const connectInjected = vi.fn(async () => undefined);
    wallet.current = walletState({
      connectInjected,
      injected: [
        {
          info: {
            uuid: 'wallet-one',
            name: 'Wallet One',
            icon: 'data:image/svg+xml,%3Csvg/%3E',
            rdns: 'test.one',
          },
          provider: {},
        },
      ],
    });
    await mount();
    await click(button('Use a recovery phrase or key'));
    expect(container.textContent).toContain('Use your own keys');
    expect(container.textContent).toContain('Browser wallet');
    const row = Array.from(container.querySelectorAll('button')).find((element) =>
      element.textContent?.includes('Wallet One')
    );
    expect(row).toBeDefined();
    await click(row!);
    expect(connectInjected).toHaveBeenCalledWith('wallet-one');
  })();
}
test(a_browser_wallet_row_connects_that_wallet.name, a_browser_wallet_row_connects_that_wallet);

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function settle() {
  await act(async () => {
    // history.back() resolves asynchronously; jsdom fires popstate on its own tick.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function a_different_email_returns_to_the_email_step_without_a_second_entry() {
  return (async () => {
    wallet.current = walletState({ sendEmailCode: vi.fn(async () => undefined) });
    await mount();
    const start = window.history.length;
    await click(container.querySelector<HTMLButtonElement>('button.pax-wallet-choice')!);
    await typeInto(
      container.querySelector<HTMLInputElement>('#signin-email')!,
      'someone@example.test'
    );
    await click(button('Send code'));
    expect(container.querySelector('[data-view="embedded-code"]')).not.toBeNull();
    expect(window.history.length).toBe(start + 2);

    await click(button('Use a different email'));
    await settle();
    expect(container.querySelector('[data-view="embedded-signin"]')).not.toBeNull();
    expect(window.history.state?.onboarding).toBe('embedded-signin');
    expect(container.querySelector<HTMLInputElement>('#signin-email')!.value).toBe('');

    // One back from the email step reaches the welcome: no second email entry was left behind.
    await act(async () => {
      button('Back').click();
    });
    await settle();
    expect(container.querySelector('[data-view="welcome"]')).not.toBeNull();
    expect(window.history.state?.onboarding).toBe('welcome');
  })();
}
test(
  a_different_email_returns_to_the_email_step_without_a_second_entry.name,
  a_different_email_returns_to_the_email_step_without_a_second_entry
);

function typed_sign_in_text_holds_the_first_run_frame() {
  return (async () => {
    await mount();
    expect(firstRunHeld()).toBe(false);
    await click(container.querySelector<HTMLButtonElement>('button.pax-wallet-choice')!);
    await typeInto(
      container.querySelector<HTMLInputElement>('#signin-email')!,
      'someone@example.test'
    );
    expect(firstRunHeld()).toBe(true);
    expect(container.querySelector('main[data-first-run-hold]')).not.toBeNull();
    await typeInto(container.querySelector<HTMLInputElement>('#signin-email')!, '');
    expect(firstRunHeld()).toBe(false);
  })();
}
test(
  typed_sign_in_text_holds_the_first_run_frame.name,
  typed_sign_in_text_holds_the_first_run_frame
);

function each_device_row_opens_its_setup_flow_in_the_first_run_frame_and_cancel_returns_to_the_choice() {
  return (async () => {
    wallet.current = walletState({ hasLocalWallet: false, localState: { hasWallet: false } });
    await mount();
    for (const [row, flow] of [
      ['Create a new wallet', 'create'],
      ['Restore a wallet', 'restore'],
      ['Import a private key', 'import'],
    ] as const) {
      await click(button('Use a recovery phrase or key'));
      const option = Array.from(container.querySelectorAll('button')).find((element) =>
        element.textContent?.includes(row)
      );
      expect(option, row).toBeDefined();
      await click(option!);
      const page = container.querySelector(`main[data-view="setup-${flow}"]`);
      expect(page, flow).not.toBeNull();
      expect(page!.getAttribute('data-host')).toBe('first-run');
      expect(page!.getAttribute('data-replace')).toBe('false');
      await click(button('Cancel setup'));
      await settle();
      expect(container.querySelector('[data-view="self-custody"]')).not.toBeNull();
      await act(async () => {
        button('Back').click();
      });
      await settle();
      expect(container.querySelector('[data-view="welcome"]')).not.toBeNull();
    }
  })();
}
test(
  each_device_row_opens_its_setup_flow_in_the_first_run_frame_and_cancel_returns_to_the_choice.name,
  each_device_row_opens_its_setup_flow_in_the_first_run_frame_and_cancel_returns_to_the_choice
);

function device_rows_are_disabled_with_a_reason_when_the_browser_cannot_keep_a_wallet() {
  return (async () => {
    wallet.current = walletState({
      localAvailable: false,
      injected: [],
      hasLocalWallet: false,
      localState: { hasWallet: false },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<Onboarding initialStep="self-custody" />);
    });
    const option = Array.from(container.querySelectorAll('button')).find((element) =>
      element.textContent?.includes('Create a new wallet')
    );
    expect(option?.disabled).toBe(true);
    expect(container.textContent).toContain('This browser cannot keep an encrypted wallet.');
  })();
}
test(
  device_rows_are_disabled_with_a_reason_when_the_browser_cannot_keep_a_wallet.name,
  device_rows_are_disabled_with_a_reason_when_the_browser_cannot_keep_a_wallet
);

function the_code_submits_at_its_sixth_digit_and_a_disabled_button_says_what_it_waits_for() {
  return (async () => {
    const verifyEmailCode = vi.fn(async () => undefined);
    wallet.current = walletState({ sendEmailCode: vi.fn(async () => undefined), verifyEmailCode });
    await mount();
    await click(container.querySelector<HTMLButtonElement>('button.pax-wallet-choice')!);
    const send = button('Send code');
    expect(send.disabled).toBe(true);
    expect(document.getElementById(send.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Enter your email to get a code.'
    );
    await typeInto(
      container.querySelector<HTMLInputElement>('#signin-email')!,
      'someone@example.test'
    );
    expect(button('Send code').getAttribute('aria-describedby')).toBeNull();
    await click(button('Send code'));

    const verify = button('Verify code');
    expect(
      document.getElementById(verify.getAttribute('aria-describedby') ?? '')?.textContent
    ).toBe('Enter the code from the email.');
    await typeInto(container.querySelector<HTMLInputElement>('#signin-code')!, '12345');
    expect(verifyEmailCode).not.toHaveBeenCalled();
    await typeInto(container.querySelector<HTMLInputElement>('#signin-code')!, '123 456');
    expect(container.querySelector<HTMLInputElement>('#signin-code')!.value).toBe('123456');
    expect(verifyEmailCode).toHaveBeenCalledTimes(1);
    expect(verifyEmailCode).toHaveBeenCalledWith('someone@example.test', '123456');
  })();
}
test(
  the_code_submits_at_its_sixth_digit_and_a_disabled_button_says_what_it_waits_for.name,
  the_code_submits_at_its_sixth_digit_and_a_disabled_button_says_what_it_waits_for
);

function send_a_new_code_calls_the_same_send_again_for_the_same_address() {
  return (async () => {
    vi.useFakeTimers();
    const sendEmailCode = vi.fn(async () => undefined);
    wallet.current = walletState({ sendEmailCode, verifyEmailCode: vi.fn(async () => undefined) });
    await mount();
    await click(container.querySelector<HTMLButtonElement>('button.pax-wallet-choice')!);
    await typeInto(
      container.querySelector<HTMLInputElement>('#signin-email')!,
      'someone@example.test'
    );
    await click(button('Send code'));
    expect(button('Resend code in 0:30').disabled).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(button('Resend code in 0:01').disabled).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(button('Resend code').disabled).toBe(false);
    await click(button('Resend code'));
    expect(sendEmailCode).toHaveBeenCalledTimes(2);
    expect(sendEmailCode).toHaveBeenLastCalledWith('someone@example.test');
    expect(container.textContent).toContain('A new code is on its way.');
  })();
}

function a_rejected_code_shows_a_fixed_line_and_never_the_provider_text() {
  return (async () => {
    const verifyEmailCode = vi.fn(async () => {
      throw new Error('provider internal text');
    });
    wallet.current = walletState({ sendEmailCode: vi.fn(async () => undefined), verifyEmailCode });
    await mount();
    await click(container.querySelector<HTMLButtonElement>('button.pax-wallet-choice')!);
    await typeInto(
      container.querySelector<HTMLInputElement>('#signin-email')!,
      'someone@example.test'
    );
    await click(button('Send code'));
    await typeInto(container.querySelector<HTMLInputElement>('#signin-code')!, '000000');
    await act(async () => undefined);
    expect(container.textContent).toContain('That code is not right. Check it and try again.');
    expect(container.textContent).not.toContain('provider internal text');
  })();
}
test(
  a_rejected_code_shows_a_fixed_line_and_never_the_provider_text.name,
  a_rejected_code_shows_a_fixed_line_and_never_the_provider_text
);
test(
  send_a_new_code_calls_the_same_send_again_for_the_same_address.name,
  send_a_new_code_calls_the_same_send_again_for_the_same_address
);
