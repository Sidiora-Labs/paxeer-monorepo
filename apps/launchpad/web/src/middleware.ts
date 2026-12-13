import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { PublicShareError, readPublicShare } from '@/widgets/pnl/share-transport';
import {
  BackendOriginError,
  browserConnectOrigins,
  browserImageOrigins,
  walletParentOrigins,
} from '@/core/backend-origins';
import { getPaxeerRpcUrls, RpcConfigurationError } from '@/core/rpc';

/**
 * Runtime CSP middleware.
 *
 * Content-Security-Policy is assembled here rather than in next.config.ts so
 * the frame-ancestors directive follows NEXT_PUBLIC_WALLET_IFRAME_ORIGIN at
 * request time. Every host list comes from core/backend-origins.ts, the same
 * resolver the SDK URL builders, stream clients, explorer client and embedded
 * wallet read, so connect-src is exactly the set of origins the bundle can
 * contact: no fallback host is listed that the bundle would not use, and no
 * host the bundle uses is missing.
 */
function buildCsp(): { policy: string; walletOrigins: string[] } {
  let connectSrc: string[] = [];
  let plainHttpImageHosts: string[] = [];
  let walletOrigins: string[] = [];
  try {
    walletOrigins = walletParentOrigins();
    getPaxeerRpcUrls();
    connectSrc = browserConnectOrigins();
    // `https:` already admits every https image/media host; a plain-http backend (local stack) is listed explicitly.
    plainHttpImageHosts = browserImageOrigins().filter(origin => origin.startsWith('http:'));
  } catch (error) {
    if (!(error instanceof BackendOriginError) && !(error instanceof RpcConfigurationError)) throw error;
    connectSrc = [];
    plainHttpImageHosts = [];
    walletOrigins = [];
  }
  const walletList = walletOrigins.length > 0 ? ' ' + walletOrigins.join(' ') : '';

  const directives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' blob:",
    "style-src 'self' 'unsafe-inline'",
    // Token logos and banners are on the metadata host; remote IPFS / avatar hosts are https.
    ['img-src', "'self'", 'data:', 'blob:', 'https:', ...plainHttpImageHosts].join(' '),
    "font-src 'self' data:",
    ['connect-src', "'self'", ...connectSrc].join(' '),
    "worker-src 'self' blob:",
    `child-src 'self' blob:${walletList}`,
    `frame-src 'self' blob:${walletList}`,
    // Livestream playback and uploaded media are served over https.
    ['media-src', "'self'", 'blob:', 'https:', ...plainHttpImageHosts].join(' '),
    "object-src 'none'",
    "base-uri 'self'",
    `frame-ancestors 'self'${walletList}`,
  ];

  return { policy: directives.join('; '), walletOrigins };
}

/** An address segment of the coin, profile, token and token-details routes: `0x` and forty hex digits, either case. */
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** The bounty route's rule (app/bounties/[bountyId]/page.tsx): a UUID, either case, after percent-decoding. */
const BOUNTY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * A route whose one dynamic segment names a thing by a pattern the URL alone can check. `pattern`
 * is the path with `*` for that segment; `staticSegments` are the real pages beside the dynamic
 * folder (app/<folder>/<segment>/), which the check never applies to.
 */
export type CheckedRoute = {
  readonly pattern: string;
  readonly valid: RegExp;
  readonly staticSegments: readonly string[];
};

/** The checked routes. middleware.test.ts reads app/ and fails when a static sibling is missing here. */
export const CHECKED_ROUTES: readonly CheckedRoute[] = [
  { pattern: '/coin/*', valid: ADDRESS, staticSegments: [] },
  { pattern: '/profile/*', valid: ADDRESS, staticSegments: [] },
  { pattern: '/token/*', valid: ADDRESS, staticSegments: [] },
  { pattern: '/tokens/*/metadata', valid: ADDRESS, staticSegments: [] },
  // app/bounties/new: the create-bounty page.
  { pattern: '/bounties/*', valid: BOUNTY_ID, staticSegments: ['new'] },
];

const CHECKED_SEGMENTS = CHECKED_ROUTES.map(({ pattern, valid, staticSegments }) => ({
  // Patterns hold only letters and slashes, so `*` is the one character with a meaning here.
  route: new RegExp(`^${pattern.replace('*', '([^/]+)')}$`),
  valid,
  staticSegments: new Set(staticSegments),
}));

