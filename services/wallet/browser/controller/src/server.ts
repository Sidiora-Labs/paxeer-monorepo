import Fastify from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { z, ZodError } from 'zod';
import { readConfig, type BrowserConfig } from './config.js';
import { createAuthenticator, AuthenticationError } from './auth.js';
import { MAX_SESSION_MS, SessionCaps, validateStartAddress, type AddressLookup } from './caps.js';
import { Tickets } from './tickets.js';
import { Sessions } from './sessions.js';
import { PairingForwarder } from './pairing-forward.js';
import { proxyStream } from './stream-proxy.js';
import { createFlyProvider } from './providers/fly.js';
import { BrowserUnavailableError, createUnavailableSessionMachineProvider, type SessionMachineProvider } from './providers/index.js';

export interface BrowserControllerOptions {
  config?: BrowserConfig;
  provider?: SessionMachineProvider;
  now?: () => number;
  lookup?: AddressLookup;
}
const startBody = z.object({ url: z.string().min(1).max(8192), viewport: z.object({
  width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096), dpr: z.number().min(0.5).max(4),
}).strict(), touch: z.boolean() }).strict();

export function createBrowserController(options: BrowserControllerOptions = {}) {
  const config = options.config ?? readConfig();
  const provider = options.provider ?? (config.flyToken && config.flyApp && config.flyImage ? createFlyProvider(config) : createUnavailableSessionMachineProvider());
  const now = options.now ?? Date.now;
  const authenticate = createAuthenticator(config.connectUrl, { now: () => new Date(now()) });
  const tickets = new Tickets(now);
  const forwarder = new PairingForwarder(config.connectUrl, config.internalToken);
  const sessions = new Sessions(provider, new SessionCaps(config.maxSessions, now), tickets, id => forwarder.forget(id));
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024 });
  app.register(cors, { origin: config.allowedOrigins, credentials: false, methods: ['GET', 'POST', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Last-Event-ID'] });
  app.register(websocket, { options: { maxPayload: 64 * 1024, perMessageDeflate: false } });
  app.decorate('provider', provider);
  app.setErrorHandler((error: Error & { statusCode?: number; code?: string; reason?: string }, _request, reply) => {
    const status = error instanceof ZodError ? 400 : error.statusCode ?? 500;
    const code = error instanceof ZodError || status === 400 ? 'invalid_body' :
      ['unauthorized', 'session_limit', 'address_refused', 'browser_unavailable', 'not_found', 'origin_refused'].includes(error.code ?? '') ? error.code : 'browser_unavailable';
    reply.code(status).send({ error: code, ...(code === 'address_refused' ? { reason: error.reason } : {}) });
  });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    if (request.headers.origin && !config.allowedOrigins.includes(request.headers.origin)) {
      throw Object.assign(new Error('Origin refused.'), { statusCode: 403, code: 'origin_refused' });
    }
  });
  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async (_request, reply) => provider.available && config.internalToken ? { status: 'ok' } : reply.code(503).send({ error: 'browser_unavailable' }));
  app.post('/v1/browser/sessions', async request => {
    const owner = await authenticate(request.headers.authorization);
    if (!config.internalToken) throw new BrowserUnavailableError();
    const body = startBody.parse(request.body);
    const url = await validateStartAddress(body.url, options.lookup);
    const session = await sessions.create(owner, { ...body, url, region: config.regions[0] });
    const ticket = tickets.issue(session.id, owner);
    const stream = new URL(`/v1/browser/sessions/${session.id}/stream`, config.publicUrl);
    stream.protocol = stream.protocol === 'https:' ? 'wss:' : 'ws:';
    stream.searchParams.set('ticket', ticket);
    return { session_id: session.id, ticket, stream_url: stream.href, expires_at: new Date(session.created + MAX_SESSION_MS).toISOString() };
  });
  app.get('/v1/browser/sessions', async request => {
    const owner = await authenticate(request.headers.authorization);
    await sessions.sweep();
    return { sessions: sessions.list(owner) };
  });
  app.delete<{ Params: { id: string } }>('/v1/browser/sessions/:id', async (request, reply) => {
    const owner = await authenticate(request.headers.authorization);
    if (!sessions.get(request.params.id, owner)) throw Object.assign(new Error('Session not found.'), { statusCode: 404, code: 'not_found' });
    await sessions.end(request.params.id, 'user_closed');
    return reply.code(204).send();
  });
  app.register(async scope => {
    scope.get<{ Params: { id: string }; Querystring: { ticket?: string } }>('/v1/browser/sessions/:id/stream', {
      websocket: true,
      preValidation: async request => {
        const ticket = request.query.ticket;
        if (typeof ticket !== 'string' || ticket.length > 128) throw new AuthenticationError();
        const owner = tickets.consume(ticket, request.params.id);
        const session = owner ? sessions.get(request.params.id, owner) : undefined;
        if (!session || session.closeStream || sessions.caps.reason(session.owner)) throw new AuthenticationError();
      },
    }, (socket, request) => {
      const session = sessions.entries.get(request.params.id);
      if (!session?.ready) { socket.close(1008); return; }
      proxyStream(socket, session, sessions, forwarder);
    });
  });
  let timer: ReturnType<typeof setInterval> | undefined;
  app.addHook('onReady', async () => {
    await provider.initialize?.();
    timer = setInterval(() => { void sessions.sweep().catch(() => {}); }, 1000);
    timer.unref();
  });
  app.addHook('preClose', async () => { if (timer) clearInterval(timer); await sessions.close(); });
  return { app, provider, sessions, tickets };
}
