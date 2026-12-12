import { afterEach, expect, test } from 'vitest';
import { clearAuth, ensureAuth } from './chat-auth';

afterEach(() => clearAuth());

test('chatAuthMessageNamesIncipio', async () => {
  const wallet = '0x00000000000000000000000000000000000000Ab';
  const signed: string[] = [];
  const payload = await ensureAuth(wallet, async ({ message }) => { signed.push(message); return '0xsig'; });
  expect(signed).toHaveLength(1);
  expect(signed[0]).toMatch(/^incipio Auth\nWallet: 0x0{38}ab\nNonce: [0-9a-f]{32}\nExpires At: \S+$/);
  expect(signed[0]).not.toMatch(/Sidiora|Kindle/);
  expect(payload?.message).toBe(signed[0]);
});
