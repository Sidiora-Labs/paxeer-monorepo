import { getAddress } from 'viem';
import { parseSiweMessage } from 'viem/siwe';

export type ConnectFetch = typeof fetch;
export type ConnectSignIn = (input: { address: string; message: string }) => Promise<string>;

export interface ConnectIdentity {
  token: string;
  address: string;
  expires_at: string;
}

export class ConnectError extends Error {
  constructor(message: string, readonly code: number, readonly status?: number) {
    super(message);
    this.name = 'ConnectError';
  }
}

export function connectAddress(address: string): string {
  if (!/^0x[0-9a-f]{40}$/i.test(address)) {
    throw new ConnectError('A valid wallet address is required.', -32602);
  }
  return getAddress(address.toLowerCase());
}

export function connectBaseUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ConnectError('The connection service URL is invalid.', -32602);
  }
  return url.href.replace(/\/$/, '');
}

export async function connectRequest<T>(
  fetcher: ConnectFetch,
  url: string,
  method: string,
  body?: unknown,
  token?: string,
): Promise<T> {
  const response = await fetcher(url, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ConnectError('The connection service refused this request.', response.status, response.status);
  }
  return response.status === 204 ? undefined as T : await response.json() as T;
}

export async function signInWithSiwe(options: {
  baseUrl: string;
  address: string;
  signIn: ConnectSignIn;
  fetch: ConnectFetch;
  now?: () => number;
  assertActive?: () => void;
}): Promise<ConnectIdentity> {
  const address = connectAddress(options.address);
  const baseUrl = connectBaseUrl(options.baseUrl);
  const now = options.now ?? Date.now;
  options.assertActive?.();
  const challenge = await connectRequest<{ message: string; nonce: string; expires_at: string }>(
    options.fetch, `${baseUrl}/v1/connect/auth/challenge`, 'POST', { address },
  );
  let valid = false;
  try {
    const message = parseSiweMessage(challenge.message);
    const issued = message.issuedAt?.getTime() ?? NaN;
    const expires = message.expirationTime?.getTime() ?? NaN;
    valid = message.domain === 'link.paxportwallet.com' &&
      message.uri === 'https://link.paxportwallet.com' && message.version === '1' &&
      message.chainId === 125 && message.address?.toLowerCase() === address.toLowerCase() &&
      /^[a-z0-9]{8,}$/i.test(challenge.nonce) && message.nonce === challenge.nonce &&
      issued <= now() && expires > now() && expires - issued === 10 * 60_000 &&
      expires === Date.parse(challenge.expires_at) &&
      (message.notBefore === undefined || message.notBefore.getTime() <= now());
  } catch { /* An invalid challenge must never reach the signer. */ }
  if (!valid) throw new ConnectError('The connection sign-in challenge is invalid or expired.', 4001);
  options.assertActive?.();
  const signature = await options.signIn({ address, message: challenge.message });
  options.assertActive?.();
  if (!/^0x(?:[0-9a-f]{2})+$/i.test(signature)) {
    throw new ConnectError('The account did not return a valid sign-in signature.', 4001);
  }
  const identity = await connectRequest<ConnectIdentity>(
    options.fetch, `${baseUrl}/v1/connect/auth/verify`, 'POST', { message: challenge.message, signature },
  );
  options.assertActive?.();
  if (typeof identity.token !== 'string' || !identity.token ||
    typeof identity.address !== 'string' || identity.address.toLowerCase() !== address.toLowerCase() ||
    !Number.isFinite(Date.parse(identity.expires_at)) || Date.parse(identity.expires_at) <= now()) {
    throw new ConnectError('The connection sign-in response is invalid.', 401);
  }
  return { ...identity, address };
}
