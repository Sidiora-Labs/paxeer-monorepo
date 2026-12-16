import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteContext } from '../server.js';
import type { PairingInput } from '../walletconnect/index.js';

export const pairingUri = z.string().max(4096).refine(value => {
  const match = /^wc:([0-9a-fA-F]{64})@2\?(.+)$/.exec(value);
  if (!match) return false;
  const params = new URLSearchParams(match[2]);
  return /^[0-9a-fA-F]{64}$/.test(params.get('symKey') ?? '') && params.get('relay-protocol') === 'irn';
}, 'Invalid WalletConnect v2 pairing URI.');

export async function pair(ctx: RouteContext, input: PairingInput) {
  const store = ctx.store;
  return ctx.run(async () => {
    const result = await ctx.relay.pair(input);
    // Persist ownership before processing events emitted during pair(). Never persist the URI's secret.
    await store.pairing(result.pairing_id, input);
    return result;
  });
}
export function pairingRoutes(app: FastifyInstance, ctx: RouteContext) {
  app.post('/v1/connect/pairings', async request => {
    const owner = await ctx.authenticate(request);
    const body = z.object({ uri: pairingUri, source: z.enum(['paste', 'scan', 'deeplink']) }).strict().parse(request.body);
    return pair(ctx, { ...body, owner });
  });
}
