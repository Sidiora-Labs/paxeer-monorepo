import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readlink, rm, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { agentHeaders } from '../src/sessions.js';
import { chromium } from 'playwright-core';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { LocalProvider } from '../src/providers/local.js';
import { createBrowserController } from '../src/server.js';
import { readConfig } from '../src/config.js';

// Chromium events share the test deadline, including cancellation and cleanup.
async function waitForStream<T>(socket: WebSocket, signal: AbortSignal, read: () => T | undefined): Promise<T> {
  signal.throwIfAborted();
  const current = read();
  if (current !== undefined) return current;
  if (socket.readyState !== WebSocket.OPEN) throw new Error('Browser stream is not open.');
  return new Promise<T>((resolve, reject) => {
    function cleanup() {
      socket.off('message', check);
      socket.off('close', closed);
      socket.off('error', failed);
      signal.removeEventListener('abort', aborted);
    }
    function check() {
      const value = read();
      if (value !== undefined) { cleanup(); resolve(value); }
    }
    function failed(error: Error) { cleanup(); reject(error); }
    function closed() { failed(new Error('Browser stream closed before the expected event.')); }
    function aborted() { failed(new Error('Browser stream did not deliver the expected event before the test deadline.')); }
    socket.on('message', check);
    socket.once('close', closed);
    socket.once('error', failed);
    signal.addEventListener('abort', aborted, { once: true });
  });
}

// Page resolution and responses are injected into the browser service.
async function runAgent() {
  assert.ok(tmpdir() === dirname(process.env.BROWSER_PROFILE_DIR!),
    'Process temporary files must stay in the session directory.');
  await mkdir(join(tmpdir(), 'runtime-check'));
  const { createBrowserAgent } = await import(new URL('../../agent/src/index.ts', import.meta.url).href) as typeof import('../../agent/src/index.js');
  const uri = `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`;
  const server = createBrowserAgent({
    agentToken: process.env.AGENT_TOKEN ?? '',
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    profileRoot: process.env.BROWSER_PROFILE_DIR,
    lookup: async (name: string) => name === 'fixture.test' ? [{ address: '93.184.216.34', family: 4 }] : [],
    intercept: async (request: { url: string }) => {
      if (new URL(request.url).origin !== 'https://fixture.test') throw new Error('Unexpected page request.');
      return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(
        `<!doctype html><title>Loading fixture</title><body style="margin:0">
        <a id="connect" href="${uri}" style="display:block;width:200px;height:80px">Connect wallet</a>
        <script>
        if (location.pathname === '/') {
          if (document.cookie || localStorage.length) throw new Error('Profile is not empty.');
          document.cookie = 'fixture=present'; localStorage.setItem('fixture', 'present');
        } else if (document.cookie !== 'fixture=present' || localStorage.getItem('fixture') !== 'present') {
          throw new Error('Tabs must share the session profile.');
        }
        document.querySelector('#connect').addEventListener('click', () => { document.title = 'Clicked'; });
        document.title = 'Fixture';
        </script></body>`), };
    },
  });
  process.once('SIGTERM', () => { void server.shutdown(); });
  server.listen(Number(process.env.PORT), '127.0.0.1');
  await once(server, 'listening');
}

