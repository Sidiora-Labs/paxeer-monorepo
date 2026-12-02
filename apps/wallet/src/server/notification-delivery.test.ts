// @vitest-environment jsdom
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { NotificationDelivery } from '@/lib/notification-delivery';
import { initBlockscout } from '@/lib/data/client';
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { PAXEER_CONFIG } from '@/lib/constants';
import { preferencesRepository } from '@/platform/storage/repositories';
import transactions from '../../../../services/platform/hosted/indexer/src/explorer_fixtures/transactions.json';
import firstPage from '../../../../services/platform/hosted/indexer/src/explorer_fixtures/token_transfers_page1.json';
import secondPage from '../../../../services/platform/hosted/indexer/src/explorer_fixtures/token_transfers_page2.json';

let server: Server;
let origin: string;
declare const jsdom: { reconfigure(options: { url: string }): void };
let published = false;

beforeAll(async () => {
  server = createServer((request, response) => {
    try {
      const url = new URL(request.url ?? '', origin);
      const contract = parseWalletReadRequest(url, request.method);
      const body = url.pathname.endsWith('/transactions')
        ? transactions
        : published && !url.searchParams.has('block_number')
          ? firstPage
          : secondPage;
      response
        .writeHead(200, {
          ...walletReadResponseHeaders(contract),
          'Content-Type': 'application/json',
        })
        .end(JSON.stringify(body));
    } catch {
      response.writeHead(400).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Notification history listener is unavailable');
  origin = `http://127.0.0.1:${address.port}`;
  jsdom.reconfigure({ url: `${origin}/wallet/` });
  initBlockscout({ baseUrl: `${origin}/wallet/api/wallet` });
});

afterAll(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

async function incoming_transfer_links_use_the_committed_hash_and_disabled_categories_stay_silent() {
  const address = transactions.items[0].to.hash;
  for (const enabled of [true, false]) {
    localStorage.clear();
    preferencesRepository.update((current) => ({
      ...current,
      notifications: { ...current.notifications, tx_received: enabled },
    }));
    const notices: NotificationOptions[] = [];
    let delivery = new NotificationDelivery(async (_title, options) => {
      notices.push(options);
    });
    published = false;
    await delivery.checkIncoming(address, PAXEER_CONFIG.chainId);
    expect(notices).toEqual([]);
    published = true;
    await delivery.checkIncoming(address, PAXEER_CONFIG.chainId);
    expect(notices).toHaveLength(enabled ? 1 : 0);
    if (enabled) {
      const target = new URL(notices[0].data.url, origin);
      expect(target.pathname).toBe('/wallet/');
      expect(target.searchParams.get('screen')).toBe('tx-detail');
      expect(target.searchParams.get('hash')).toBe(firstPage.items[2].transaction_hash);
    }
    delivery.stop();
    delivery = new NotificationDelivery(async (_title, options) => {
      notices.push(options);
    });
    await delivery.checkIncoming(address, PAXEER_CONFIG.chainId);
    expect(notices).toHaveLength(enabled ? 1 : 0);
    delivery.stop();
  }
}

test(
  incoming_transfer_links_use_the_committed_hash_and_disabled_categories_stay_silent.name,
  incoming_transfer_links_use_the_committed_hash_and_disabled_categories_stay_silent
);
