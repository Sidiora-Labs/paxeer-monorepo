// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeAuthModal } from '@/shell/auth-modal-store';
import { accountRequest, AccountApiError, type AccountSession } from '@/widgets/profile/account-transport';
import { InviteRow, InvitedBy } from './invite-row';

vi.mock('@/widgets/profile/account-transport', async original => ({
  ...await original<typeof import('@/widgets/profile/account-transport')>(), accountRequest: vi.fn(),
}));

const arrival = { arrivalId: crypto.randomUUID(), expiresAt: Math.floor(Date.now()/1000)+600, inviter: '0x1234…abcd' };
const session = { signal: new AbortController().signal } as AccountSession;
const refresh = vi.fn().mockResolvedValue({});
const container = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const render = (scope: AccountSession | null) => act(async () => {
  root.render(<InviteRow arrival={arrival} session={scope} refresh={refresh} />);
});
const click = (index = 0) => act(async () => { container.querySelectorAll('button')[index].click(); });
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(container);
  localStorage.setItem('incipio.referral.v1', JSON.stringify(arrival));
});
afterEach(() => {
  act(() => { root.unmount(); closeAuthModal(); });
  localStorage.clear();
  vi.clearAllMocks();
});

test('only explicit acceptance continues through sign-in and refreshes the dashboard', async () => {
  await render(null);
  expect(container.textContent).toContain(arrival.inviter);
  await click();
  expect(accountRequest).not.toHaveBeenCalled();
  act(() => root.unmount());
  root = createRoot(container);
  await render(session);
  expect(accountRequest).toHaveBeenCalledTimes(1);
  expect(accountRequest).toHaveBeenCalledWith(expect.stringMatching(/referrals:bind$/), expect.objectContaining({
    method: 'POST', body: JSON.stringify({ arrivalId: arrival.arrivalId, consent: true }),
  }), session);
  expect(refresh).toHaveBeenCalledOnce();
  expect(localStorage.length).toBe(0);
  await act(async () => { root.render(<InvitedBy binding={{ attribution: 'referred', referrer: '0x1234' + '0'.repeat(32) + 'abcd' }}/>); });
  expect(container.textContent).toBe('Invited by' + arrival.inviter);
});

test('cancel then unrelated sign-in never binds, and decline clears the receipt', async () => {
  await render(null);
  await click();
  await act(async () => { closeAuthModal(); });
  await render(session);
  await click(1);
  expect(accountRequest).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

test.each([
  ['SELF_INVITE', 'your own invite'], ['INVITE_EXPIRED', 'has expired'],
  ['ALREADY_BOUND', 'already has'], ['ALREADY_TRADED', 'already traded'], ['RAW_ERROR', 'Try again'],
])('explains %s without exposing the error', async (code, text) => {
  vi.mocked(accountRequest).mockRejectedValueOnce(new AccountApiError(409, code));
  await render(session);
  await click();
  expect(container.querySelector('[role=alert]')?.textContent).toContain(text);
  expect(container.textContent).not.toContain(code);
});
