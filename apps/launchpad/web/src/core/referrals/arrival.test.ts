// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { captureArrival, forgetArrival } from './arrival';

const receipt = { arrivalId: crypto.randomUUID(), expiresAt: Math.floor(Date.now()/1000) + 604800, inviter: '0x1234…abcd' };
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

test('captures exactly once without credentials and preserves the current history entry', async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ ...receipt, ignored: true }));
  vi.stubGlobal('fetch', send);
  history.replaceState({ page: 3 }, '', '/?keep=1&ref=azAZ0192_-bc#here');
  const length = history.length;
  await Promise.all([captureArrival(), captureArrival()]);
  expect(history.length).toBe(length);
  expect(history.state).toEqual({ page: 3 });
  expect(location.search + location.hash).toBe('?keep=1#here');
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(expect.stringMatching(/referrals:click\?arrival=true$/), expect.objectContaining({
    method: 'POST', credentials: 'omit', body: '{"code":"azAZ0192_-bc"}',
    headers: expect.objectContaining({ 'Idempotency-Key': expect.stringMatching(/^[a-f0-9-]{36}$/) }),
  }));
  expect(JSON.parse(localStorage.getItem('incipio.referral.v1')!)).toEqual(receipt);
  forgetArrival('stale');
  expect(localStorage.length).toBe(1);
  forgetArrival(receipt.arrivalId);
  expect(localStorage.length).toBe(0);
});

test.each(['short', 'a123456789012', '12345678901!', '123456789012&ref=abcdefghijkl'])('drops malformed or ambiguous %s', async ref => {
  vi.stubGlobal('fetch', vi.fn());
  history.replaceState(null, '', '/?ref=' + ref);
  await captureArrival();
  expect(fetch).not.toHaveBeenCalled();
  expect(location.search).toBe('');
});

test.each([{ expiresAt: 1 }, { inviter: '0x' + '1'.repeat(40) }, { arrivalId: '' }])('rejects invalid receipts %o', async invalid => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...receipt, ...invalid })));
  history.replaceState(null, '', '/?ref=123456789012');
  await captureArrival();
  expect(localStorage.length).toBe(0);
});
