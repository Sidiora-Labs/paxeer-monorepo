import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_AD_BANNER_PROVIDER', 'none');
  vi.stubEnv('NEXT_PUBLIC_RE_CAPTCHA_APP_SITE_KEY', undefined);
  vi.stubEnv('NEXT_PUBLIC_AD_TEXT_PROVIDER', 'none');
  vi.stubEnv('NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID', undefined);
  vi.stubEnv('NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED', 'false');
  vi.stubEnv('NEXT_PUBLIC_NETWORK_ID', '125');
  vi.stubEnv('NEXT_PUBLIC_NETWORK_NAME', 'Test');
  vi.stubEnv('NEXT_PUBLIC_NETWORK_CURRENCY_NAME', 'Test');
  vi.stubEnv('NEXT_PUBLIC_NETWORK_CURRENCY_SYMBOL', 'T');
  vi.stubEnv('NEXT_PUBLIC_NETWORK_RPC_URL', 'https://rpc.example');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([ 'true', undefined ])('keeps editor scripts and fonts local with injected wallet %s', async(injected) => {
  vi.stubEnv('NEXT_PUBLIC_INJECTED_WALLET', injected);
  const { 'default': policy } = await import('./generateCspPolicy');
  const { 'default': feature } = await import('configs/app/features/blockchainInteraction');
  expect(feature.isEnabled).toBe(Boolean(injected));
  for (const value of [ policy(), policy(true) ]) {
    expect(value).not.toMatch(/jsdelivr|googleapis|gstatic|cloudflareinsights|coinzilla|adbutler|slise|specify\.sh|walletconnect|dynamicauth|web3modal/);
    expect(value).not.toMatch(/(?:script|worker)-src[^;]*blob:/);
  }
});

it('keeps the configured wallet relay policy', async() => {
  vi.stubEnv('NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID', 'test');
  const { 'default': policy } = await import('./generateCspPolicy');
  expect(policy()).toContain('wss://relay.walletconnect.org');
  expect(policy()).not.toContain('dm-sans');
  expect(policy(true)).not.toContain('walletconnect');
});

it('keeps the configured account wallet fonts', async() => {
  vi.stubEnv('NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED', 'true');
  vi.stubEnv('NEXT_PUBLIC_ACCOUNT_AUTH_PROVIDER', 'dynamic');
  vi.stubEnv('NEXT_PUBLIC_ACCOUNT_DYNAMIC_ENVIRONMENT_ID', 'test');
  const { 'default': policy } = await import('./generateCspPolicy');
  expect(policy().match(/dm-sans-latin/g)).toHaveLength(12);
  expect(policy()).toContain('https://app.dynamic.xyz');
  expect(policy(true)).not.toContain('dm-sans');
});

it('retains the stylesheet and font sources for a configured font', async() => {
  vi.stubEnv('NEXT_PUBLIC_FONT_FAMILY_BODY', '{"name":"Test","url":"https://fonts.googleapis.com/css2?family=Test"}');
  const { 'default': policy } = await import('./generateCspPolicy');
  expect(policy()).toMatch(/style-src[^;]*fonts\.googleapis\.com/);
  expect(policy()).toMatch(/font-src[^;]*fonts\.gstatic\.com/);
});
