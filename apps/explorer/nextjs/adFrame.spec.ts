import { NextRequest } from 'next/server';

import { afterEach, expect, it, vi } from 'vitest';

const adHost = /coinzilla|czilladx|adx\.ws|adbutler|slise|specify\.sh/i;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function request(path: string, dest = 'iframe', cookie = '') {
  const { middleware } = await import('middleware');
  return middleware(new NextRequest('https://example.test/explorer' + path, {
    nextConfig: { basePath: '/explorer' },
    headers: { cookie, accept: 'text/html', 'sec-fetch-dest': dest },
  }));
}

it.each([ 'coinzilla', 'slise', 'adbutler' ])('separates the %s and text policies from page policy', async(provider) => {
  vi.stubEnv('NEXT_PUBLIC_AD_TEXT_PROVIDER', 'coinzilla');
  vi.stubEnv('NEXT_PUBLIC_AD_BANNER_PROVIDER', provider);
  vi.stubEnv('NEXT_PUBLIC_AD_ADBUTLER_CONFIG_DESKTOP', '{"id":"123","width":728,"height":90}');
  vi.stubEnv('NEXT_PUBLIC_AD_ADBUTLER_CONFIG_MOBILE', '{"id":"456","width":320,"height":100}');
  const { 'default': policy } = await import('./csp/generateCspPolicy');
  expect.soft(policy()).not.toMatch(adHost);
  expect.soft(policy(true)).not.toMatch(adHost);

  for (const slot of [ provider + '-desktop', provider + '-mobile', 'text' ]) {
    const response = await request('/ad-frame/' + slot);
    const html = await response?.text();
    const csp = response?.headers.get('Content-Security-Policy');
    expect(response?.headers.get('set-cookie')).toBeNull();
    expect(response?.headers.get('referrer-policy')).toBe('no-referrer');
    expect(html).toContain('<title>Advertisement</title>');
    expect(html).not.toMatch(/__NEXT_DATA__|_next\/|specify\.sh/);
    expect(csp).toContain('frame-ancestors \'self\'');
    expect(csp).toContain('default-src \'none\'');
    expect(csp).toContain('sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox');
    expect(csp).not.toMatch(/allow-same-origin|specify\.sh/);
    for (const host of [ 'coinzillatag.com', 'cdn.adx.ws', 'servedbyadbutler.com', 'slise.xyz' ]) {
      const selected = slot === 'text' ? host === 'cdn.adx.ws' : host.includes(provider);
      expect(csp?.includes(host)).toBe(selected);
      expect(html?.includes(host)).toBe(selected);
    }
  }
});

it('only serves configured slots as bare frame navigations', async() => {
  vi.stubEnv('NEXT_PUBLIC_AD_BANNER_PROVIDER', 'slise');
  for (const path of [ 'unknown', 'coinzilla-mobile', 'text', 'slise-desktop?q=private' ]) {
    expect((await request('/ad-frame/' + path))?.status).toBe(404);
  }
  expect((await request('/ad-frame/slise-desktop', 'iframe', 'app_profile=private'))?.status).toBe(404);
  expect((await request('/ad-frame/slise-desktop', 'document'))?.status).toBe(404);
});

it('serves the additional provider without accepting placement markup', async() => {
  vi.stubEnv('NEXT_PUBLIC_AD_BANNER_PROVIDER', 'coinzilla');
  vi.stubEnv('NEXT_PUBLIC_AD_BANNER_ADDITIONAL_PROVIDER', 'adbutler');
  vi.stubEnv('NEXT_PUBLIC_AD_ADBUTLER_CONFIG_DESKTOP', '{"id":"123","width":728,"height":90}');
  vi.stubEnv('NEXT_PUBLIC_AD_ADBUTLER_CONFIG_MOBILE', '{"id":"</script>","width":320,"height":100}');
  expect(await (await request('/ad-frame/adbutler-desktop'))?.text()).toContain('placement_123_0');
  expect((await request('/ad-frame/adbutler-mobile'))?.status).toBe(404);
});

it('also isolates the local marketplace asset before page middleware', async() => {
  const response = await request('/assets/configs/marketplace_banner_content.html');
  expect(response?.headers.get('set-cookie')).toBeNull();
  const csp = response?.headers.get('Content-Security-Policy');
  expect(csp).toContain('sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox');
  expect(csp).toContain('frame-ancestors \'self\'');
  expect(csp).not.toMatch(adHost);
});
