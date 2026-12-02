// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { mount } from '@/account/test/render';
import { AddAccount } from './AddAccount';
import { AccountSetupHost, resetAccountSetup } from './setupWindow';

const shell = vi.hoisted(() => ({
  closeSheet: () => undefined as void,
  openSheet: vi.fn(),
  pop: vi.fn(),
  ui: 'desktop' as 'desktop' | 'phone',
}));

vi.mock('@/components/nav/DesktopHeader', () => ({ DesktopHeader: () => <header data-desktop-header="" /> }));
vi.mock('@/theme/interface', () => ({ useInterface: () => shell.ui }));
vi.mock('@/providers/LocaleProvider', () => ({
  useLocale: () => ({ t: { settings: { addOrConnect: 'Add or connect wallet' } } }),
}));
vi.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ hasLocalWallet: true }) }));
vi.mock('@/components/onboarding/EmbeddedSignIn', () => ({ EmbeddedSignIn: () => <div data-sign-in="" /> }));
vi.mock('@/widgets/shell/useShell', () => ({
  useShell: () => ({ pop: shell.pop, closeSheet: () => shell.closeSheet(), openSheet: shell.openSheet }),
  useShellHeader: () => undefined,
}));
vi.mock('@/widgets/walletSetup', () => ({
  AddOrConnect: (p: { onChoose(flow: string): void }) => (
    <button type="button" data-choose-create="" onClick={() => p.onChoose('create')}>
      Create a new wallet
    </button>
  ),
  WalletSetup: (p: { flow: string; replace?: boolean; onCancel(): void }) => (
    <div data-setup-flow={p.flow} data-replace={String(Boolean(p.replace))}>
      <button type="button" data-setup-cancel="" onClick={p.onCancel}>
        Cancel
      </button>
    </div>
  ),
}));

afterEach(() => {
  resetAccountSetup();
  shell.openSheet.mockReset();
  shell.ui = 'desktop';
  document.body.innerHTML = '';
});

// jsdom has no window scroll; the layer puts the scroll position back on close.
window.scrollTo = (() => undefined) as typeof window.scrollTo;

/** The shell stand-in: the `add` dialog (closed by `closeSheet`) beside the always-mounted host. */
function Harness() {
  const [open, setOpen] = useState(true);
  shell.closeSheet = () => setOpen(false);
  return (
    <>
      <div data-shell-window="">
        <main data-shell-main="" tabIndex={-1} />
      </div>
      {open ? (
        <div role="dialog" aria-label="Add or connect wallet">
          <AddAccount />
        </div>
      ) : null}
      <AccountSetupHost />
    </>
  );
}

test('choosing create on the desktop closes the add dialog and mounts the flow in the window layer', async () => {
  const view = await mount(<Harness />);
  await view.click('[data-choose-create]');
  expect(document.querySelector('[data-accounts-add]')).toBeNull();
  expect(document.querySelectorAll('[role="dialog"]:not([data-window-layer]), [role="alertdialog"]').length).toBe(0);
  const flow = document.querySelector('[data-window-layer] [data-window-content] [data-setup-flow="create"]');
  expect(flow).not.toBeNull();
  expect(flow?.getAttribute('data-replace')).toBe('true');
  await view.unmount();
});

test('cancelling the flow on the desktop closes the layer and reopens add', async () => {
  const view = await mount(<Harness />);
  await view.click('[data-choose-create]');
  const cancel = document.querySelector<HTMLButtonElement>('[data-setup-cancel]');
  expect(cancel).not.toBeNull();
  await act(async () => cancel!.click());
  expect(document.querySelector('[data-window-layer]')).toBeNull();
  expect(shell.openSheet).toHaveBeenCalledWith({ name: 'accounts' }, { page: 'add' });
  await view.unmount();
});

test('choosing create on the phone keeps the flow inside the add page', async () => {
  shell.ui = 'phone';
  const view = await mount(<Harness />);
  await view.click('[data-choose-create]');
  expect(document.querySelector('[data-accounts-add] [data-setup-flow="create"]')).not.toBeNull();
  expect(document.querySelector('[data-window-layer]')).toBeNull();
  await view.unmount();
});
