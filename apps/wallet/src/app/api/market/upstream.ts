import { NextRequest, NextResponse } from 'next/server';
import type { PaxHistoryResponse, PaxPriceResponse } from '@/lib/api';
import {
  boundaryErrorResponse,
  encodePathSegments,
  HttpBoundaryError,
  publicError,
  readBoundedUpstream,
  timeoutSignal,
  validateQuery,
} from '@/server/http';

interface MarketReadOptions {
  path: unknown;
  market?: 'pax' | 'sid';
  maxSegments: number;
  kind: 'history' | 'price';
}

function marketSourceFailed(): NextResponse {
  return publicError(502, 'MARKET_SOURCE_FAILED', 'Market data is unavailable');
}

function configuredBase(value: string): URL {
  const base = new URL(value);
  if (
    /\s/.test(value) ||
    !value.startsWith(`${base.protocol}//`) ||
    base.protocol !== 'https:' ||
    !base.hostname ||
    base.username ||
    base.password ||
    value.includes('?') ||
    value.includes('#') ||
    value.includes('\\')
  ) {
    throw new Error('Invalid market source configuration');
  }
  return base;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(isNumber);
}

function priceResponse(value: unknown): PaxPriceResponse {
  if (
    !isRecord(value) ||
    typeof value.symbol !== 'string' ||
    !/^[A-Z0-9]+$/.test(value.symbol) ||
    !isNumber(value.price) ||
    typeof value.timestamp !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value.timestamp) ||
    !Number.isFinite(Date.parse(value.timestamp)) ||
    !isNumber(value.open) ||
    !isNumber(value.high) ||
    !isNumber(value.low)
  ) {
    throw new Error('Invalid market price');
  }
  return {
    symbol: value.symbol,
    price: value.price,
    timestamp: value.timestamp,
    open: value.open,
    high: value.high,
    low: value.low,
  };
}

function historyResponse(value: unknown): PaxHistoryResponse {
  if (
    !isRecord(value) ||
    value.s !== 'ok' ||
    !isNumberArray(value.t) ||
    !isNumberArray(value.o) ||
    !isNumberArray(value.h) ||
    !isNumberArray(value.l) ||
    !isNumberArray(value.c) ||
    !isNumberArray(value.v)
  ) {
    throw new Error('Invalid market history');
  }
  const length = value.t.length;
  if (![value.o, value.h, value.l, value.c, value.v].every((values) => values.length === length)) {
    throw new Error('Invalid market history');
  }
  return { s: value.s, t: value.t, o: value.o, h: value.h, l: value.l, c: value.c, v: value.v };
}

export async function proxyMarketGet(
  request: NextRequest,
  options: MarketReadOptions
): Promise<NextResponse> {
  const baseValue = process.env.MARKET_DATA_UPSTREAM_BASE;
  if (!baseValue) {
    return publicError(503, 'MARKET_SOURCE_UNSET', 'Market data is not configured');
  }

  let path: string;
  try {
    path = encodePathSegments(options.path, {
      maxSegments: options.maxSegments,
      maxSegmentLength: 96,
    });
    validateQuery(request, { maxPairs: 24, maxValueLength: 256 });
    if (options.kind === 'price' && !/^[^/]+\/price$/.test(path)) {
      throw new HttpBoundaryError(400, 'PATH_INVALID', 'Request path is invalid');
    }
  } catch (error: unknown) {
    return boundaryErrorResponse(error);
  }

  const timed = timeoutSignal(request.signal, 10_000);
  try {
    const base = configuredBase(baseValue);
    const key = process.env.MARKET_DATA_UPSTREAM_KEY;
    if (!key) return marketSourceFailed();
    const marketPath = options.market ? `${options.market}/${path}` : path;
    const upstream = new URL(`${base.href.replace(/\/+$/, '')}/${marketPath}`);
    request.nextUrl.searchParams.forEach((value, name) => {
      upstream.searchParams.append(name, value);
    });
    const response = await fetch(upstream, {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-API-Key': key },
      signal: timed.signal,
      cache: 'no-store',
      redirect: 'error',
    });
    const { body } = await readBoundedUpstream(response, {
      maxBytes: 1_048_576,
      allowedContentTypes: new Set(['application/json']),
    });
    if (!response.ok) return marketSourceFailed();
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    const result = options.kind === 'price' ? priceResponse(value) : historyResponse(value);
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'public, s-maxage=2, stale-while-revalidate=5' },
    });
  } catch {
    return marketSourceFailed();
  } finally {
    timed.dispose();
  }
}
