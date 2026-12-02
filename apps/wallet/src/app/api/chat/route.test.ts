import { existsSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';
import { POST } from './assistant';

afterEach(() => vi.unstubAllEnvs());

function assistant_is_not_exposed_as_a_wallet_http_route() {
  for (const extension of ['ts', 'tsx', 'js', 'jsx']) {
    expect(existsSync(path.join(__dirname, `route.${extension}`))).toBe(false);
  }
}

async function chat_route_reports_an_unconfigured_assistant_without_caching() {
  vi.stubEnv('OPENAI_API_KEY', undefined);
  const response = await POST(
    new NextRequest('https://wallet.invalid/wallet/api/chat/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Hello' }] }),
    })
  );
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    error: { code: 'CHAT_UNAVAILABLE', message: 'The assistant is currently unavailable' },
  });
}

test(
  chat_route_reports_an_unconfigured_assistant_without_caching.name,
  chat_route_reports_an_unconfigured_assistant_without_caching
);
test(
  assistant_is_not_exposed_as_a_wallet_http_route.name,
  assistant_is_not_exposed_as_a_wallet_http_route
);
