import { describe, expect, it } from 'vitest';
import { SessionCaps, IDLE_MS, MAX_SESSION_MS, validateStartAddress } from '../src/caps.js';
import { readConfig } from '../src/config.js';
import { Tickets, TICKET_MS } from '../src/tickets.js';

describe('browser limits', () => {
  it('reserves capacity synchronously and treats address case as identical', () => {
    const caps = new SessionCaps(2);
    caps.reserve('0xAB');
    expect(() => caps.reserve('0xab')).toThrow('limit');
    caps.reserve('second');
    expect(() => caps.reserve('third')).toThrow('limit');
    caps.release('0xab');
    expect(() => caps.reserve('third')).not.toThrow();
  });
  it('enforces ten minutes idle and an absolute hour despite activity', () => {
    let now = 0;
    const caps = new SessionCaps(20, () => now);
    caps.reserve('owner');
    now = IDLE_MS - 1;
    expect(caps.reason('owner')).toBeUndefined();
    now++;
    expect(caps.reason('owner')).toBe('idle_timeout');
    caps.touch('owner');
    expect(caps.reason('owner')).toBeUndefined();
    now = MAX_SESSION_MS;
    caps.touch('owner');
    expect(caps.reason('owner')).toBe('session_expired');
  });
  it('uses single-use, session-bound tickets with an exact sixty-second expiry', () => {
    let now = 0;
    const tickets = new Tickets(() => now);
    const first = tickets.issue('one', 'owner');
    expect(tickets.consume(first, 'two')).toBeUndefined();
    expect(tickets.consume(first, 'one')).toBe('owner');
    expect(tickets.consume(first, 'one')).toBeUndefined();
    const expired = tickets.issue('one', 'owner');
    now = TICKET_MS;
    expect(tickets.consume(expired, 'one')).toBeUndefined();
    const revoked = tickets.issue('one', 'owner');
    tickets.revoke('one');
    expect(tickets.consume(revoked, 'one')).toBeUndefined();
  });
  it('defaults to twenty sessions, no warm machines, and fixed CORS origins', () => {
    expect(readConfig({})).toMatchObject({ maxSessions: 20, warmPool: 0,
      allowedOrigins: ['https://paxportwallet.com', 'https://evoswap.app'] });
    expect(() => readConfig({ BROWSER_MAX_SESSIONS: '0' })).toThrow();
    expect(() => readConfig({ BROWSER_WARM_POOL: '-1' })).toThrow();
    expect(readConfig({ BROWSER_REGIONS: 'iad,ams,sin', FLY_REGION: 'ams' }).regions).toEqual(['ams', 'iad', 'sin']);
  });
  it.each(['https://127.0.0.1', 'https://2130706433', 'https://10.1.1.1', 'https://169.254.169.254',
    'https://[::1]', 'https://[::ffff:127.0.0.1]', 'https://[fc00::1]', 'https://[fe80::1]', 'https://localhost'])('refuses private address %s', async url => {
    await expect(validateStartAddress(url)).rejects.toMatchObject({ reason: 'private_address' });
  });
  it('checks every DNS answer and distinguishes refusal reasons', async () => {
    await expect(validateStartAddress('http://example.test')).rejects.toMatchObject({ reason: 'not_https' });
    await expect(validateStartAddress('https://example.test', async () => [])).rejects.toMatchObject({ reason: 'unresolvable' });
    await expect(validateStartAddress('https://example.test', async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.2', family: 4 }])).rejects.toMatchObject({ reason: 'private_address' });
    await expect(validateStartAddress('https://example.test', async () => [{ address: '93.184.216.34', family: 4 }])).resolves.toBe('https://example.test/');
  });
});
