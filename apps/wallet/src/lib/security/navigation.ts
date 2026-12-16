import { parseHttpsUrl } from '@/domains/shared';
import { rootNetwork, type Network } from '@/lib/networks';

export const EXTERNAL_NAVIGATION_ORIGINS: ReadonlySet<string> = new Set([
  'https://app.hyperpax.xyz',
  'https://colosseum.hyperpaxeer.com',
  'https://kindlelaunch.com',
  'https://paxscan.io',
  'https://t.me',
  'https://www.kindlelaunch.com',
  'https://x.com',
]);

export function validatedExternalUrl(input: string): URL | null {
  if (/[\\\u0000-\u0020]/.test(input)) return null;
  const parsed = parseHttpsUrl(input, {
    maxLength: 2048,
    allowedOrigins: EXTERNAL_NAVIGATION_ORIGINS,
  });
  return parsed.ok ? parsed.value : null;
}

export function openExternalUrl(input: string): boolean {
  if (typeof window === 'undefined') return false;
  const url = validatedExternalUrl(input);
  if (!url) return false;
  window.open(url.toString(), '_blank', 'noopener,noreferrer');
  return true;
}

export function explorerUrl(path = '', network: Network = rootNetwork()): string | null {
  const base = validatedExternalUrl(network.explorerUrl);
  if (!base || base.search || base.hash) return null;
  if (path && (!path.startsWith('/') || path.startsWith('//'))) return null;
  if (/[\\\u0000-\u0020]/.test(path) || /%2f|%5c/i.test(path)) return null;
  const pathname = path.split(/[?#]/, 1)[0];
  if (/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(pathname)) return null;
  const prefix = base.pathname.replace(/\/+$/, '');
  const url = validatedExternalUrl(`${base.origin}${prefix}${path || '/'}`);
  if (
    !url ||
    url.origin !== base.origin ||
    (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`))
  )
    return null;
  return url.toString();
}

export function openExplorerPath(path = '', network: Network = rootNetwork()): boolean {
  const url = explorerUrl(path, network);
  return url !== null && openExternalUrl(url);
}
