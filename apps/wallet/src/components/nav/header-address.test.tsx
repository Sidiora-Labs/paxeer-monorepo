// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ShellHeader } from './ShellHeader';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it('shows the account name and short address in the account button', async () => {
  const onPress = vi.fn();
  await act(async () => {
    root.render(
      <ShellHeader
        variant="root-account"
        account={{ name: 'Account 1', address: ADDRESS, onPress }}
      />
    );
  });
  const button = container.querySelector<HTMLButtonElement>('[data-shell-account]')!;
  expect(button.textContent).toContain('Account 1');
  expect(button.textContent).toContain('0xf39F\u20262266');
  expect(button.getAttribute('aria-label')).toContain('Account 1, 0xf39F\u20262266');
  const address = button.querySelector('.font-mono');
  expect(address?.textContent).toBe('0xf39F\u20262266');
  expect(address?.classList.contains('text-footnote')).toBe(true);
  expect(address?.classList.contains('text-pax-secondary')).toBe(true);
  expect(address?.classList.contains('truncate')).toBe(true);
  await act(async () => button.click());
  expect(onPress).toHaveBeenCalledOnce();
});

it.each(['', undefined])('omits the address line when the address is %s', async (address) => {
  await act(async () => {
    root.render(
      <ShellHeader variant="root-account" account={{ name: 'Account 1', address, onPress() {} }} />
    );
  });
  const button = container.querySelector('[data-shell-account]')!;
  expect(button.textContent).toContain('Account 1');
  expect(button.querySelector('.font-mono')).toBeNull();
  expect(button.getAttribute('aria-label')).toBe('Accounts, Account 1');
});

it.each(['root-search', 'large-title'] as const)('keeps %s avatar-only', async (variant) => {
  await act(async () => {
    root.render(
      <ShellHeader
        variant={variant === 'root-search' ? 'root-search' : 'root-account'}
        largeTitle={variant === 'large-title'}
        title="Wallet"
        account={{ name: 'Account 1', address: ADDRESS, onPress() {} }}
      />
    );
  });
  const button = container.querySelector('[data-shell-account]')!;
  expect(button.textContent).not.toContain('0xf39F');
  expect(button.getAttribute('aria-label')).not.toContain('0xf39F');
});
