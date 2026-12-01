import { NextRequest, NextResponse } from 'next/server';
import { sdkLimiter } from '@/lib/rateLimit';
import type { PaxHistoryResponse } from '@/lib/api';
import { poolSource } from '../pool-source';
import {
  boundaryErrorResponse,
  encodePathSegments,
  HttpBoundaryError,
  publicError,
  readBoundedUpstream,
  timeoutSignal,
  trustedClientIdentity,
  validateQuery,
} from '@/server/http';

// Server-side proxy for the Sidiora SDK API (rankings, stats, metadata, candles).
// Upstream URL never ships in the client bundle.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function chartHistory(body: ArrayBuffer): PaxHistoryResponse {
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Invalid pool history');
  }
  const history = value as Record<string, unknown>;
  if (history.s === 'no_data') {
    return { s: 'no_data', t: [], o: [], h: [], l: [], c: [], v: [] };
  }
  function numbers(input: unknown): input is number[] {
    return Array.isArray(input) && input.every((n) => typeof n === 'number' && Number.isFinite(n));
  }
  if (
    history.s !== 'ok' ||
    !numbers(history.t) ||
    !numbers(history.o) ||
    !numbers(history.h) ||
    !numbers(history.l) ||
    !numbers(history.c) ||
    !numbers(history.v)
  ) {
    throw new Error('Invalid pool history');
  }
  const length = history.t.length;
  if (
    ![history.o, history.h, history.l, history.c, history.v].every(
      (values) => values.length === length
    )
  ) {
    throw new Error('Invalid pool history');
  }
  return {
    s: history.s,
    t: history.t,
    o: history.o,
    h: history.h,
    l: history.l,
    c: history.c,
    v: history.v,
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const timed = timeoutSignal(request.signal, 15_000);

  try {
    const rl = await sdkLimiter.check(trustedClientIdentity(request));
    if (!rl.ok) {
      return publicError(429, 'RATE_LIMITED', 'Request limit exceeded');
    }
    const resolvedParams = await params;
    const segments = encodePathSegments(resolvedParams.path);
    validateQuery(request, { maxPairs: 24, maxValueLength: 256 });
    const [kind, ...rest] = segments.split('/');
    const source = poolSource(kind);
    if (!source) {
      return publicError(503, 'POOL_SOURCE_UNSET', 'Pool data is not configured');
    }
    const historyRead = source.dedicated && kind === 'candles' && rest.join('/') === 'history';
    const path = historyRead ? 'v2/udf/history' : rest.join('/');
    const upstream = `${source.base}${path ? `/${path}` : ''}${request.nextUrl.search}`;
    const upstreamRes = await fetch(upstream, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: timed.signal,
      cache: 'no-store',
      redirect: 'error',
    });

    const { contentType, body } = await readBoundedUpstream(upstreamRes, {
      maxBytes: 1_048_576,
      allowedContentTypes: new Set(['application/json']),
    });

    const responseBody = historyRead && upstreamRes.ok ? JSON.stringify(chartHistory(body)) : body;
    return new NextResponse(responseBody, {
      status: upstreamRes.status,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'private, max-age=5, stale-while-revalidate=15',
      },
    });
  } catch (err: unknown) {
    if (err instanceof HttpBoundaryError) {
      return boundaryErrorResponse(err);
    }
    const aborted = err instanceof Error && err.name === 'AbortError';
    return publicError(
      aborted ? 504 : 502,
      aborted ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
      aborted ? 'Upstream request timed out' : 'Upstream request failed'
    );
  } finally {
    timed.dispose();
  }
}
