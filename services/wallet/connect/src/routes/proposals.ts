import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { fail, type RouteContext } from '../server.js';
import { METHODS } from '../pipeline/methods.js';

export const idParams = z.object({ id: z.string().min(1).max(256) }).strict();
export function proposalRoutes(app: FastifyInstance, ctx: RouteContext) {
  app.post('/v1/connect/proposals/:id/approve', async request => {
    const owner = await ctx.authenticate(request);
    const { id } = idParams.parse(request.params);
    const body = z.object({ accounts: z.array(z.string()).length(1), methods: z.array(z.enum(METHODS)).min(1), events: z.array(z.string().max(128)).max(32) }).strict().parse(request.body);
    if (body.accounts[0]?.toLowerCase() !== `eip155:125:${owner}`.toLowerCase()) fail(403, 'Approval must name the signed-in account.');
    return ctx.run(async () => {
      const proposal = await ctx.store.getProposal(id, owner);
      if (!proposal) fail(404, 'Pending proposal not found.');
      if (body.methods.some(method => !proposal.methods.includes(method)) || body.events.some(event => !proposal.events.includes(event))) fail(400, 'Approval exceeds the proposal.');
      if (!await ctx.store.claimProposal(id, owner, 'approved')) fail(409, 'Proposal already resolved.');
      const session = await ctx.relay.approve(id, body);
      if (session.chains.length !== 1 || session.chains[0] !== 'eip155:125' || session.accounts.length !== 1 || session.accounts[0]?.toLowerCase() !== body.accounts[0]?.toLowerCase() || session.methods.some(method => !body.methods.includes(method as typeof METHODS[number])) || session.events.some(event => !body.events.includes(event))) {
        await ctx.relay.disconnect(session.topic);
        fail(502, 'Relay returned an invalid session.');
      }
      const approved = { ...session, origin: proposal.origin, origin_status: proposal.origin_status };
      await ctx.store.saveSession(owner, approved);
      return { session: approved };
    });
  });
  app.post('/v1/connect/proposals/:id/reject', async (request, reply) => {
    const owner = await ctx.authenticate(request);
    const { id } = idParams.parse(request.params);
    const body = z.object({ reason: z.string().max(512).optional() }).strict().parse(request.body);
    await ctx.run(async () => {
      if (!await ctx.store.claimProposal(id, owner, 'rejected')) fail(404, 'Pending proposal not found.');
      await ctx.relay.reject(id, `4001: ${body.reason ?? 'User rejected the connection.'}`);
    });
    return reply.code(204).send();
  });
}
