import { isIP } from 'node:net';
import { safeReport, type CrashReport } from '@/core/app-foundation/crash-report';

const maxBytes = 4096;
const reports = new Map<string, number>();
let resetAt = 0;

// Per web process. The edge must append the peer address or overwrite X-Forwarded-For.
function admit(headers: Headers) {
  const peer = headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? '';
  const address = isIP(peer) ? peer : 'unknown';
  const now = Date.now();
  if (now >= resetAt) {
    reports.clear();
    resetAt = now + 60_000;
  }
  const count = reports.get(address) ?? 0;
  if (count >= 20 || (!count && reports.size >= 10_000)) return false;
  reports.set(address, count + 1);
  return true;
}

function sameOrigin(request: Request) {
  const { headers } = request;
  const site = headers.get('sec-fetch-site');
  const origin = headers.get('origin');
  const url = new URL(request.url);
  const host = headers.get('host') ?? url.host;
  const protocol = headers.get('x-forwarded-proto') ?? url.protocol.slice(0, -1);
  return (!site || site === 'same-origin') && origin === protocol + '://' + host;
}

function isReport(value: unknown): value is CrashReport {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<CrashReport>;
  return typeof v.route === 'string' && typeof v.commit === 'string' &&
    typeof v.name === 'string' && typeof v.message === 'string' &&
    typeof v.boundary === 'string' && typeof v.signedIn === 'boolean' &&
    typeof v.width === 'number' && Number.isFinite(v.width) &&
    Array.isArray(v.frames) && v.frames.every(frame => typeof frame === 'string');
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  if (!admit(request.headers)) return new Response(null, { status: 429 });
  if (Number(request.headers.get('content-length')) > maxBytes) return new Response(null, { status: 413 });
  const reader = request.body?.getReader();
  if (!reader) return new Response(null, { status: 400 });
  try {
    const bytes = new Uint8Array(maxBytes);
    let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.length > maxBytes) {
        void reader.cancel().catch(() => {});
        return new Response(null, { status: 413 });
      }
      bytes.set(value, length);
      length += value.length;
    }
    const body: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
    if (!isReport(body)) return new Response(null, { status: 400 });
    console.error(JSON.stringify({ event: 'client-crash', ...safeReport(body) }));
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 400 });
  } finally {
    reader.releaseLock();
  }
}
