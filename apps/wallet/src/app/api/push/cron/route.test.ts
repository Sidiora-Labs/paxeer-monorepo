import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  campaigns: vi.fn(),
  inactivity: vi.fn(),
  watch: vi.fn(),
  add: vi.fn(),
  all: vi.fn(),
}));
vi.mock('@/server/push-service', () => ({
  processPendingCampaigns: calls.campaigns,
  sendInactivityNudges: calls.inactivity,
}));
vi.mock('@/server/transfer-watch', () => ({ watchTransfers: calls.watch }));
vi.mock('@/server/push-store', async (original) => ({
  ...(await original<typeof import('@/server/push-store')>()),
  addCampaign: calls.add,
  getAllCampaigns: calls.all,
}));

import { GET, HEAD, POST } from './route';

const admin = 'local-cron-test-credential-000000000000';
const transfers = { wallets: 1, sent: 2, failed: 0, explorerFailures: 0, busy: false };

beforeEach(() => {
  vi.stubEnv('PUSH_ADMIN_KEY', admin);
  calls.campaigns.mockResolvedValue({ processed: 0, results: [] });
  calls.inactivity.mockResolvedValue({ total: 0, sent: 0, failed: 0, removed: 0 });
  calls.watch.mockResolvedValue(transfers);
  calls.add.mockResolvedValue(undefined);
  calls.all.mockResolvedValue([]);
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

function request(method = 'GET', body?: unknown, authorized = true) {
  return new NextRequest('https://wallet.example/wallet/api/push/cron', {
    method,
    headers: authorized ? { 'x-push-admin-key': admin, 'content-type': 'application/json' } : {},
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test('cron runs the transfer watcher after both existing jobs complete', async () => {
  let finishCampaigns!: () => void;
  let finishInactivity!: () => void;
  calls.campaigns.mockReturnValue(
    new Promise((resolve) => {
      finishCampaigns = () => resolve({ processed: 0, results: [] });
    })
  );
  calls.inactivity.mockReturnValue(
    new Promise((resolve) => {
      finishInactivity = () => resolve({ total: 0, sent: 0, failed: 0, removed: 0 });
    })
  );
  const response = GET(request());
  expect(calls.watch).not.toHaveBeenCalled();
  finishCampaigns();
  await Promise.resolve();
  expect(calls.watch).not.toHaveBeenCalled();
  finishInactivity();
  const result = await response;
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('no-store');
  expect(await result.json()).toMatchObject({
    ok: true,
    transfers,
    campaigns: { processed: 0 },
    inactivity: { sent: 0 },
  });
  expect(calls.watch).toHaveBeenCalledTimes(1);
  expect(calls.inactivity).toHaveBeenCalledWith(3 * 24 * 60 * 60 * 1000);
});

test('unauthorized cron requests cannot read transfers or send pushes', async () => {
  const result = await GET(request('GET', undefined, false));
  expect(result.status).toBe(401);
  expect(calls.watch).not.toHaveBeenCalled();
  expect(calls.campaigns).not.toHaveBeenCalled();
  expect(calls.inactivity).not.toHaveBeenCalled();
});

test.each(['campaigns', 'inactivity'] as const)(
  'cron still watches transfers after a failed %s job and waits for the other job',
  async (failed) => {
    const other = failed === 'campaigns' ? 'inactivity' : 'campaigns';
    let finish!: () => void;
    calls[failed].mockRejectedValue(new Error('Scheduled push work failed'));
    calls[other].mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    const response = GET(request());
    await Promise.resolve();
    await Promise.resolve();
    expect(calls.watch).not.toHaveBeenCalled();
    finish();
    const result = await response;
    expect(calls.watch).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(500);
    expect(await result.text()).not.toContain('Scheduled push work failed');
  }
);

test('cron reports explorer failures without discarding the existing job results', async () => {
  calls.watch.mockResolvedValue({ ...transfers, sent: 0, explorerFailures: 1 });
  const result = await GET(request());
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({
    campaigns: { processed: 0 },
    transfers: { explorerFailures: 1 },
  });
});

test('watcher storage failures use the existing error boundary', async () => {
  calls.watch.mockRejectedValue(new Error('Transfer storage unavailable'));
  const result = await GET(request());
  expect(result.status).toBe(500);
  expect(await result.text()).not.toContain('Transfer storage unavailable');
});

test('campaign creation and inspection retain their existing behavior without starting a watch', async () => {
  const created = await POST(
    request('POST', { id: 'notice', title: 'Notice', body: 'A new announcement' })
  );
  expect(created.status).toBe(200);
  expect(calls.add).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'notice', url: '/wallet/' })
  );
  calls.all.mockResolvedValue([{ id: 'notice' }]);
  const inspected = await HEAD(request('HEAD'));
  expect(inspected.status).toBe(200);
  expect(inspected.headers.get('x-campaign-count')).toBe('1');
  expect(calls.watch).not.toHaveBeenCalled();
});