function decoded(value: string): string | null {
  try { return decodeURIComponent(value); } catch { return null; }
}

/**
 * True when the path names a coin, profile, token or bounty in a form that cannot exist. Decided
 * from the URL alone, before the root loading boundary starts the stream: after that no file in
 * the route can change the status any more.
 */
function malformedSegment(pathname: string): boolean {
  for (const { route, valid, staticSegments } of CHECKED_SEGMENTS) {
    const match = route.exec(pathname);
    if (!match) continue;
    if (staticSegments.has(match[1])) return false;
    const segment = decoded(match[1]);
    return segment === null || !valid.test(segment);
  }
  return false;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const malformed = malformedSegment(pathname);
  let destination: string | undefined;
  if (pathname === '/new') destination = '/explore?preset=new';
  const token = /^\/token\/(0x[0-9a-fA-F]{40})$/.exec(pathname);
  if (token) destination = `/coin/${token[1].toLowerCase()}`;
  const referral = /^\/r\/([A-Za-z0-9_-]{1,128})$/.exec(pathname);
  if (referral) {
    const cards = request.nextUrl.searchParams.getAll('cardId');
    if (cards.length === 0) destination = `/?ref=${encodeURIComponent(referral[1])}`;
    else if (cards.length === 1 && /^[A-Za-z0-9_-]{1,128}$/.test(cards[0])) {
      destination = `/pnl/${encodeURIComponent(cards[0])}?ref=${encodeURIComponent(referral[1])}`;
    }
  }
  const publicCard = /^\/pnl\/([^/]+)$/.exec(pathname);
  let missingCard = false;
  if (publicCard) {
    try {
      await readPublicShare(publicCard[1]);
    } catch (error) {
      missingCard = error instanceof PublicShareError && error.status === 404;
    }
  }
  // A malformed address or id answers the product's not-found page (app/not-found.tsx, built as
  // /_not-found) with status 404: the middleware runs before the stream, so this status holds.
  const response = malformed
    ? NextResponse.rewrite(new URL('/_not-found', request.url), { status: 404 })
    : destination
      ? NextResponse.redirect(new URL(destination, request.url))
      : NextResponse.next({ status: missingCard ? 404 : 200 });

  // Baseline security headers applied to EVERY route (incl. the charting
  // library branch below). HSTS forces TLS; nosniff blocks MIME-confusion
  // XSS; Referrer-Policy avoids leaking full URLs cross-origin.
  response.headers.set(
    'Strict-Transport-Security',
    'max-age=15552000; includeSubDomains; preload',
  );
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');

  response.headers.set('Permissions-Policy', 'clipboard-write=(self), clipboard-read=(self), unload=(self)');

  // Fingerprinted chunks are immutable. Give the unversioned frame assets a short idle-to-click window.
  if (/^\/charting_library\/bundles\/[\w.-]+\.[a-f0-9]{20}\.(js|css)$/.test(pathname)) {
    response.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (['/charting_library/sameorigin.html', '/charting_library/charting_library.standalone.js', '/chart-chrome.css'].includes(pathname)) {
    response.headers.set('Cache-Control', 'public, max-age=300');
  } else if (/^\/brand\/incipio-mark-\d+\.png$/.test(pathname)) {
    response.headers.set('Cache-Control', 'public, max-age=86400');
  }

  // The embedded chart receives the content policy required for its assets.
  if (pathname.startsWith('/charting_library')) {
    response.headers.set(
      'Content-Security-Policy',
      "default-src 'self' 'unsafe-eval' 'unsafe-inline' blob: data:; worker-src 'self' blob:; child-src 'self' blob:",
    );
    return response;
  }

  const { policy, walletOrigins } = buildCsp();
  response.headers.set('Content-Security-Policy', policy);

  // Only set X-Frame-Options if no wallet origin is configured
  // (CSP frame-ancestors supersedes X-Frame-Options per spec)
  if (walletOrigins.length === 0) {
    response.headers.set('X-Frame-Options', 'SAMEORIGIN');
  }

  return response;
}

export const config = {
  matcher: [
    // Match all paths except static files and Next.js internals
    '/((?!_next/static|_next/image|favicon.ico|icon.svg).*)',
  ],
};