if (process.argv.includes('--real-agent')) {
  await runAgent();
} else {
  const { describe, it, expect } = await import('vitest');
  describe('controller with a local Chromium session', () => {
    it('opens a fixture from a long profile path, streams image frames, clicks, forwards a pairing, burns tickets and destroys the profile', async ({ signal }) => {
      const keys = await generateKeyPair('ES256');
      const jwk = { ...await exportJWK(keys.publicKey), alg: 'ES256', kid: 'test' };
      const pairings: any[] = [];
      const broker = createServer(async (request, response) => {
        response.setHeader('content-type', 'application/json');
        if (request.url === '/.well-known/jwks.json') { response.end(JSON.stringify({ keys: [jwk] })); return; }
        if (request.url !== '/internal/v1/pairings' || request.headers.authorization !== 'Bearer test-internal') { response.writeHead(401).end('{}'); return; }
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        pairings.push(JSON.parse(Buffer.concat(chunks).toString()));
        response.end('{"pairing_id":"accepted"}');
      });
      await new Promise<void>(resolve => broker.listen(0, '127.0.0.1', resolve));
      const temporaryRoot = fileURLToPath(new URL('../../../../../node_modules/', import.meta.url));
      await mkdir(temporaryRoot, { recursive: true });
      const directory = await mkdtemp(join(temporaryRoot, 'browser-'));
      // Profile paths may be longer than the limit for runtime socket paths.
      const root = join(directory, 'profiles-'.repeat(16));
      await mkdir(root);
      expect(Buffer.byteLength(root)).toBeGreaterThan(108);
      let executable: string | undefined;
      for (const candidate of [process.env.CHROMIUM_EXECUTABLE_PATH, chromium.executablePath(), '/opt/ms-playwright/chromium-1243/chrome-linux64/chrome', '/opt/ms-playwright/chromium-1234/chrome-linux64/chrome']) {
        if (candidate && await access(candidate).then(() => true, () => false)) { executable = candidate; break; }
      }
      expect(executable, 'Chromium executable is required.').toBeTruthy();
      const provider = new LocalProvider({ root, entry: fileURLToPath(import.meta.url), args: ['--real-agent'], chromiumExecutable: executable });
      const config = { ...readConfig({}), connectUrl: `http://127.0.0.1:${(broker.address() as { port: number }).port}`,
        internalToken: 'test-internal', publicUrl: 'http://127.0.0.1' };
      const controller = createBrowserController({ provider, config, lookup: async () => [{ address: '93.184.216.34', family: 4 }] });
      let socket: WebSocket | undefined;
      try {
        const address = await controller.app.listen({ host: '127.0.0.1', port: 0 });
        config.publicUrl = address;
        const owner = `0x${'ab'.repeat(20)}`;
        const token = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: 'test' }).setSubject(owner)
          .setIssuer('https://link.paxportwallet.com').setAudience('paxeer-wallet').setIssuedAt().setExpirationTime('1h').sign(keys.privateKey);
        const created = await fetch(`${address}/v1/browser/sessions`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ url: 'https://fixture.test/', viewport: { width: 800, height: 600, dpr: 1 }, touch: false }) });
        expect(created.status).toBe(200);
        const session = await created.json() as any;
        const directories = await readdir(root);
        expect(directories).toHaveLength(1);
        const sessionDirectory = join(root, directories[0]!);
        expect(await readdir(sessionDirectory)).toContain('runtime-check');
        if (process.platform === 'linux') {
          const profiles = await readdir(join(sessionDirectory, 'profile'));
          expect(profiles).toHaveLength(1);
          const socketPath = await readlink(join(sessionDirectory, 'profile', profiles[0]!, 'SingletonSocket'));
          expect(Buffer.byteLength(socketPath)).toBeLessThan(108);
        }
        const machine = controller.sessions.entries.get(session.session_id)!.machine!;
        expect((await fetch(new URL('/healthz', machine.api_url))).status).toBe(401);
        expect((await fetch(new URL('/healthz', machine.api_url), { headers: { authorization: 'Bearer invalid' } })).status).toBe(401);
        expect((await fetch(new URL('/healthz', machine.api_url), { headers: agentHeaders(machine) })).status).toBe(200);
        for (const headers of [{}, { authorization: 'Bearer invalid' }]) {
          const unauthorized = new WebSocket(machine.stream_url, { headers });
          const rejected = new Promise<number>(resolve => {
            unauthorized.on('unexpected-response', (_request, response) => { response.resume(); unauthorized.terminate(); resolve(response.statusCode!); });
            unauthorized.on('error', () => {});
          });
          expect(await rejected).toBe(401);
        }
        socket = new WebSocket(session.stream_url, { origin: 'https://paxportwallet.com' });
        const frames: Buffer[] = [];
        const messages: any[] = [];
        socket.on('message', (data, binary) => {
          if (binary) { frames.push(data as Buffer); socket!.send(JSON.stringify({ type: 'ack', sequence: (data as Buffer).readUInt32BE(1) })); }
          else messages.push(JSON.parse(data.toString()));
        });
        await once(socket, 'open');
        await waitForStream(socket, signal, () => frames[0]);
        expect(frames.length).toBeGreaterThan(0);
        expect(frames[0]![0]).toBe(1);
        expect(frames[0]!.readUInt32BE(1)).toBeGreaterThan(0);
        const image = frames[0]!.subarray(5);
        expect(image.length).toBeGreaterThan(100);
        const jpeg = image[0] === 0xff && image[1] === 0xd8;
        const webp = image.subarray(0, 4).toString() === 'RIFF' && image.subarray(8, 12).toString() === 'WEBP';
        expect(jpeg || webp).toBe(true);
        if (webp) expect(image.readUInt32LE(4) + 8).toBe(image.length);
        const firstState = await waitForStream(socket, signal, () => messages.find(message => message.type === 'state' && message.title === 'Fixture'));
        expect(firstState).toMatchObject({ origin: 'https://fixture.test', secure: true });
        const replay = new WebSocket(session.stream_url, { origin: 'https://paxportwallet.com' });
        const refused = new Promise<number>(resolve => {
          replay.on('unexpected-response', (_request, response) => { response.resume(); replay.terminate(); resolve(response.statusCode!); });
          replay.on('error', () => {});
        });
        expect(await refused).toBe(401);
        const firstTab = firstState.active_tab;
        const framesBeforeTab = frames.length;
        socket.send(JSON.stringify({ type: 'tab', action: 'new', url: 'https://fixture.test/next' }));
        const blankTab = await waitForStream(socket, signal, () => messages.find(message => message.type === 'state' && message.url === 'about:blank'));
        expect(blankTab).toMatchObject({ origin: '', secure: false });
        const nextTab = await waitForStream(socket, signal, () => messages.find(message => message.type === 'state' && message.url === 'https://fixture.test/next' && message.title === 'Fixture'));
        expect(nextTab).toMatchObject({ origin: 'https://fixture.test', secure: true, tabs: expect.arrayContaining([
          { id: firstTab, origin: 'https://fixture.test', title: 'Fixture' },
        ]) });
        expect(nextTab.tabs).toHaveLength(2);
        expect(nextTab.active_tab).not.toBe(firstTab);
        await waitForStream(socket, signal, () => frames[framesBeforeTab]);
        expect(frames.length).toBeGreaterThan(framesBeforeTab);
        expect(messages.filter(message => message.type === 'closed')).toEqual([]);
        expect(pairings).toEqual([]);
        socket.send(JSON.stringify({ type: 'pointer', action: 'down', x: 40, y: 30 }));
        socket.send(JSON.stringify({ type: 'pointer', action: 'up', x: 40, y: 30 }));
        await waitForStream(socket, signal, () => messages.find(message => message.type === 'state' && message.title === 'Clicked'));
        expect(messages.some(message => message.type === 'state' && message.title === 'Clicked')).toBe(true);
        const pairingMessage = await waitForStream(socket, signal, () => messages.find(message => message.type === 'pairing'));
        expect(pairings.length).toBe(1);
        expect(pairings[0]).toMatchObject({ owner, browser_session: session.session_id, origin: 'https://fixture.test' });
        expect(pairings[0].uri).toMatch(/^wc:/);
        expect(JSON.stringify(session)).not.toContain(agentHeaders(machine).authorization.slice(7));
        expect(JSON.stringify(messages)).not.toContain(pairings[0].uri);
        expect(pairingMessage).toEqual({ type: 'pairing', origin: 'https://fixture.test' });
        const deleted = await fetch(`${address}/v1/browser/sessions/${session.session_id}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
        expect(deleted.status).toBe(204);
        expect(await readdir(root)).toEqual([]);
        expect(controller.sessions.entries.size).toBe(0);
      } finally {
        socket?.terminate();
        await controller.app.close();
        await new Promise<void>(resolve => broker.close(() => resolve()));
        await rm(directory, { recursive: true, force: true });
      }
    });
  });
}
