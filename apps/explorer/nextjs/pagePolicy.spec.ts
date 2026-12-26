import { NextRequest } from 'next/server';

import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([ 'none', '', 'coin' + 'zilla' ])('keeps page policies free of advertising origins with "%s"', async(provider) => {
  vi.stubEnv('NEXT_PUBLIC_AD_TEXT_PROVIDER', provider);
  vi.stubEnv('NEXT_PUBLIC_AD_BANNER_PROVIDER', provider);
  const { 'default': policy } = await import('./csp/generateCspPolicy');
  for (const privateMode of [ false, true ]) {
    expect(policy(privateMode)).not.toMatch(/(?:coin|c)zilla|adx\.ws|(?:servedbyad|ad)butler|sli(?:se|secdn)\.xyz|specify\.sh/i);
  }
});

it('isolates the local marketplace asset before page middleware', async() => {
  const { middleware } = await import('middleware');
  const response = await middleware(new NextRequest('https://example.test/explorer/assets/configs/marketplace_banner_content.html', {
    nextConfig: { basePath: '/explorer' },
    headers: { accept: 'text/html' },
  }));
  expect(response?.headers.get('set-cookie')).toBeNull();
  const csp = response?.headers.get('Content-Security-Policy');
  expect(csp).toContain('sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox');
  expect(csp).toContain('frame-ancestors \'self\'');
});
