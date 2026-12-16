import type { FastifyInstance } from 'fastify';
import { fail, type RouteContext } from '../server.js';

export class EventStream {
  private readonly connections = new Set<() => void>();
  constructor(private readonly ctx: RouteContext, private readonly now: () => Date) {}
  register(app: FastifyInstance) {
    app.get('/v1/connect/events', async (request, reply) => {
      const owner = await this.ctx.authenticate(request);
      const last = request.headers['last-event-id'];
      if (last !== undefined && (typeof last !== 'string' || !/^\d{1,18}$/.test(last))) fail(400, 'Invalid event cursor.');
      const store = this.ctx.store;
      // Capture the cursor before the snapshot so events created during replay are not lost.
      let cursor = typeof last === 'string' ? last : await store.latestSequence(owner);
      const replay = await store.replay(owner, cursor, true);
      reply.hijack();
      for (const [key, value] of Object.entries(reply.getHeaders())) if (value !== undefined) reply.raw.setHeader(key, value);
      reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      reply.raw.write(': connected\n\n');
      let closed = false;
      let polling = false;
      let timer: ReturnType<typeof setInterval> | undefined;
      const close = () => {
        if (closed) return;
        closed = true;
        if (timer) clearInterval(timer);
        this.connections.delete(close);
        reply.raw.end();
      };
      this.connections.add(close);
      reply.raw.once('close', close);
      const send = (event: typeof replay[number]) => {
        if (closed) return;
        if (BigInt(event.sequence) > BigInt(cursor)) cursor = event.sequence;
        if (!reply.raw.write(`id: ${event.sequence}\nevent: ${event.kind}\ndata: ${JSON.stringify(event.data)}\n\n`)) close();
      };
      replay.forEach(send);
      const token = request.headers.authorization!.slice(7);
      let heartbeat = this.now().getTime();
      timer = setInterval(() => {
        if (closed || polling) return;
        polling = true;
        void (async () => {
          await this.ctx.tokens.verify(token);
          for (const event of await store.replay(owner, cursor)) send(event);
          if (this.now().getTime() - heartbeat >= 15_000) {
            reply.raw.write(': heartbeat\n\n');
            heartbeat = this.now().getTime();
          }
        })().catch(close).finally(() => { polling = false; });
      }, 250);
      timer.unref();
    });
  }
  close() { for (const close of this.connections) close(); }
}
