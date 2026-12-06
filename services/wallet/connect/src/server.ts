import Fastify, { type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { Pool } from 'pg';
import { ZodError } from 'zod';
import { readConfig, type ConnectConfig } from './config.js';
import { ConnectStore } from './db/store.js';
import { TokenService } from './auth/tokens.js';
import { SiweService } from './auth/siwe.js';
import { createWalletConnectAdapter, type WalletConnectAdapter } from './walletconnect/index.js';
import { createRiskAssessor, type RiskAssessor } from './risk/index.js';
import { RequestPipeline } from './pipeline/requests.js';
import { authRoutes } from './routes/auth.js';
import { pairingRoutes } from './routes/pairings.js';
import { proposalRoutes } from './routes/proposals.js';
import { requestRoutes } from './routes/requests.js';
import { sessionRoutes } from './routes/sessions.js';
import { internalRoutes } from './routes/internal.js';
import { EventStream } from './events/stream.js';

export interface ConnectServiceOptions {
  config?: ConnectConfig;
  walletconnect?: WalletConnectAdapter;
  risk?: RiskAssessor;
  store?: ConnectStore;
  now?: () => Date;
  logStream?: { write(message: string): void };
}
export function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}
export interface RouteContext {
  config: ConnectConfig;
  store: ConnectStore;
  tokens: TokenService;
  siwe: SiweService;
  relay: WalletConnectAdapter;
  pipeline: RequestPipeline;
  authenticate(request: FastifyRequest): Promise<string>;
  run<T>(operation: () => Promise<T>): Promise<T>;
}

export function createConnectService(options: ConnectServiceOptions = {}) {
  const config = options.config ?? readConfig();
  const now = options.now ?? (() => new Date());
  const walletconnect = options.walletconnect ?? createWalletConnectAdapter(config);
  const risk = options.risk ?? createRiskAssessor(config);
  const store = options.store ?? (config.databaseUrl ? new ConnectStore(new Pool({ connectionString: config.databaseUrl }), now) : undefined);
  const tokens = config.tokenPrivateKey ? new TokenService(config.tokenPrivateKey, config.tokenKeyId, now) : undefined;
  const siwe = store ? new SiweService(store, now) : undefined;
  const app = Fastify({
    logger: { level: 'warn', base: null, stream: options.logStream,
      serializers: { req: () => ({}), res: () => ({}),
        err: () => ({ type: 'Error', message: 'Connection operation failed.', stack: '' }) } },
    disableRequestLogging: true,
    bodyLimit: 256 * 1024,
  });
  const pipeline = store ? new RequestPipeline(store, walletconnect, risk, app.log) : undefined;
  let queue: Promise<unknown> = Promise.resolve();
  function run<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }
  const context: RouteContext = {
    config, relay: walletconnect, run,
    get store() { return store ?? fail(503, 'Connection store is unavailable.'); },
    get tokens() { return tokens ?? fail(503, 'Sign-in is unavailable.'); },
    get siwe() { return siwe ?? fail(503, 'Sign-in is unavailable.'); },
    get pipeline() { return pipeline ?? fail(503, 'Connection store is unavailable.'); },
    async authenticate(request) {
      const match = /^Bearer ([^\s]+)$/.exec(request.headers.authorization ?? '');
      if (!match) return fail(401, 'A wallet sign-in token is required.');
      try { return await this.tokens.verify(match[1]!); }
      catch { return fail(401, 'Invalid or expired wallet sign-in.'); }
    },
  };
  app.register(cors, { origin: config.allowedOrigins, methods: ['GET', 'POST', 'DELETE'], allowedHeaders: ['Authorization', 'Content-Type', 'Last-Event-ID'] });
  app.decorate('walletconnect', walletconnect);
  app.decorate('risk', risk);
  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, _request, reply) => {
    const status = error instanceof ZodError ? 400 : error.statusCode ?? 500;
    const adapterCode = error.code === 'walletconnect_unavailable' || error.code === 'risk_unavailable' ? error.code : undefined;
    reply.code(status).send({ code: adapterCode ?? (status === 400 ? 'invalid_request' : status === 401 ? 'unauthorized' : status === 409 ? 'already_resolved' : status === 503 ? 'connect_unavailable' : 'connect_error'),
      message: status >= 500 ? 'Connection operation is unavailable.' : status === 400 ? 'Invalid request body or parameters.' : error.message });
  });
  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async (_request, reply) => {
    if (!store || !tokens || !walletconnect.available || !risk.available) return reply.code(503).send({ code: 'connect_unavailable' });
    await store.query('SELECT 1');
    return { status: 'ok' };
  });
  authRoutes(app, context);
  pairingRoutes(app, context);
  proposalRoutes(app, context);
  requestRoutes(app, context);
  sessionRoutes(app, context);
  internalRoutes(app, context);
  const events = new EventStream(context, now);
  events.register(app);
  let unsubscribe: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  app.addHook('onReady', async () => {
    await store?.migrate();
    await tokens?.jwks();
    if (pipeline) {
      await pipeline.retryDeliveries();
      unsubscribe = walletconnect.subscribe(event => {
        void run(() => pipeline.receive(event)).catch(() => { app.log.error('Connection event processing failed.'); });
      });
      timer = setInterval(() => { void run(async () => {
        await pipeline.retryDeliveries();
        await pipeline.expire();
      }).catch(() => { app.log.error('Connection expiry processing failed.'); }); }, 1000);
      timer.unref();
    }
  });
  app.addHook('preClose', async () => {
    if (timer) clearInterval(timer);
    unsubscribe?.();
    events.close();
    await queue;
  });
  app.addHook('onClose', async () => {
    await walletconnect.close();
    if (!options.store) await store?.close();
  });
  return { app, walletconnect, risk, store, tokens, pipeline, drain: () => queue };
}
