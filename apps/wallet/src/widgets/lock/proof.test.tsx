// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VaultError } from '@/lib/wallet/v2/vault';
import { readPinFormat } from '@/platform/storage/pin-format';
import {
  ProofHost,
  type ProofOptions,
  type ProofReason,
  requestProof,
  resetProofForTests,
} from './proof';
import { buttonByText, cleanup, click, flush, key, render } from './test-kit';

const wallet = {
  pinFormat: readPinFormat,
  localState: {
    hasWallet: true,
    address: undefined,
    kind: 'phrase',
    hasPasskey: false,
    locked: false,
    waitSeconds: 0,
  },
  refreshLocalState: vi.fn(async () => undefined),
};

vi.mock('@/wallet/WalletProvider', () => ({ useWallet: () => wallet }));

beforeEach(() => resetProofForTests());
afterEach(async () => {
  await cleanup();
  resetProofForTests();
});

async function ask(reason: ProofReason, options?: ProofOptions) {
  let pending!: ReturnType<typeof requestProof>;
  await act(async () => {
    pending = requestProof(reason, options);
  });
  // Wrapped: an async function would flatten the proof's own promise into its result.
  return { pending };
}

const field = () => document.querySelector<HTMLElement>('[data-part=pin-field]')!;

describe('proof prompt', () => {
  it('resolves null when no host is mounted', async () => {
    await expect(requestProof('reveal-phrase')).resolves.toBeNull();
  });

  it('resolves with the PIN entered', async () => {
    await render(<ProofHost />);
    let result: unknown = 'pending';
    void (await ask('reveal-phrase')).pending.then((value) => (result = value));
    expect(document.querySelector('[data-view=proof]')).not.toBeNull();
    for (const digit of '593827') await key(field(), digit);
    await key(field(), 'Enter');
    await flush();
    expect(result).toEqual({ kind: 'pin', pin: '593827' });
    expect(document.querySelector('[data-view=proof]')).toBeNull();
  });

  it('resolves null on cancel', async () => {
    await render(<ProofHost />);
    const { pending } = await ask('remove-wallet');
    await click(buttonByText('Close'));
    await expect(pending).resolves.toBeNull();
  });

  it('opens one prompt at a time', async () => {
    await render(<ProofHost />);
    const { pending: first } = await ask('reveal-key');
    await expect((await ask('change-pin')).pending).resolves.toBeNull();
    expect(document.querySelectorAll('[data-view=proof]')).toHaveLength(1);
    await click(buttonByText('Close'));
    await expect(first).resolves.toBeNull();
  });

  it('asks again with the wrong-PIN line in place', async () => {
    await render(<ProofHost />);
    await ask('reveal-phrase', { previousError: new VaultError('PIN_REFUSED') });
    expect(document.querySelector('[data-part=pin-line]')?.textContent).toBe(
      'Wrong PIN. Try again.'
    );
  });

  it('resolves null when the host leaves', async () => {
    await render(<ProofHost />);
    const { pending } = await ask('reveal-phrase');
    await cleanup();
    await expect(pending).resolves.toBeNull();
  });
});
