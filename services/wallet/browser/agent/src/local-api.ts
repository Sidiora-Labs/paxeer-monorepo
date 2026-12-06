import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { BrowserSession, SessionClosedError, refusal, type SessionOptions, type StartInput } from './session.js';
import { record, text, viewport } from './input.js';

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) throw new TypeError('Request too large.');
    chunks.push(chunk);
  }
  return record(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

export interface LocalApiOptions extends SessionOptions {
  agentToken: string;
}

export function createLocalApi({ agentToken, ...options }: LocalApiOptions) {
  if (typeof agentToken !== 'string' || !/^[a-fA-F0-9]{64}$/.test(agentToken)) {
    throw new TypeError('AGENT_TOKEN must be a 32-byte hex value.');
  }
  const expected = createHash('sha256').update(`Bearer ${agentToken}`).digest();
  function authorized(request: IncomingMessage): boolean {
    const received = createHash('sha256').update(request.headers.authorization ?? '').digest();
    return timingSafeEqual(expected, received);
  }
  let session: BrowserSession | undefined;
  let starting = false;
  let stopping = false;
  let startFinished: Promise<void> | undefined;
  let startRequest: IncomingMessage | undefined;
  let shutdownPromise: Promise<void> | undefined;
  let used = false;
  let stream: WebSocket | undefined;
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16_384, perMessageDeflate: false });
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    response.setHeader('cache-control', 'no-store');
    const reply = (status: number, value?: unknown) => response.writeHead(status).end(value === undefined ? undefined : JSON.stringify(value));
    void (async () => {
      if (!authorized(request)) { reply(401, { error: 'unauthorized' }); return; }
      if (request.method === 'GET' && request.url === '/healthz') { reply(200, { status: 'ok' }); return; }
      if (request.method === 'GET' && request.url === '/readyz') { reply(used || stopping ? 409 : 200, { available: !used && !stopping }); return; }
      if (request.method === 'POST' && request.url === '/stop') { await stop(); reply(204); return; }
      if (request.method === 'POST' && request.url === '/start') {
        if (starting || used || stopping) { reply(409, { error: 'session_limit' }); return; }
        starting = true;
        let finish!: () => void;
        startFinished = new Promise<void>((resolve) => { finish = resolve; });
        startRequest = request;
        try {
          const value = await body(request);
          if (stopping) throw new SessionClosedError();
          if (Object.keys(value).some((key) => !['url', 'viewport', 'touch', 'session_id'].includes(key))) throw new TypeError('Invalid start body.');
          if (typeof value.touch !== 'boolean') throw new TypeError('Invalid touch setting.');
          const input: StartInput = { url: text(value.url), viewport: viewport(record(value.viewport)), touch: value.touch };
          if (value.session_id !== undefined) input.session_id = text(value.session_id, 200);
          const next = new BrowserSession(options);
          session = next;
          await next.start(input);
          if (stopping || next.isClosed) throw new SessionClosedError();
          used = true;
          const state = await next.state();
          if (stopping || next.isClosed) throw new SessionClosedError();
          reply(201, { state, expires_at: next.expiresAt.toISOString() });
        } finally { starting = false; startRequest = undefined; finish(); }
        return;
      }
      if (!session) { reply(404, { error: 'no_session' }); return; }
      if (request.method === 'GET' && request.url === '/state') reply(200, await session.state());
      else if (request.method === 'GET' && request.url === '/pairings') reply(200, { pairings: session.pairings.drain() });
      else reply(404, { error: 'not_found' });
    })().catch((error: unknown) => {
      const refused = refusal(error, '');
      if (error instanceof SessionClosedError || stopping) reply(409, { error: 'session_closed' });
      else if (refused) reply(422, { error: 'address_refused', reason: refused.reason });
      else reply(error instanceof TypeError || error instanceof SyntaxError ? 400 : 500, { error: error instanceof TypeError || error instanceof SyntaxError ? 'invalid_body' : 'browser_unavailable' });
    });
  });

  server.on('upgrade', (request, socket, head) => {
    if (!authorized(request)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    if (request.url !== '/stream' || !session || starting || stopping || session.isClosed || stream) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      const current = session!;
      stream = client;
      const send = (message: unknown) => {
        if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(message));
      };
      const closed = () => client.close(1000, 'Session closed.');
      current.on('message', send);
      current.once('closed', closed);
      current.screencast.connect((frame) => {
        if (client.readyState === WebSocket.OPEN) client.send(frame, { binary: true });
      });
      void current.state().then(send);
      let queue = Promise.resolve();
      client.on('message', (bytes, binary) => {
        queue = queue.then(async () => {
          let input: Record<string, unknown> | undefined;
          try {
            if (binary) throw new TypeError('Input must be JSON.');
            input = record(JSON.parse(bytes.toString()));
            await current.inputMessage(input);
          } catch (error) {
            const refused = refusal(error, typeof input?.url === 'string' ? input.url : '');
            if (refused) send(refused);
            else if (error instanceof TypeError || error instanceof SyntaxError) client.close(1008, 'Invalid input.');
            else await current.close('fatal_error');
          }
        });
      });
      client.on('error', () => client.close());
      client.once('close', () => {
        current.off('message', send);
        current.off('closed', closed);
        current.screencast.disconnect();
        if (stream === client) stream = undefined;
      });
    });
  });
  async function stop() {
    stopping = true;
    used = true;
    if (starting && !session) startRequest?.destroy();
    await session?.close();
    await startFinished;
    await session?.close();
  }
  function shutdown(): Promise<void> {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      await stop();
      for (const client of sockets.clients) client.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    })();
    return shutdownPromise;
  }
  server.once('close', () => { void stop(); sockets.close(); });
  const service = Object.assign(server, { shutdown });
  return {
    server: service,
    get session() { return session; },
    close: shutdown,
    shutdown,
  };
}
