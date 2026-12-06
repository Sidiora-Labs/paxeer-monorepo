import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildContentSecurityPolicy, connectOrigins } from '@/lib/security/csp';
import {
  configuredBase,
  networkOnlyBases,
  processPwaNetworkEnv,
  pwaNetworkEnv,
  PWA_NETWORK_ENV,
  PwaConfigError,
  type PwaNetworkEnv,
} from './config';

const CONNECT = 'https://connect.example.test';
const BROWSER = 'https://browser.example.test:8443';
const STREAM = 'wss://browser.example.test:8443';
const SETTINGS = [PWA_NETWORK_ENV.connect, PWA_NETWORK_ENV.browser] as const;

function sources(env: PwaNetworkEnv): string[] {
  return buildContentSecurityPolicy('test-nonce', env)
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('connect-src '))!
    .split(' ')
    .slice(1);
}

afterEach(() => vi.unstubAllEnvs());

describe('connection and browser origins', () => {
  it('adds only the broker HTTP origin and browser HTTP and stream origins', () => {
    const env = {
      NEXT_PUBLIC_PAXEER_CONNECT_API: CONNECT,
      NEXT_PUBLIC_PAXEER_BROWSER_API: BROWSER,
    };
    expect(sources(env)).toEqual(["'self'", 'data:', 'blob:', CONNECT, BROWSER, STREAM]);
    expect(networkOnlyBases(env)).toEqual([BROWSER, CONNECT]);
    expect(pwaNetworkEnv(env)).toMatchObject(env);
  });

  it('omits unset features and never substitutes a service origin', () => {
    for (const empty of [undefined, '', '  ']) {
      const env = {
        NEXT_PUBLIC_PAXEER_CONNECT_API: empty,
        NEXT_PUBLIC_PAXEER_BROWSER_API: empty,
      };
      expect(sources(env)).toEqual(["'self'", 'data:', 'blob:']);
      expect(connectOrigins(env)).toEqual([]);
      for (const setting of SETTINGS) expect(configuredBase(setting, env)).toBeNull();
    }
    expect(sources({ NEXT_PUBLIC_PAXEER_CONNECT_API: CONNECT })).toEqual([
      "'self'",
      'data:',
      'blob:',
      CONNECT,
    ]);
    expect(sources({ NEXT_PUBLIC_PAXEER_BROWSER_API: BROWSER })).toEqual([
      "'self'",
      'data:',
      'blob:',
      BROWSER,
      STREAM,
    ]);
  });

  it('reads the public build settings and normalizes a trailing slash', () => {
    vi.stubEnv(PWA_NETWORK_ENV.connect, CONNECT + '/');
    vi.stubEnv(PWA_NETWORK_ENV.browser, BROWSER + '/');
    expect(processPwaNetworkEnv()).toMatchObject({
      NEXT_PUBLIC_PAXEER_CONNECT_API: CONNECT + '/',
      NEXT_PUBLIC_PAXEER_BROWSER_API: BROWSER + '/',
    });
    expect(configuredBase(PWA_NETWORK_ENV.connect)).toBe(CONNECT);
    expect(configuredBase(PWA_NETWORK_ENV.browser)).toBe(BROWSER);
  });

  it('uses the matching websocket scheme for a local HTTP browser', () => {
    expect(sources({ NEXT_PUBLIC_PAXEER_BROWSER_API: 'http://127.0.0.1:3096' })).toEqual([
      "'self'",
      'data:',
      'blob:',
      'http://127.0.0.1:3096',
      'ws://127.0.0.1:3096',
    ]);
  });

  it('refuses non-origins and credentials without echoing their contents', () => {
    for (const setting of SETTINGS) {
      for (const value of [
        'not a URL',
        'wss://browser.example.test',
        '/wallet/api/connect',
        CONNECT + '/v1',
        CONNECT + '/v1/..',
        CONNECT + '?',
        CONNECT + '#',
        CONNECT + '?key=private-value',
        CONNECT + '#private-value',
        'https://private-value@connect.example.test',
      ]) {
        const env = { [setting]: value };
        expect(() => configuredBase(setting, env)).toThrow(PwaConfigError);
        expect(() => sources(env)).toThrow(PwaConfigError);
        try {
          configuredBase(setting, env);
        } catch (error) {
          expect((error as Error).message).not.toContain('private-value');
        }
      }
    }
  });
});
