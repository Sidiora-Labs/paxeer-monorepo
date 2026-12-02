import { NextRequest, NextResponse } from 'next/server';
import { sdkLimiter } from '@/lib/rateLimit';
import type { RankingCategory } from '@/lib/api';
import {
  chartHistory,
  poolHistoryUnavailable,
  poolHolders,
  poolRankings,
  POOL_RANKING_CATEGORIES,
} from '../pool-contract';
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

function rankingPage(query: URLSearchParams): { limit: number; offset: number } {
  for (const [key, value] of query) {
    if (
      (key !== 'limit' && key !== 'offset') ||
      query.getAll(key).length !== 1 ||
      !/^\d+$/.test(value)
    ) {
      throw new HttpBoundaryError(400, 'QUERY_INVALID', 'Query is invalid');
    }
  }
  const limit = Number(query.get('limit') ?? 20);
  const offset = Number(query.get('offset') ?? 0);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 99
  ) {
    throw new HttpBoundaryError(400, 'QUERY_INVALID', 'Query is invalid');
  }
  return { limit, offset };
}

function parsedBody(body: ArrayBuffer): unknown {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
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
    const rankingRead =
      source.dedicated && kind === 'ranking' && rest.length === 2 && rest[0] === 'rankings';
    const holdersRead =
      source.dedicated &&
      kind === 'stats' &&
      rest.length === 4 &&
      rest[0] === 'stats' &&
      rest[2] === 'holders' &&
      rest[3] === 'distribution';
    let path = historyRead ? 'v2/udf/history' : rest.join('/');
    let query = request.nextUrl.search;
    let page: { category: RankingCategory; limit: number; offset: number } | undefined;
    if (rankingRead) {
      if (!Object.prototype.hasOwnProperty.call(POOL_RANKING_CATEGORIES, rest[1])) {
        return publicError(404, 'POOL_CATEGORY_UNKNOWN', 'Pool ranking category is unknown');
      }
      const category = rest[1] as RankingCategory;
      page = { category, ...rankingPage(request.nextUrl.searchParams) };
      path = `v2/rankings/${POOL_RANKING_CATEGORIES[category]}`;
      query = `?limit=${Math.min(100, page.limit + page.offset)}`;
    }
    const upstream = `${source.base}${path ? `/${path}` : ''}${query}`;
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

    let status = upstreamRes.status;
    let responseBody: ArrayBuffer | string = body;
    if (page && status === 200) {
      responseBody = JSON.stringify(
        poolRankings(parsedBody(body), page.category, page.limit, page.offset)
      );
    } else if (holdersRead && status === 200) {
      const value = parsedBody(body);
      const mapped = poolHolders(value);
      if (mapped !== value) responseBody = JSON.stringify(mapped);
    } else if (historyRead && upstreamRes.ok) {
      responseBody = JSON.stringify(chartHistory(parsedBody(body)));
    } else if (historyRead && (status === 503 || status === 404)) {
      let value: unknown;
      try {
        value = parsedBody(body);
      } catch {
        // Non-JSON error bodies retain the source status and body.
      }
      const empty = poolHistoryUnavailable(value, status);
      if (empty) {
        responseBody = JSON.stringify(empty);
        status = 200;
      }
    }
    return new NextResponse(responseBody, {
      status,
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
