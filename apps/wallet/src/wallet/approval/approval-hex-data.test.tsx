// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { preferencesRepository } from '@/platform/storage/repositories';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { ApprovedWalletProvider } from './ApprovalHost';
import { NodeDouble } from './test-support';

const DATA = `0x12345678${'ab'.repeat(256)}` as const;
let current: WalletContextValue;
let node: NodeDouble;
let view: Mounted | undefined;

function Probe() {
  const wallet = useWallet();
  useLayoutEffect(() => {
    current = wallet;
  });
  return null;
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  localStorage.clear();
  sessionStorage.clear();
  node = new NodeDouble();
});

afterEach(async () => {
  await view?.unmount();
  view = undefined;
  node.destroy();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

test.each([
  { developerMode: false, showHexData: false },
  { developerMode: true, showHexData: false },
  { developerMode: false, showHexData: true },
  { developerMode: true, showHexData: true },
])('Call data with developerMode=$developerMode and showHexData=$showHexData', async (preferences) => {
  preferencesRepository.update((saved) => ({ ...saved, ...preferences }));
  view = await mount(
    <LocaleProvider>
      <ApprovedWalletProvider
        config={null}
        identity={null}
        eventTarget={new EventTarget()}
        local={{ store: createMemoryStore() }}
        localReadProvider={node}
      >
        <Probe />
      </ApprovedWalletProvider>
    </LocaleProvider>
  );
  await act(async () => current.restoreLocalWallet(`${'test '.repeat(11)}junk`, '593827'));
  let pending!: Promise<unknown>;
  await act(async () => {
    pending = current.sendTransaction({
      to: '0x1111111111111111111111111111111111111111',
      data: DATA,
      value: 0n,
      chainId: 125,
      gas: 21000n,
      maxFeePerGas: 2n,
      maxPriorityFeePerGas: 1n,
      nonce: 0,
    }).catch((error: unknown) => error);
  });
  await view.until(() => document.querySelector('dialog dt') !== null, 'approval prompt');
  const label = Array.from(document.querySelectorAll('dialog dt')).find(
    (entry) => entry.textContent === 'Call data'
  );
  expect(label).toBeDefined();
  const value = label!.nextElementSibling!;
  if (preferences.developerMode && preferences.showHexData) {
    expect(value.textContent).toBe(DATA);
    const code = value.querySelector('code');
    expect(code?.classList.contains('font-mono')).toBe(true);
    expect(code?.classList.contains('whitespace-pre-wrap')).toBe(true);
    expect(code?.classList.contains('break-all')).toBe(true);
  } else {
    expect(value.textContent).toBe('0x12345678 \u00b7 260 bytes');
    expect(value.querySelector('code')).toBeNull();
  }
  expect(node.sent).toEqual([]);
  const reject = document.querySelector<HTMLButtonElement>('[data-approval-reject]');
  expect(reject).not.toBeNull();
  await act(async () => reject!.click());
  await expect(pending).resolves.toMatchObject({ code: 4001 });
  expect(node.sent).toEqual([]);
});
