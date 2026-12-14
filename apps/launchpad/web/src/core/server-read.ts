import { isIP } from 'node:net';
import { headers } from 'next/headers';

/**
 * Only enable behind an ingress that overwrites XFF or appends the actual
 * peer and blocks direct access to Next. Never copy a caller-supplied chain,
 * cookies or API keys. The receiving service independently verifies its peer.
 */
export const serverRead: typeof fetch = async (input, init) => {
  if (process.env.WEB_TRUST_PROXY !== 'true') return fetch(input, init);
  const visitor = (await headers()).get('x-forwarded-for')?.split(',').at(-1)?.trim();
  if (!visitor || visitor.includes('%') || !isIP(visitor)) return fetch(input, init);

  const outgoing = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  outgoing.set('X-Forwarded-For', visitor);
  return fetch(input, { ...init, headers: outgoing, redirect: 'error' });
};
