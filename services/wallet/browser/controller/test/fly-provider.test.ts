import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { FlyProvider } from '../src/providers/fly.js';
import { agentHeaders } from '../src/sessions.js';
import { readConfig } from '../src/config.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });
async function setup(warmPool = 0, failRegion?: string) {
  const calls: { method: string; path: string; body: any }[] = [];
  let next = 0;
  const tokens = new Map<string, string>();
  const server = createServer(async (request, response) => {
    expect(request.headers.authorization).toBe('Bearer test-api-token');
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    calls.push({ method: request.method!, path: request.url!, body });
    response.setHeader('content-type', 'application/json');
    if (request.method === 'POST' && request.url === '/v1/apps/test-browser/machines') {
      if (body.region === failRegion) { response.writeHead(503).end('{}'); return; }
      const id = `machine-${++next}`;
      tokens.set(id, body.config.env.AGENT_TOKEN);
      response.writeHead(201).end(JSON.stringify({ id, region: body.region, state: 'stopped' }));
    } else response.end('{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const starts: any[] = [];
  const provider = new FlyProvider({ token: 'test-api-token', app: 'test-browser', image: 'browser:test', regions: ['ams', 'iad'], warmPool,
    apiUrl: `http://127.0.0.1:${port}/v1`,
    fetch: async (url, init) => {
      if (String(url).includes('.internal:3103')) {
        const target = new URL(String(url));
        const token = tokens.get(target.hostname.split('.')[0]!);
        expect(typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)).toBe(true);
        expect(new Headers(init?.headers).get('authorization') === `Bearer ${token}`).toBe(true);
        expect(init?.redirect).toBe('error');
        expect(['/healthz', '/start']).toContain(target.pathname);
        if (target.pathname === '/start') starts.push({ url: target.href, input: JSON.parse(String(init?.body)) });
        return new Response('{}');
      }
      return fetch(url, init);
    },
  });
  cleanup.push(() => provider.close());
  return { provider, calls, starts };
}
const input = { session_id: 'session-one', url: 'https://fixture.test/', viewport: { width: 800, height: 600, dpr: 1 }, touch: false };

describe('Fly Machines provider', () => {
  it('creates stopped isolated machines, starts privately, stops and forcibly destroys', async () => {
    const { provider, calls, starts } = await setup();
    await provider.initialize();
    expect(calls).toHaveLength(0);
    const machine = await provider.create(input);
    expect(machine.api_url).toBe('http://machine-1.vm.test-browser.internal:3103');
    expect(machine.stream_url).toBe('ws://machine-1.vm.test-browser.internal:3103/stream');
    await provider.start(machine);
    await provider.stop(machine);
    await provider.destroy(machine);
    expect(calls.map(call => `${call.method} ${call.path}`)).toEqual([
      'POST /v1/apps/test-browser/machines', 'POST /v1/apps/test-browser/machines/machine-1/start',
      'GET /v1/apps/test-browser/machines/machine-1/wait?state=started&timeout=30',
      'POST /v1/apps/test-browser/machines/machine-1/stop', 'DELETE /v1/apps/test-browser/machines/machine-1?force=true',
    ]);
    expect(calls[0].body).toMatchObject({ region: 'ams', skip_launch: true, config: { services: [], mounts: [], restart: { policy: 'no' } } });
    expect(Object.keys(calls[0].body.config.env).sort()).toEqual(['AGENT_TOKEN', 'HOST', 'PORT']);
    expect(calls[0].body.config.env).toMatchObject({ PORT: '3103', HOST: '::' });
    expect(/^[a-f0-9]{64}$/.test(calls[0].body.config.env.AGENT_TOKEN)).toBe(true);
    expect(agentHeaders(machine).authorization === `Bearer ${calls[0].body.config.env.AGENT_TOKEN}`).toBe(true);
    expect(starts).toEqual([{ url: `${machine.api_url}/start`, input: { url: input.url, viewport: input.viewport, touch: input.touch } }]);
    expect(JSON.stringify(machine)).not.toContain(calls[0].body.config.env.AGENT_TOKEN);
    expect(JSON.stringify(calls)).not.toContain('test-api-token');
  });
  it('tries the nearest configured region first and falls back on refusal', async () => {
    const { provider, calls } = await setup(0, 'iad');
    const machine = await provider.create({ ...input, region: 'iad' });
    expect(calls.filter(call => call.body?.region).map(call => call.body.region)).toEqual(['iad', 'ams']);
    expect(machine.region).toBe('ams');
  });
  it('replenishes a stopped warm pool without ever recycling a used profile', async () => {
    const { provider, calls } = await setup(2);
    await provider.initialize();
    expect(calls.filter(call => call.body?.skip_launch)).toHaveLength(2);
    expect(calls.filter(call => call.path.includes('/wait?state=stopped'))).toHaveLength(2);
    expect(calls.filter(call => call.path.endsWith('/stop'))).toHaveLength(2);
    const machine = await provider.create(input);
    expect(machine.id).toBe('machine-1');
    await provider.initialize();
    expect(calls.filter(call => call.body?.skip_launch)).toHaveLength(3);
    const tokens = calls.filter(call => call.body?.skip_launch).map(call => call.body.config.env.AGENT_TOKEN);
    expect(new Set(tokens).size).toBe(3);
    await provider.start(machine);
    await provider.destroy(machine);
    const second = await provider.create({ ...input, session_id: 'second' });
    expect(second.id).not.toBe(machine.id);
  });
  it('reads the app name used by private machine addresses without adding agent secrets to settings', () => {
    const config = readConfig({ FLY_APP_NAME: 'session-app' });
    expect(config.flyApp).toBe('session-app');
    expect(config).not.toHaveProperty('agentToken');
  });
});
