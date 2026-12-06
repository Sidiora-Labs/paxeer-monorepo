import { NextRequest, NextResponse } from 'next/server';
import { READ_UPSTREAM_BASE } from '@/lib/read-upstream';
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import {
  boundaryErrorResponse,
  encodePathSegments,
  HttpBoundaryError,
  publicError,
  readBoundedUpstream,
  timeoutSignal,
  validateQuery,
} from './http';

export type WalletReadRoute =
  | 'address-nfts'
  | 'pns-owned'
  | 'pns-domain'
  | 'pns-events'
  | 'pns-address'
  | 'pns-lookup'
  | 'points-balance'
  | 'fx-usd';

interface ReadRoute {
  origin: string;
  path: string;
  parameter?: 'name' | 'address';
  query: readonly string[];
}

const nftCursorPatterns: Readonly<Record<string, RegExp>> = {
  items_count: /^\d{1,10}$/,
  token_contract_address_hash: /^0x[0-9a-fA-F]{40}$/,
  token_id: /^\d{1,78}$/,
  token_type: /^ERC-(721|1155|404)$/,
};

function parseApiOrigin(configured: string | undefined): string | undefined {
  if (configured) {
    try {
      const url = new URL(configured);
      if ((url.protocol === 'https:' || url.protocol === 'http:') && url.origin === configured) {
        return configured;
      }
    } catch {
      // Only canonical HTTP(S) origins are accepted.
    }
  }
  return undefined;
}

export function readPnsApiOrigin(): string {
  const origin = parseApiOrigin(process.env.PNS_API_ORIGIN);
  if (origin) return origin;
  throw new HttpBoundaryError(503, 'name_service_not_configured', 'Name service is not configured');
}

export function readPointsApiOrigin(): string {
  const origin = parseApiOrigin(process.env.POINTS_API_ORIGIN);
  if (origin) return origin;
  throw new HttpBoundaryError(
    503,
    'points_service_not_configured',
    'Points service is not configured'
  );
}

const ROUTES: Record<WalletReadRoute, ReadRoute> = {
  'address-nfts': {
    get origin() {
      return READ_UPSTREAM_BASE;
    },
    path: '/api/v2/addresses/{address}/nft',
    parameter: 'address',
    query: [
      'chain_id',
      'fresh',
      'items_count',
      'token_contract_address_hash',
      'token_id',
      'token_type',
    ],
  },
  'pns-owned': {
    get origin() {
      return readPnsApiOrigin();
    },
    path: '/api/v1/addresses:lookup',
    query: ['address', 'owned_by', 'only_active', 'sort', 'order'],
  },
  'pns-domain': {
    get origin() {
      return readPnsApiOrigin();
    },
    path: '/api/v1/domains/{name}',
    parameter: 'name',
    query: [],
  },
  'pns-events': {
    get origin() {
      return readPnsApiOrigin();
    },
    path: '/api/v1/domains/{name}/events',
    parameter: 'name',
    query: ['order'],
  },
  'pns-address': {
    get origin() {
      return readPnsApiOrigin();
    },
    path: '/api/v1/addresses/{address}',
    parameter: 'address',
    query: [],
  },
  'pns-lookup': {
    get origin() {
      return readPnsApiOrigin();
    },
    path: '/api/v1/domains:lookup',
    query: ['name', 'only_active'],
  },
  'points-balance': {
    get origin() {
      return readPointsApiOrigin();
    },
    path: '/points/balance/{address}',
    parameter: 'address',
    query: [],
  },
  'fx-usd': {
    origin: 'https://open.er-api.com',
    path: '/v6/latest/USD',
    query: [],
  },
};

export function walletReadRequest(
  request: NextRequest,
  route: WalletReadRoute,
  parameters: Readonly<Record<string, string>> = {},
  signal: AbortSignal = request.signal
): Request {
  if (request.method !== 'GET') {
    throw new HttpBoundaryError(405, 'METHOD_NOT_ALLOWED', 'Method is not allowed');
  }
  if (!Object.hasOwn(ROUTES, route)) {
    throw new HttpBoundaryError(400, 'ROUTE_INVALID', 'Read route is invalid');
  }
  const definition = ROUTES[route];
  if (route === 'address-nfts') {
    try {
      const read = parseWalletReadRequest(request.nextUrl);
      if (read.chainId !== 125 || !/^0x[0-9a-fA-F]{40}$/.test(parameters.address ?? '')) {
        throw new Error();
      }
    } catch {
      throw new HttpBoundaryError(400, 'QUERY_INVALID', 'Collectibles request is invalid');
    }
  }
  const keys = Object.keys(parameters);
  let path = definition.path;
  if (definition.parameter) {
    if (keys.length !== 1 || keys[0] !== definition.parameter) {
      throw new HttpBoundaryError(400, 'PATH_INVALID', 'Path parameters are invalid');
    }
    const segment = encodePathSegments([parameters[definition.parameter]], {
      maxSegments: 1,
      maxSegmentLength: 96,
    });
    path = path.replace(`{${definition.parameter}}`, segment);
  } else if (keys.length !== 0) {
    throw new HttpBoundaryError(400, 'PATH_INVALID', 'Path parameters are invalid');
  }
  validateQuery(request, {
    maxPairs: definition.query.length,
    maxKeyLength: 64,
    maxValueLength: 256,
  });
  const upstream = new URL(path, definition.origin);
  const seen = new Set<string>();
  for (const [key, value] of request.nextUrl.searchParams) {
    if (!definition.query.includes(key) || seen.has(key)) {
      throw new HttpBoundaryError(400, 'QUERY_INVALID', 'Query is invalid');
    }
    seen.add(key);
    if (route === 'address-nfts') {
      if (key === 'chain_id' || key === 'fresh') continue;
      if (!Object.hasOwn(nftCursorPatterns, key) || !nftCursorPatterns[key].test(value)) {
        throw new HttpBoundaryError(400, 'QUERY_INVALID', 'Collectibles pagination is invalid');
      }
    }
    upstream.searchParams.append(key, value);
  }
  return new Request(upstream, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
  });
}

export async function walletReadResponse(response: Response): Promise<NextResponse> {
  const { body } = await readBoundedUpstream(response, {
    maxBytes: 1_048_576,
    allowedContentTypes: new Set(['application/json']),
  });
  return new NextResponse(body, {
    status: response.status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function proxyWalletRead(
  request: NextRequest,
  route: WalletReadRoute,
  parameters: Readonly<Record<string, string>> = {}
): Promise<NextResponse> {
  const timed = timeoutSignal(request.signal, 10_000);
  try {
    const upstream = walletReadRequest(request, route, parameters, timed.signal);
    const response = await walletReadResponse(await fetch(upstream));
    if (route === 'address-nfts') {
      for (const [key, value] of Object.entries(
        walletReadResponseHeaders(parseWalletReadRequest(request.nextUrl))
      )) {
        response.headers.set(key, value);
      }
    }
    return response;
  } catch (error: unknown) {
    if (error instanceof HttpBoundaryError) return boundaryErrorResponse(error);
    if (timed.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
      return publicError(504, 'UPSTREAM_TIMEOUT', 'Upstream request timed out');
    }
    return publicError(502, 'UPSTREAM_UNAVAILABLE', 'Upstream request failed');
  } finally {
    timed.dispose();
  }
}
