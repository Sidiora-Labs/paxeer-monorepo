import { parseHttpsUrl } from '@/domains/shared';
import { walletApiUrl } from '@/lib/constants';

export const ALLOWED_MEDIA_ORIGINS: ReadonlySet<string> = new Set([
  'https://img.logo.dev',
  'https://raw.githubusercontent.com',
  'https://coin-images.coingecko.com',
]);

const ALLOWED_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export function isAllowedMediaContentType(contentType: string | null): boolean {
  const normalized = contentType?.split(';')[0]?.trim().toLowerCase();
  return normalized !== undefined && ALLOWED_MEDIA_TYPES.has(normalized);
}

export function mediaSource(source: string | null | undefined): string | undefined {
  if (!source) return undefined;
  if (source.startsWith('/') && !source.startsWith('//')) {
    const path =
      source === '/wallet' || source.startsWith('/wallet/') ? source : `/wallet${source}`;
    if (path === '/wallet/default_icon.webp') return undefined;
    return path.startsWith('/wallet/api/') ? walletApiUrl(path) : path;
  }
  const parsed = parseHttpsUrl(source, {
    allowedOrigins: ALLOWED_MEDIA_ORIGINS,
    maxLength: 2048,
  });
  if (!parsed.ok) return undefined;
  return `${walletApiUrl('/wallet/api/media')}?url=${encodeURIComponent(parsed.value.toString())}`;
}

export function safeMediaPath(source: string | null | undefined): string {
  return mediaSource(source) ?? '/wallet/default_icon.webp';
}
