import { expect, test, vi } from 'vitest';
import { PaxeerWalletError } from '@/core/wallet-sdk/embedded_sdk/embedded/sdk/types';
import { creationWireDraft, creationWireFixture } from './creation-wire.fixture';
import { plainLaunchError } from './launch-copy';

test('a refused launch releases the signing reservation and can be reviewed again', async () => {
  const fixture = await creationWireFixture();
  const { controller, storage } = fixture;
  try {
    const draft = creationWireDraft();
    await controller.reviewDraft(draft);
    await controller.approve();
    const send = vi.spyOn(fixture.wallet, 'writeContract').mockRejectedValue(
      new Error('wallet request failed', { cause: new PaxeerWalletError('Daily limit reached.', 'spend_daily_limit', 403) }),
    );
    for (const count of [1, 2]) {
      await controller.reviewDraft(draft);
      expect(await controller.create().catch(error => plainLaunchError(error))).toBe('Daily limit reached. Nothing was sent.');
      expect(send).toHaveBeenCalledTimes(count);
      expect(await storage.history()).toHaveLength(0);
      expect(controller.state.attempt).toBeUndefined();
    }
  } finally {
    await fixture.close();
  }
});

test('failed launch cleanup preserves both the refusal and the admitted intent', async () => {
  const fixture = await creationWireFixture();
  const { controller, storage } = fixture;
  try {
    const draft = creationWireDraft();
    await controller.reviewDraft(draft);
    await controller.approve();
    await controller.reviewDraft(draft);
    const send = vi.spyOn(fixture.wallet, 'writeContract').mockRejectedValue(
      new PaxeerWalletError('Daily limit reached.', 'spend_daily_limit', 403),
    );
    vi.spyOn(storage, 'releaseUnsent').mockRejectedValue(new Error('storage denied'));
    expect(await controller.create().catch(plainLaunchError)).toBe('Daily limit reached. Nothing was sent.');
    expect(controller.state.message).toBe('Daily limit reached. Nothing was sent.');
    expect(controller.state.attempt?.state).toBe('signing_locked');
    expect(await storage.history()).toHaveLength(1);
    await expect(controller.create()).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    await fixture.close();
  }
});
