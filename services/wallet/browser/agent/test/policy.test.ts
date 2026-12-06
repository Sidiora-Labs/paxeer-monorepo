import { describe, expect, it } from 'vitest';
import { Policy, PolicyError } from '../src/policy.js';
import { isPublicAddress, Resolver, ResolutionError } from '../src/resolver.js';

describe('destination policy', () => {
  it.each(['0.0.0.0', '10.4.5.6', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.168.0.1', '100.100.100.200', '100.64.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '192.0.2.1', '198.51.100.1', '203.0.113.1', '::', '::1', 'fc00::1', 'fd00::1', 'fe80::1',
    'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', '2001:db8::1', '2002:7f00:1::',
    '2001::1', '2001:10::1', '3fff::1', '168.63.129.16', 'invalid'])('rejects non-public address %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
  it.each(['8.8.8.8', '93.184.216.34', '1.1.1.1', '2001:4860:4860::8888', '2606:4700:4700::1111'])('accepts public address %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
  it.each(['http://example.test', 'file:///etc/passwd', 'data:text/html,test', 'javascript:void(0)',
    'about:blank', 'chrome://settings', 'https://user:pass@example.test', 'not a URL'])('requires HTTPS without credentials: %s', async (url) => {
    await expect(new Policy().check(url)).rejects.toBeInstanceOf(PolicyError);
  });
  it('refuses private defaults without relying on DNS doubles', async () => {
    const policy = new Policy();
    for (const url of ['https://127.0.0.1', 'https://[::1]', 'https://localhost', 'https://metadata.google.internal', 'https://2130706433']) {
      await expect(policy.check(url)).rejects.toMatchObject({ reason: 'private_address' });
    }
  });
  it('checks every answer and refuses mixed public/private DNS', async () => {
    const resolver = new Resolver(async () => [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.2', family: 4 }]);
    await expect(resolver.resolve('mixed.test')).rejects.toMatchObject({ reason: 'private_address' });
  });
  it('maps absent and failed lookups to unresolvable', async () => {
    for (const lookup of [async () => [], async () => { throw new Error('DNS unavailable'); }]) {
      await expect(new Resolver(lookup).resolve('missing.test')).rejects.toMatchObject({ reason: 'unresolvable' });
    }
  });
  it('resolves again on each request and refuses a changed answer', async () => {
    let calls = 0;
    const resolver = new Resolver(async () => [{ address: ++calls === 1 ? '8.8.8.8' : '10.0.0.1', family: 4 }]);
    await expect(resolver.resolve('changing.test')).resolves.toHaveLength(1);
    await expect(resolver.resolve('changing.test')).rejects.toBeInstanceOf(ResolutionError);
  });
  it('runs fixture interception only after destination checks', async () => {
    let intercepted = false;
    await expect(new Policy().fetch({ url: 'https://127.0.0.1/', method: 'GET', headers: {} }, async () => {
      intercepted = true;
      return { status: 200, headers: {}, body: Buffer.from('unsafe') };
    })).rejects.toBeInstanceOf(ResolutionError);
    expect(intercepted).toBe(false);
  });
});
