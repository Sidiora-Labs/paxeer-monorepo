import { afterEach, expect, test, vi } from 'vitest';
import { POST } from './route';

const origin = 'https://example.test';
const report = {
  route: '/profile/0x' + '1'.repeat(40) + '?foo=private',
  commit: 'a'.repeat(40),
  name: 'TypeError',
  message: 'failed 0x' + '2'.repeat(40) + ' Authorization: Bearer private',
  frames: Array.from({ length: 5 }, (_, i) => 'at fn (https://example.test/static/' + i + '.js:5:2?private)'),
  width: 390, signedIn: true, boundary: 'top-bar', cookie: 'private',
};
const send = (body = JSON.stringify(report), peer = '127.0.0.1', from = origin) =>
  POST(new Request(origin + '/api/client-crash', {
    method: 'POST', body, headers: { origin: from, 'x-forwarded-for': peer },
  }));

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

test('logs a single projected line, discarding arbitrary client fields and dynamic route values', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await send()).status).toBe(204);
  expect(log).toHaveBeenCalledTimes(1);
  expect(log.mock.calls[0]).toHaveLength(1);
  const line = log.mock.calls[0][0];
  expect(line).not.toMatch(/private|0x|Bearer|cookie|\?|\n/);
  expect(JSON.parse(line)).toEqual({
    event: 'client-crash', route: '/profile', commit: report.commit,
    name: 'TypeError', message: 'failed [redacted] [redacted]',
    frames: ['0.js:5:2', '1.js:5:2', '2.js:5:2', '3.js:5:2'],
    width: 390, signedIn: true, boundary: 'top-bar',
  });
});

test('checks origin, stream bytes and types before logging', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await send('{}', '127.0.0.2', 'https://other.test')).status).toBe(403);
  expect((await send('{}'.padEnd(4096))).status).toBe(400);
  expect((await send('é'.repeat(2049))).status).toBe(413);
  expect((await send(JSON.stringify({ ...report, signedIn: 'true' }))).status).toBe(400);
  expect(log).not.toHaveBeenCalled();
});

test('rate limits each proxy-appended address, even when the prefix changes', async () => {
  vi.useFakeTimers();
  for (let i = 0; i < 20; i++) expect((await send('{}', i + ', ::1')).status).toBe(400);
  expect((await send('{}', '::1')).status).toBe(429);
  expect((await send('{}', '::2')).status).toBe(400);
  vi.advanceTimersByTime(60_001);
  expect((await send('{}', '::1')).status).toBe(400);
});
