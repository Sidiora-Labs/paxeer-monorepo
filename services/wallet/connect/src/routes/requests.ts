import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { fail, type RouteContext } from '../server.js';
import { idParams } from './proposals.js';

export function requestRoutes(app: FastifyInstance, ctx: RouteContext) {
  app.post('/v1/connect/requests/:id/respond', async (request, reply) => {
    const owner = await ctx.authenticate(request);
    const { id } = idParams.parse(request.params);
    const body = z.union([
      z.object({ result: z.json() }).strict(),
      z.object({ error: z.object({ code: z.number().int(), message: z.string().max(2048) }).strict() }).strict(),
    ]).parse(request.body);
    await ctx.run(async () => {
      const pending = await ctx.store.query<{ topic: string }>('SELECT topic FROM connect_requests WHERE id=$1 AND owner=$2', [id, owner]);
      if (!pending.rows[0] || !await ctx.store.session(pending.rows[0].topic, owner)) fail(404, 'Request not found.');
      await ctx.pipeline.answer(owner, id, body);
    });
    return reply.code(204).send();
  });
}
