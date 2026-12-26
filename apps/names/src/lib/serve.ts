import { answers, nameProblem, refusalPage, wantsPage } from './answers.ts';
import { ProofCapacityError } from './proofs.ts';
import { createHash } from 'node:crypto';
import {
  parseManifest,
  ProofRateLimitError,
  ChainIdError,
  type DetailedResolution,
  type resolveContent,
} from '@sidioralabs/paxeer-names';

export const contentSecurityPolicy =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'";

export type ServeDependencies = {
  resolve(
    name: string,
    signal?: AbortSignal
  ): Promise<DetailedResolution | Awaited<ReturnType<typeof resolveContent>>>;
  now?: () => bigint;
  bucketBaseUrl: string;
  fetch: typeof globalThis.fetch;
};

function normalizeHost(host: string) {
  return host.toLowerCase().replace(/^([^:]+)\.(:[0-9]+)?$/, '$1$2');
}

export function siteForHost(host: string, shellDomain: string): string | null {
  const domain = normalizeHost(shellDomain);
  if (!/^[a-z0-9.-]+(?::[0-9]+)?$/.test(domain)) return null;
  const normalized = normalizeHost(host);
  if (!normalized.endsWith(`.${domain}`)) return null;
  const name = normalized.slice(0, -domain.length - 1);
  return name === 'pax' || name.endsWith('.pax') ? name : null;
}

export function nameForHost(host: string, shellDomain: string): string | null {
  const name = siteForHost(host, shellDomain);
  return name && !nameProblem(name) ? name : null;
}

