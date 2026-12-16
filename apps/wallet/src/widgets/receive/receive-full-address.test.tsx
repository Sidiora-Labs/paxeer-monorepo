// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AddressPill, CopyButton } from '@/components/ui/controls';
import { rootNetwork } from '@/lib/networks';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { COPY_FEEDBACK_MS } from '@/theme/motion';
import { walletAccount } from '@/wallet/WalletProvider';
import { useCopyAddress } from '@/widgets/accounts/accountFacts';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { kitToast } from '@/widgets/shell/kit';
import { ReceiveAddressView } from './ReceiveWidget';

vi.mock('@/widgets/shell/kit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/widgets/shell/kit')>()),
  kitToast: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const account = walletAccount('local', address, 'Account 1');
const writeText = vi.fn<(value: string) => Promise<void>>();
const execCommand = vi.fn();
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const execDescriptor = Object.getOwnPropertyDescriptor(document, 'execCommand');
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(kitToast).mockClear();
  writeText.mockReset().mockResolvedValue(undefined);
  execCommand.mockReset().mockReturnValue(true);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else Reflect.deleteProperty(navigator, 'clipboard');
  if (execDescriptor) Object.defineProperty(document, 'execCommand', execDescriptor);
  else Reflect.deleteProperty(document, 'execCommand');
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

async function renderReceive(iface: 'phone' | 'desktop' = 'phone') {
  await act(async () =>
    root.render(
      <LocaleProvider>
        <ShellProvider interface={iface}>
          <ReceiveAddressView
            network={rootNetwork()}
            activeAccount={account}
            mode="local"
            status="ready"
          />
        </ShellProvider>
      </LocaleProvider>
    )
  );
}

function copyButton() {
  return container.querySelector<HTMLButtonElement>('button[aria-label="Copy address"]')!;
}

test.each(['phone', 'desktop'] as const)(
  'renders the full selectable address under the QR on %s',
  async (iface) => {
    await renderReceive(iface);
    const text = container.querySelector('[data-receive-address] .font-mono');
    expect(address).toHaveLength(42);
    expect(text?.textContent).toBe(address);
    expect(text?.classList.contains('break-all')).toBe(true);
    expect(text?.classList.contains('select-text')).toBe(true);
    expect(container.querySelector('[data-receive-address]')?.textContent).toContain('Paxeer');
    const qr = container.querySelector('[data-ui="qr-card"]')!;
    expect(qr.compareDocumentPosition(text!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
);

test.each(['resolved', 'rejecting', 'unsettled'] as const)(
  'a %s clipboard confirms in place and with Address copied',
  async (kind) => {
    if (kind === 'rejecting') writeText.mockRejectedValue(new Error('Copy refused'));
    if (kind === 'unsettled') writeText.mockImplementation(() => new Promise(() => {}));
    await renderReceive();
    await act(async () => {
      copyButton().click();
      if (kind === 'unsettled') await vi.advanceTimersByTimeAsync(1000);
    });
    expect(writeText).toHaveBeenCalledWith(address);
    expect(container.querySelector('[data-receive-status]')?.textContent).toBe('Copied');
    expect(copyButton().querySelector('svg')?.classList.contains('invisible')).toBe(false);
    expect(
      copyButton().querySelector('.grid > span:last-child')?.classList.contains('invisible')
    ).toBe(false);
    expect(kitToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Address copied', variant: 'success' })
    );
    if (kind !== 'resolved') expect(execCommand).toHaveBeenCalledWith('copy');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(COPY_FEEDBACK_MS - 1);
    });
    expect(container.querySelector('[data-receive-status]')?.textContent).toBe('Copied');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(container.querySelector('[data-receive-status]')?.textContent).toBe('');
  }
);

test('a total failure shows the failure toast and no success feedback', async () => {
  writeText.mockRejectedValue(new Error('Copy refused'));
  execCommand.mockReturnValue(false);
  await renderReceive();
  await act(async () => copyButton().click());
  expect(container.querySelector('[data-receive-status]')?.textContent).toBe('');
  expect(kitToast).toHaveBeenCalledWith(
    expect.objectContaining({ variant: 'destructive', title: 'The address could not be copied' })
  );
  expect(kitToast).toHaveBeenCalledOnce();
});

function AccountCopy({ onCopied }: { onCopied(): void }) {
  const { copied, copy } = useCopyAddress(address, onCopied);
  return <button onClick={() => void copy()}>{copied ? 'Copied' : 'Copy address'}</button>;
}

test.each(['button', 'pill', 'account'] as const)(
  '%s calls onCopied only after a successful fallback',
  async (kind) => {
    const onCopied = vi.fn();
    const onCopyFailed = vi.fn();
    writeText.mockRejectedValue(new Error('Copy refused'));
    await act(async () =>
      root.render(
        kind === 'button' ? (
          <CopyButton
            value={address}
            label="Copy address"
            onCopied={onCopied}
            onCopyFailed={onCopyFailed}
          />
        ) : kind === 'pill' ? (
          <AddressPill
            address={address}
            display={address}
            label="Copy address"
            onCopied={onCopied}
            onCopyFailed={onCopyFailed}
          />
        ) : (
          <AccountCopy onCopied={onCopied} />
        )
      )
    );
    execCommand.mockReturnValue(false);
    await act(async () => container.querySelector('button')!.click());
    expect(onCopied).not.toHaveBeenCalled();
    if (kind !== 'account') expect(onCopyFailed).toHaveBeenCalledOnce();
    execCommand.mockReturnValue(true);
    await act(async () => container.querySelector('button')!.click());
    expect(onCopied).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('Copied');
  }
);
