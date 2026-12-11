// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { RuntimeAuthorityProvider } from '@/core/runtime-authority';
import { authorityServer, inlineDigests, type AuthorityAnswer } from '@/core/runtime-authority.test-support';
import { ConnectionPill } from './connection';
import { connectionStatus } from './model';

const realSetImmediate = globalThis.setImmediate;
let root: Root | undefined;
let host: HTMLElement | undefined;

beforeEach(() => {
  (globalThis as { jsdom?: { reconfigure(options: { url: string }): void } }).jsdom?.reconfigure({ url: 'https://localhost/terminal' });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  inlineDigests();
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], now: Date.parse('2026-12-01T12:00:00Z') });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined; host = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function settle() {
  for (let index = 0; index < 3; index++) await new Promise(resolve => realSetImmediate(resolve));
}

async function advance(ms: number, step = 500) {
  for (let elapsed = 0; elapsed < ms; elapsed += step) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(step, ms - elapsed)); await settle(); });
  }
}

async function mount(next: (call: number) => AuthorityAnswer) {
  const server = authorityServer(next);
  vi.stubGlobal('fetch', server.fetch);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(createElement(RuntimeAuthorityProvider, null, createElement(ConnectionPill, { poolAddress: null }))); await settle(); });
  await advance(500);
  return server;
}

const pill = () => host!.querySelector('[role="status"]')!;

test('r007TerminalPillLeavesStableWhileNetworkAuthorityReadsFail', async () => {
  // The model: a failing authority read is never shown as a green "Stable".
  expect(connectionStatus({ online: true, stream: null, freshness: null, authorityFailing: true })).toMatchObject({ label: 'Reconnecting', tone: 'warning' });
  expect(connectionStatus({ online: true, stream: 'live', freshness: 'current', authorityFailing: true })).toMatchObject({ label: 'Reconnecting', tone: 'warning' });
  expect(connectionStatus({ online: true, stream: null, freshness: null, authorityFailing: false })).toMatchObject({ label: 'Stable', tone: 'success' });

  // The pill: Stable while the authority reads succeed, then not Stable once they answer 503,
  // and Stable again after the next good read.
  const script: AuthorityAnswer[] = [
    { kind: 'authority', options: { lifeMs: 20_000 } },
    { kind: 'status', status: 503 },
    { kind: 'status', status: 503 },
  ];
  const server = await mount(call => script[call - 1] ?? { kind: 'authority', options: { lifeMs: 20_000 } });
  expect(pill().textContent).toBe('Stable');
  while (server.calls.length < 2) await advance(1_000);
  await advance(500);
  expect(pill().textContent).not.toBe('Stable');
  expect(pill().getAttribute('aria-label')).toMatch(/out of date/);
  while (server.calls.length < 4) await advance(1_000);
  await advance(500);
  expect(pill().textContent).toBe('Stable');
});
