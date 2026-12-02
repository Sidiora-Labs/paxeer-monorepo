// @vitest-environment jsdom
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  NotificationDelivery,
  parseCampaignAnnouncement,
  type CampaignAnnouncement,
} from '@/lib/notification-delivery';
import { preferencesRepository } from '@/platform/storage/repositories';
import type { PushStore } from './push-store';

let directory: string;
let store: PushStore;
let reopen: (directory: string) => PushStore;
let get: typeof import('../app/api/notifications/campaign/route').GET;
let server: Server;
let origin: string;
declare const jsdom: { reconfigure(options: { url: string }): void };
const requested: string[] = [];
const previousDirectory = process.env.PUSH_DATA_DIR;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'wallet-campaign-'));
  process.env.PUSH_DATA_DIR = directory;
  const module = await import('./push-store');
  store = module.pushStore;
  reopen = module.createPushStore;
  ({ GET: get } = await import('../app/api/notifications/campaign/route'));
  server = createServer((request, response) => {
    requested.push(request.url ?? '');
    void get()
      .then(async (result) => {
        response.writeHead(result.status, Object.fromEntries(result.headers));
        response.end(Buffer.from(await result.arrayBuffer()));
      })
      .catch(() => response.writeHead(500).end());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Campaign listener is unavailable');
  origin = `http://127.0.0.1:${address.port}`;
  jsdom.reconfigure({ url: `${origin}/wallet/` });
});

afterAll(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }

  if (previousDirectory === undefined) delete process.env.PUSH_DATA_DIR;
  else process.env.PUSH_DATA_DIR = previousDirectory;
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function campaign_route_returns_no_content_without_a_current_announcement() {
  const response = await fetch(`${origin}/wallet/api/notifications/campaign/`);
  expect(response.status).toBe(204);
  expect(await response.text()).toBe('');
  expect(response.headers.get('cache-control')).toBe('no-store');
  const now = Date.now();
  await store.addCampaign({
    id: 'scheduled',
    title: 'Scheduled update',
    body: 'Scheduled update',
    scheduledAt: now + 60_000,
  });
  const { currentCampaignAnnouncement } = await import('./campaign-announcement');
  expect(await currentCampaignAnnouncement(reopen(directory), now)).toBeNull();
}

async function stored_campaign_crosses_the_route_and_client_with_a_canonical_address_and_survives_restart() {
  const now = Date.now();
  const announcement: CampaignAnnouncement = {
    id: 'network-update',
    title: 'Network update',
    startsAt: now - 1000,
    endsAt: now + 60_000,
    eligibility: {
      text: 'Read the published eligibility rules.',
      sourceUrl: 'https://paxeer.app/rules',
      verifiedAt: now - 2000,
    },
  };
  await store.addCampaign({
    id: announcement.id,
    title: announcement.title,
    body: 'Network update',
    url: '/wallet/surfaces/bridge/',
    announcement,
  });
  const response = await fetch(`${origin}/wallet/api/notifications/campaign/`);
  expect(response.status).toBe(200);
  expect(parseCampaignAnnouncement(await response.json())).toEqual({
    ...announcement,
    url: '/wallet/surfaces/bridge/',
  });
  expect((await reopen(directory).getPendingCampaigns()).map((campaign) => campaign.id)).toContain(
    announcement.id
  );
  const notices: { title: string; options: NotificationOptions }[] = [];
  let delivery = new NotificationDelivery(async (title, options) => {
    notices.push({ title, options });
  });
  await delivery.checkCampaign(now);
  expect(requested.at(-1)).toBe('/wallet/api/notifications/campaign/');
  expect(notices).toHaveLength(1);
  expect(notices[0].title).toBe(announcement.title);
  expect(notices[0].options.data).toMatchObject({
    url: '/wallet/surfaces/bridge/',
    category: 'news',
  });
  delivery.stop();
  delivery = new NotificationDelivery(async (title, options) => {
    notices.push({ title, options });
  });
  await delivery.checkCampaign(now);
  expect(notices).toHaveLength(1);
  delivery.stop();
  const { currentCampaignAnnouncement } = await import('./campaign-announcement');
  expect(await currentCampaignAnnouncement(reopen(directory), announcement.endsAt)).toBeNull();
}

async function campaign_targets_are_refused_outside_the_wallet_at_creation() {
  for (const url of [
    '/',
    '/privacy/',
    '//paxeer.app/wallet/',
    'https://paxeer.app/wallet/',
    '/wallet/../outside/',
    '/wallet/%2e%2e/outside/',
    '/wallet/\\outside/',
  ]) {
    await expect(
      store.addCampaign({
        id: 'invalid-target',
        title: 'Network update',
        body: 'Network update',
        url,
      })
    ).rejects.toThrow('target must belong to the wallet');
  }
  for (const url of [
    '/wallet/surfaces/bridge/',
    '/wallet/?screen=tx-detail&hash=0x1234',
    '/wallet/privacy/',
  ]) {
    const id = `target-${encodeURIComponent(url).slice(0, 50)}`;
    await store.addCampaign({ id, title: 'Network update', body: 'Network update', url });
    expect((await reopen(directory).getCampaign(id))?.url).toBe(url);
  }
}

async function disabled_news_suppresses_the_campaign_without_polling() {
  preferencesRepository.update((current) => ({
    ...current,
    notifications: { ...current.notifications, news: false },
  }));
  const count = requested.length;
  const notices: string[] = [];
  const delivery = new NotificationDelivery(async (title) => {
    notices.push(title);
  });
  await delivery.checkCampaign();
  expect(requested).toHaveLength(count);
  expect(notices).toEqual([]);
  delivery.stop();
}

for (const check of [
  campaign_route_returns_no_content_without_a_current_announcement,
  stored_campaign_crosses_the_route_and_client_with_a_canonical_address_and_survives_restart,
  campaign_targets_are_refused_outside_the_wallet_at_creation,
  disabled_news_suppresses_the_campaign_without_polling,
])
  test(check.name, check);
