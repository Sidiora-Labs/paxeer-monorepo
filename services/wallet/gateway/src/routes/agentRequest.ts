import { createHash } from 'node:crypto';
import type { AuditMeta } from './agentExec.js';
import type { FastifyRequest } from 'fastify';

function hashRequest(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function auditAgentRequest(
  req: FastifyRequest,
  payload: unknown,
  idempotencyKey?: string
): AuditMeta {
  const requestHash =
    idempotencyKey === undefined
      ? hashRequest(payload)
      : hashRequest({
          route: req.routeOptions.url,
          did: req.agent!.did,
          idempotency_key: idempotencyKey,
        });
  return {
    keyed: idempotencyKey !== undefined,
    request_hash: requestHash,
    ip: req.ip,
    user_agent: (req.headers['user-agent'] as string | undefined) ?? null,
  };
}
