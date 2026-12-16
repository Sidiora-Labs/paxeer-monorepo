import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { fail, type RouteContext } from '../server.js';

export function sessionRoutes(app: FastifyInstance, ctx: RouteContext) {
  app.get('/v1/connect/sessions', async request => ({ sessions: await ctx.store.sessions(await ctx.authenticate(request)) }));
  app.delete('/v1/connect/sessions/:topic', async (request, reply) => {
    const owner = await ctx.authenticate(request);
    const { topic } = z.object({ topic: z.string().min(1).max(256) }).strict().parse(request.params);
    if (request.body !== undefined) fail(400, 'This route accepts no body.');
    await ctx.run(async () => {
      if (!await ctx.store.session(topic, owner)) fail(404, 'Session not found.');
      await ctx.pipeline.revoke(owner, topic);
    });
    return reply.code(204).send();
  });
  app.delete('/v1/connect/sessions', async (request, reply) => {
    const owner = await ctx.authenticate(request);
    if (request.body !== undefined) fail(400, 'This route accepts no body.');
    await ctx.run(async () => {
      const failures: unknown[] = [];
      for (const session of await ctx.store.sessions(owner)) {
        try { await ctx.pipeline.revoke(owner, session.topic); }
        catch (error) { failures.push(error); }
      }
      if (failures.length) throw new AggregateError(failures, 'Some session disconnections failed.');
    });
    return reply.code(204).send();
  });
}
