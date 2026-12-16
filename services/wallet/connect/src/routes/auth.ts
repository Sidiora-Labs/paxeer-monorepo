import type { FastifyInstance } from 'fastify';
import { getAddress, isAddress } from 'viem';
import { z } from 'zod';
import type { RouteContext } from '../server.js';

export const addressSchema = z.string().refine(value => isAddress(value, { strict: false })).transform(value => getAddress(value));
export function authRoutes(app: FastifyInstance, ctx: RouteContext) {
  app.post('/v1/connect/auth/challenge', async request => {
    const body = z.object({ address: addressSchema }).strict().parse(request.body);
    return ctx.siwe.challenge(body.address);
  });
  app.post('/v1/connect/auth/verify', async request => {
    const body = z.object({ message: z.string().min(1).max(8192), signature: z.string().regex(/^0x[0-9a-fA-F]+$/) }).strict().parse(request.body);
    const tokens = ctx.tokens;
    const owner = await ctx.siwe.verify(body.message, body.signature as `0x${string}`);
    return tokens.issue(owner);
  });
  app.get('/.well-known/jwks.json', async () => ctx.tokens.jwks());
}
