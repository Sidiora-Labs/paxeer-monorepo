import { normalizeRoute, parseRouteQuery, type ShellRoute } from './index';
import { issue, type ParseResult } from '../shared';

function invalid(): ParseResult<never> {
  return issue('$route.uri', 'invalid_format', 'Wallet protocol link is invalid');
}

/** Protocol links carry the same query fields as /wallet/ routes. */
export function parseProtocolUri(input: unknown): ParseResult<ShellRoute> {
  if (
    typeof input !== 'string' ||
    input.length > 2_048 ||
    !/^web\+paxeer:(?:\/wallet\/|\/\/\/wallet\/)?\?/i.test(input) ||
    /[\s\\\u0000-\u001f\u007f]/.test(input)
  )
    return invalid();
  try {
    // URL and URLSearchParams otherwise tolerate broken escapes and UTF-8.
    decodeURIComponent(input);
    const url = new URL(input);
    if (
      url.protocol !== 'web+paxeer:' ||
      url.host ||
      url.username ||
      url.password ||
      (url.pathname !== '' && url.pathname !== '/wallet/') ||
      input.includes('#')
    )
      return invalid();
    const keys = [...url.searchParams.keys()];
    if (new Set(keys).size !== keys.length || !url.searchParams.has('screen')) return invalid();
    const query: Record<string, string> = Object.create(null);
    query.name = url.searchParams.get('screen')!;
    for (const [key, value] of url.searchParams) {
      if (key === 'name' || key === 'value') return invalid();
      if (key !== 'screen') query[key] = value;
    }
    const parsed = parseRouteQuery(query);
    return parsed.ok ? { ok: true, value: normalizeRoute(parsed.value).route } : parsed;
  } catch {
    return invalid();
  }
}

/** Null means an ordinary URL; a present but invalid uri must recover to portfolio. */
export function parseProtocolUrl(input: string | URL): ParseResult<ShellRoute> | null {
  try {
    const url = new URL(input, 'https://wallet.local/wallet/');
    if (!url.searchParams.has('uri')) return null;
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== '/wallet/' ||
      url.hash ||
      [...url.searchParams.keys()].length !== 1
    )
      return invalid();
    return parseProtocolUri(url.searchParams.get('uri'));
  } catch {
    return invalid();
  }
}
