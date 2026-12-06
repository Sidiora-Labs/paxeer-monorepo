import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { fail, type RouteContext } from '../server.js';
import { addressSchema } from './auth.js';
import { pair, pairingUri } from './pairings.js';

export function internalRoutes(app: FastifyInstance, ctx: RouteContext) {
  app.post('/internal/v1/pairings', async request => {
    const match = /^Bearer ([^\s]+)$/.exec(request.headers.authorization ?? '');
    const expected = ctx.config.internalToken;
    const hash = (value: string) => createHash('sha256').update(value).digest();
    if (!match || !expected || !timingSafeEqual(hash(match[1]!), hash(expected))) fail(401, 'Browser controller authentication required.');
    const body = z.object({ uri: pairingUri, owner: addressSchema, browser_session: z.string().min(1).max(256),
      origin: z.string().url().refine(value => { const url = new URL(value); return url.protocol === 'https:' && url.origin === value; }),
    }).strict().parse(request.body);
    return pair(ctx, { ...body, source: 'browser' });
  });
}