export function refusal(
  request: Request,
  status: number,
  reason: keyof typeof answers,
  message?: string
) {
  const headers = {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': contentSecurityPolicy,
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Accept',
  };
  if (!wantsPage(request)) {
    const code = reason === 'never_made' || reason === 'resolver_elsewhere' ? 'name_has_no_site' : reason;
    return Response.json({ code, message }, { status, headers });
  }
  const domain = process.env.NAMES_SHELL_DOMAIN ?? '';
  const host = request.headers.get('host') ?? new URL(request.url).host;
  const name = siteForHost(host, domain);
  const html = refusalPage(reason, name ?? 'Paxeer Names', domain, status >= 500 || !name);
  return new Response(request.method === 'HEAD' ? null : html, {
    status,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function serve(request: Request, deps: ServeDependencies): Promise<Response> {
  const failure = refusal.bind(null, request);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const response = failure(405, 'method_not_allowed');
    response.headers.set('Allow', 'GET, HEAD');
    return response;
  }
  // A worker could keep serving a previous owner's files after a transfer.
  if (request.headers.get('service-worker') === 'script' ||
      request.headers.get('sec-fetch-dest') === 'serviceworker') {
    return failure(403, 'service_worker');
  }
  const url = new URL(request.url);
  const host = request.headers.get('host') ?? url.host;
  const match = /^([a-z0-9][a-z0-9-]{1,61}[a-z0-9])\.pax\.[a-z0-9.-]+(?::[0-9]+)?$/i.exec(host);
  if (!match) return failure(404, 'invalid_site_host');
  const name = `${match[1]!.toLowerCase()}.pax`;
  const problem = nameProblem(name);
  if (problem) return failure(400, problem);
  if (url.pathname.length > 4096) return failure(414, 'path_too_long');
  if (/%2f/i.test(url.pathname)) return failure(400, 'invalid_site_path');
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return failure(400, 'invalid_site_path');
  }
  if (
    path.includes('\\') ||
    path.includes('\0') ||
    path.split('/').some((part) => part === '.' || part === '..')
  ) {
    return failure(400, 'invalid_site_path');
  }
  if (path.endsWith('/')) path += 'index.html';

  const signal = wantsPage(request)
    ? AbortSignal.any([request.signal, AbortSignal.timeout(14_000)])
    : request.signal;
  let resolution: Awaited<ReturnType<ServeDependencies['resolve']>>;
  try {
    resolution = await deps.resolve(name, signal);
  } catch (error) {
    if (signal.aborted && signal.reason?.name === 'TimeoutError') return failure(503, 'verification_timeout');
    if (error instanceof ChainIdError) return failure(502, error.code, error.message);
    if (error instanceof ProofCapacityError) return failure(503, 'verification_busy');
    if (error instanceof ProofRateLimitError) return failure(503, error.code, error.message);
    return failure(502, 'resolution_failed');
  }
  if (resolution && 'status' in resolution) {
    if (resolution.status === 'unresolved') {
      if (resolution.reason === 'never_made' || resolution.reason === 'resolver_elsewhere') {
        return failure(404, resolution.reason, answers[resolution.reason]);
      }
      if (resolution.reason === 'ended') return failure(410, 'name_ended');
      if (resolution.reason === 'parent_changed_hands') return failure(410, 'parent_changed_hands');
      if (resolution.reason === 'names_not_active') return failure(503, 'names_not_active');
      return failure(404, 'name_has_no_site');
    }
    resolution = resolution.resolution;
  }
  if (resolution === null || resolution.digest === null) return failure(404, 'name_has_no_site');
  if (
    resolution.verified !== true ||
    typeof resolution.provenTime !== 'bigint' ||
    typeof resolution.endTime !== 'bigint' ||
    resolution.provenTime < 0n ||
    resolution.endTime < resolution.provenTime
  )
    return failure(502, 'resolution_not_verified');
  if (!/^0x[0-9a-fA-F]{64}$/.test(resolution.digest) || resolution.height <= 0n) {
    return failure(502, 'invalid_resolution');
  }
  const clock = deps.now ?? (() => BigInt(Math.floor(Date.now() / 1000)));
  const now = clock();
  if (now - resolution.provenTime > 600n) return failure(503, 'chain_behind');
  if (now > resolution.endTime) return failure(410, 'name_ended');
  const digest = resolution.digest.toLowerCase();
  const baseUrl = deps.bucketBaseUrl.replace(/\/+$/, '');
  try {
    const manifestResponse = await deps.fetch(`${baseUrl}/manifests/${digest.slice(2)}.json`, {
      signal,
      cache: 'no-store',
      redirect: 'error',
    });
    if (!manifestResponse.ok) return failure(502, 'content_unavailable');
    const manifestBytes = new Uint8Array(await manifestResponse.arrayBuffer());
    if (sha256(manifestBytes) !== digest.slice(2)) return failure(502, 'content_digest_mismatch');
    let manifest;
    try {
      manifest = parseManifest(manifestBytes);
    } catch {
      return failure(502, 'invalid_manifest');
    }
    if (manifest.name !== name) return failure(502, 'manifest_name_mismatch');
    const entry = Object.hasOwn(manifest.entries, path) ? manifest.entries[path] : undefined;
    if (!entry) return failure(404, 'site_path_not_found');
    const objectResponse = await deps.fetch(`${baseUrl}/objects/${entry.sha256.toLowerCase()}`, {
      signal,
      cache: 'no-store',
      redirect: 'error',
    });
    if (!objectResponse.ok) return failure(502, 'content_unavailable');
    const bytes = await objectResponse.arrayBuffer();
    if (
      sha256(new Uint8Array(bytes)) !== entry.sha256.toLowerCase() ||
      bytes.byteLength !== entry.size
    ) {
      return failure(502, 'content_digest_mismatch');
    }
    if (clock() > resolution.endTime) return failure(410, 'name_ended');
    return new Response(request.method === 'HEAD' ? null : bytes, {
      headers: {
        'Content-Type': entry.type,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'no-store',
        'Content-Security-Policy': contentSecurityPolicy,
        'X-Content-Type-Options': 'nosniff',
        'X-PNS-Name': name,
        'X-PNS-Manifest': digest,
        'X-PNS-Height': resolution.height.toString(),
        'X-PNS-End': resolution.endTime.toString(),
      },
    });
  } catch {
    return failure(502, 'content_unavailable');
  }
}
