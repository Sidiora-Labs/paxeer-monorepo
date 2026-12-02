import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';
import { POST } from './route';

afterEach(() => vi.unstubAllEnvs());

async function chat_route_reports_an_unconfigured_assistant_without_caching() {
  vi.stubEnv('OPENAI_API_KEY', undefined);
  const response = await POST(
    new NextRequest('https://wallet.invalid/wallet/api/chat', {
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
