// @vitest-environment jsdom

import { expect, it, vi } from 'vitest';

const defaults = { ...window.__envs, NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false' };

async function configure(settings: Record<string, string>) {
  vi.resetModules();
  window.__envs = { ...defaults, ...settings };
  return (await import('./blockchainInteraction')).default;
}

it.each([ undefined, '', 'false', 'unknown', 'TRUE' ])('leaves interaction disabled for %s', async(value) => {
  const feature = await configure(value === undefined ? {} : { NEXT_PUBLIC_INJECTED_WALLET: value });
  expect(feature.isEnabled).toBe(false);
});

it('enables browser wallets without accounts or additional content sources', async() => {
  const feature = await configure({ NEXT_PUBLIC_INJECTED_WALLET: 'true' });
  expect(feature).toMatchObject({ isEnabled: true, connectorType: 'injected' });
  expect((await import('nextjs/csp/policies/blockchainInteraction')).blockchainInteraction()).toEqual({});
  expect((await import('./account')).default.isEnabled).toBe(false);
  expect((await import('./rewards')).default.isEnabled).toBe(false);
});

it('requires valid network settings', async() => {
  expect((await configure({ NEXT_PUBLIC_INJECTED_WALLET: 'true', NEXT_PUBLIC_NETWORK_RPC_URL: '' })).isEnabled).toBe(false);
});

it('keeps existing provider precedence', async() => {
  const both = { NEXT_PUBLIC_INJECTED_WALLET: 'true', NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID: 'configured' };
  expect(await configure(both)).toMatchObject({ connectorType: 'reown' });
  expect(await configure({
    ...both,
    NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'true',
    NEXT_PUBLIC_ACCOUNT_AUTH_PROVIDER: 'dynamic',
    NEXT_PUBLIC_ACCOUNT_DYNAMIC_ENVIRONMENT_ID: 'configured',
  })).toMatchObject({ connectorType: 'dynamic' });
});

it('keeps external tracking and dapp integrations off even when configured', async() => {
  await configure({
    NEXT_PUBLIC_INJECTED_WALLET: 'true',
    NEXT_PUBLIC_MIXPANEL_PROJECT_TOKEN: 'configured',
    NEXT_PUBLIC_ROLLBAR_CLIENT_TOKEN: 'configured',
    NEXT_PUBLIC_GOOGLE_ANALYTICS_PROPERTY_ID: 'configured',
    NEXT_PUBLIC_MARKETPLACE_ENABLED: 'true',
    NEXT_PUBLIC_MARKETPLACE_CONFIG_URL: '[]',
    NEXT_PUBLIC_MARKETPLACE_SUBMIT_FORM: '/submit',
    NEXT_PUBLIC_MARKETPLACE_ESSENTIAL_DAPPS_CONFIG: '{"swap":{}}',
  });
  expect((await import('./mixpanel')).default.isEnabled).toBe(false);
  expect((await import('./rollbar')).default.isEnabled).toBe(false);
  expect((await import('./googleAnalytics')).default.isEnabled).toBe(false);
  expect((await import('./marketplace')).default).toMatchObject({ isEnabled: true, essentialDapps: undefined });
  expect((await import('./addressVerification')).default.isEnabled).toBe(false);
  expect((await import('./blockchainInteraction')).supportsWalletServices).toBe(false);
});
