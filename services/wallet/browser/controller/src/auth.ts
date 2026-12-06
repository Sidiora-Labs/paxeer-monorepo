import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export const TOKEN_ISSUER = 'https://link.paxportwallet.com';
export const TOKEN_AUDIENCE = 'paxeer-wallet';

export class AuthenticationError extends Error {
  readonly statusCode = 401;
  readonly code = 'unauthorized';
  constructor() { super('A valid wallet sign-in is required.'); }
}

export function createAuthenticator(connectUrl: string, options: { keySet?: JWTVerifyGetKey; now?: () => Date } = {}) {
  const keys = options.keySet ?? createRemoteJWKSet(new URL('/.well-known/jwks.json', connectUrl), { timeoutDuration: 5000 });
  return async (authorization?: string): Promise<string> => {
    const match = /^Bearer ([^\s]+)$/.exec(authorization ?? '');
    if (!match) throw new AuthenticationError();
    try {
      const { payload } = await jwtVerify(match[1]!, keys, {
        algorithms: ['ES256'], issuer: TOKEN_ISSUER, audience: TOKEN_AUDIENCE,
        requiredClaims: ['sub', 'iat', 'exp'], currentDate: options.now?.(),
      });
      if (!/^0x[0-9a-fA-F]{40}$/.test(payload.sub ?? '')) throw new AuthenticationError();
      return payload.sub!.toLowerCase();
    } catch { throw new AuthenticationError(); }
  };
}
