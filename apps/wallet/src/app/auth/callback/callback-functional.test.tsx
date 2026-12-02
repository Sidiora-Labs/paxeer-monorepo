// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { CallbackStatus, finishSignInCallback, SIGN_IN_RETRY } from './CallbackClient';
import {
  rememberSignInReturn,
  signInDestination,
  signInReturnRepository,
  walletReturnAddress,
} from '../return-address';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  signInReturnRepository.remove();
  window.history.replaceState(null, '', '/wallet/');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function sign_in_callback_restores_the_original_send_address() {
  const target = '/wallet/?screen=send&to=recipient';
  window.history.replaceState(null, '', target);
  rememberSignInReturn();
  window.history.replaceState(null, '', '/wallet/auth/callback/');
  const replacements: string[] = [];
  finishSignInCallback((address) => replacements.push(address));
  expect(replacements).toEqual(['/?screen=send&to=recipient']);
  expect(`/wallet${replacements[0]}`).toBe(target);
  expect(signInReturnRepository.read()).toBeNull();
}
test(
  sign_in_callback_restores_the_original_send_address.name,
  sign_in_callback_restores_the_original_send_address
);

function sign_in_retry_preserves_the_original_target_and_opens_the_sign_in_step() {
  window.history.replaceState(null, '', '/wallet/?screen=token-detail&token=asset');
  rememberSignInReturn();
  window.history.replaceState(null, '', `/wallet${SIGN_IN_RETRY}`);
  rememberSignInReturn();
  expect(signInDestination()).toBe('/wallet/?screen=token-detail&token=asset');
  expect(new URL(SIGN_IN_RETRY, window.location.origin).searchParams.get('onboarding')).toBe(
    'embedded-signin'
  );
}
test(
  sign_in_retry_preserves_the_original_target_and_opens_the_sign_in_step.name,
  sign_in_retry_preserves_the_original_target_and_opens_the_sign_in_step
);

function callback_refuses_foreign_outside_and_recursive_return_addresses() {
  for (const target of [
    '//outside.test/wallet/',
    '/account/',
    '/wallet/auth/callback/',
    '/wallet/../outside/',
    '/wallet/\\outside',
    'https://outside.test/wallet/',
  ]) {
    expect(walletReturnAddress(target, window.location.origin)).toBeNull();
    signInReturnRepository.write(target);
    expect(signInDestination()).toBe('/wallet/');
  }
  expect(walletReturnAddress('/wallet/surfaces/bridge/?asset=coin', window.location.origin)).toBe(
    '/wallet/surfaces/bridge/?asset=coin'
  );
}
test(
  callback_refuses_foreign_outside_and_recursive_return_addresses.name,
  callback_refuses_foreign_outside_and_recursive_return_addresses
);

async function callback_waiting_names_progress_and_failure_retries_sign_in() {
  let retried = 0;
  await act(async () =>
    root.render(
      <CallbackStatus
        error={null}
        onRetry={() => {
          retried += 1;
        }}
      />
    )
  );
  expect(container.textContent).toContain('Finishing sign-in…');
  expect(container.querySelector('main')!.getAttribute('aria-busy')).toBe('true');
  await act(async () =>
    root.render(
      <CallbackStatus
        error="Sign-in did not finish."
        onRetry={() => {
          retried += 1;
        }}
      />
    )
  );
  expect(container.textContent).not.toContain('Finishing sign-in…');
  expect(document.activeElement?.tagName).toBe('H1');
  await act(async () => container.querySelector('button')!.click());
  expect(retried).toBe(1);
}
test(
  callback_waiting_names_progress_and_failure_retries_sign_in.name,
  callback_waiting_names_progress_and_failure_retries_sign_in
);
