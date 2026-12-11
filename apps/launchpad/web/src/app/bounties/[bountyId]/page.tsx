import type { Metadata } from 'next';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { HttpError, Operations, SdkClient } from '@kindle/sdk';
import { backendConfiguration } from '@/core/backend-origins';
import BountyDetailPage from '@/page-modules/bounties/detail';

interface Props { params: Promise<{ bountyId: string }> }

/** Bounty ids are UUIDs (IF_BOUNTY_GET path parameter, format uuid); anything else names no bounty. */
const BOUNTY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The gateway's host-only session cookies on the page origin. */
const SESSION_COOKIES = ['__Host-kindle_refresh', '__Host-kindle_access'];

function decoded(value: string): string | null {
  try { return decodeURIComponent(value); } catch { return null; }
}

/**
 * True only when the public read answers 404 NOT_FOUND for a visitor without a
 * session. The public read also hides drafts, which their signed-in creator
 * may open, so a visitor with a session cookie always reaches the page and the
 * signed-in read decides there. Any other outcome (not served, unreachable,
 * slow) leaves the decision to the page as well.
 */
const missingForSignedOutVisitor = cache(async (bountyId: string): Promise<boolean> => {
  const jar = await cookies();
  if (SESSION_COOKIES.some(name => jar.has(name))) return false;
  const origins = backendConfiguration().origins;
  if (!origins) return false;
  const fetcher: typeof fetch = (input, init) => fetch(input, { ...init, cache: 'no-store' });
  const client = new SdkClient({
    apiOrigin: origins.gateway, identityOrigin: origins.gateway, mediaOrigin: origins.gateway,
    streamOrigin: origins.stream, approvedStreamOrigins: [origins.stream], production: process.env.NODE_ENV === 'production',
  }, fetcher);
  try {
    await new Operations(client).call('IF_BOUNTY_GET', { path: { bountyId } }, { signal: AbortSignal.timeout(2500) });
    return false;
  } catch (error) {
    return error instanceof HttpError && error.status === 404 && error.envelope?.code === 'NOT_FOUND';
  }
});

/** The bounty this route names, or notFound() for an id that names none. */
async function bountyIdOrNotFound(params: Props['params']): Promise<string> {
  const { bountyId } = await params;
  const id = decoded(bountyId);
  if (id === null || !BOUNTY_ID.test(id)) notFound();
  if (await missingForSignedOutVisitor(id)) notFound();
  return id;
}

/**
 * Decides the not-found case in the metadata as well, so the document is titled by not-found.tsx
 * ("Bounty not found") instead of the generic title. The public read is shared with the page
 * through cache(), one read per request.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await bountyIdOrNotFound(params);
  return {};
}

export default async function BountyPage({ params }: Props) {
  const id = await bountyIdOrNotFound(params);
  return <BountyDetailPage bountyId={id} />;
}
